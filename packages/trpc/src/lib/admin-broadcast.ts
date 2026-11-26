import { and, eq, inArray, isNotNull, isNull, lte } from "drizzle-orm";
import { adminNotificationsSent, db, notifications, students, users } from "@workspace/db";

export const BROADCAST_AUDIENCES = ["all_users", "all_students", "all_teachers", "specific_level", "specific_user", "specific_users"] as const;
export type BroadcastAudience = (typeof BROADCAST_AUDIENCES)[number];

type Broadcast = typeof adminNotificationsSent.$inferSelect;

/** The active accounts an admin message goes to. Admins and suspended accounts are never included. */
export async function broadcastRecipients(row: Pick<Broadcast, "audienceType" | "audienceTarget" | "audienceUserIds">): Promise<string[]> {
  const active = eq(users.isActive, true);
  switch (row.audienceType) {
    case "all_users":
      return (await db.select({ id: users.id }).from(users)
        .where(and(active, inArray(users.role, ["student", "teacher"])))).map((user) => user.id);
    case "all_students":
      return (await db.select({ id: users.id }).from(users).where(and(active, eq(users.role, "student")))).map((user) => user.id);
    case "all_teachers":
      return (await db.select({ id: users.id }).from(users).where(and(active, eq(users.role, "teacher")))).map((user) => user.id);
    case "specific_level": {
      const levelId = Number.parseInt(row.audienceTarget ?? "", 10);
      if (!Number.isFinite(levelId)) return [];
      return (await db.select({ id: students.userId }).from(students)
        .innerJoin(users, eq(users.id, students.userId))
        .where(and(active, eq(students.currentLevelId, levelId)))).map((student) => student.id);
    }
    case "specific_user":
    case "specific_users": {
      const ids = [...new Set([...(row.audienceUserIds ?? []), ...(row.audienceTarget ? [row.audienceTarget] : [])])];
      if (!ids.length) return [];
      return (await db.select({ id: users.id }).from(users).where(and(active, inArray(users.id, ids)))).map((user) => user.id);
    }
    default:
      return [];
  }
}

/**
 * Creates the in-app notifications of one admin message and marks it dispatched. The push
 * dispatcher then sends each to the recipient's phones, within their notification settings.
 */
export async function dispatchBroadcast(row: Broadcast): Promise<number> {
  const recipients = await broadcastRecipients(row);
  for (let index = 0; index < recipients.length; index += 500) {
    await db.insert(notifications).values(recipients.slice(index, index + 500).map((userId) => ({
      id: crypto.randomUUID(), userId, title: row.title, body: row.body, type: row.notificationType,
    })));
  }
  await db.update(adminNotificationsSent)
    .set({ dispatchedAt: new Date(), recipientsCount: recipients.length, status: "sent" })
    .where(eq(adminNotificationsSent.id, row.id));
  return recipients.length;
}

/** Recurring messages go out at these Kuwait times (UTC+3, no daylight saving). */
const RECURRING_HOURS: Record<string, number> = { daily_morning: 6, daily_noon: 12, daily_evening: 21, weekly: 6 };
const KUWAIT_OFFSET_MS = 3 * 3_600_000;

/** The latest moment, at or before `now`, a recurring message was due (weekly: its first send's weekday). */
export function latestRecurringSlot(pattern: string | null, firstSentAt: Date, now: Date): Date | null {
  const hour = RECURRING_HOURS[pattern ?? ""];
  if (hour === undefined) return null;
  const local = new Date(now.getTime() + KUWAIT_OFFSET_MS);
  const slot = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), hour) - KUWAIT_OFFSET_MS);
  if (slot > now) slot.setUTCDate(slot.getUTCDate() - 1);
  if (pattern === "weekly") {
    const weekday = new Date(firstSentAt.getTime() + KUWAIT_OFFSET_MS).getUTCDay();
    while (new Date(slot.getTime() + KUWAIT_OFFSET_MS).getUTCDay() !== weekday) slot.setUTCDate(slot.getUTCDate() - 1);
  }
  return slot;
}

/** Scheduled and recurring admin messages whose time has come (run every minute by the API). */
export async function dispatchDueBroadcasts(now = new Date()): Promise<number> {
  const due = await db.select().from(adminNotificationsSent)
    .where(and(isNull(adminNotificationsSent.dispatchedAt), lte(adminNotificationsSent.scheduledAt, now)))
    .limit(20);
  let sent = 0;
  for (const row of due) sent += await dispatchBroadcast(row);

  const recurring = await db.select().from(adminNotificationsSent)
    .where(and(eq(adminNotificationsSent.isRecurring, true), isNotNull(adminNotificationsSent.dispatchedAt)))
    .limit(100);
  for (const row of recurring) {
    const slot = latestRecurringSlot(row.recurrencePattern, row.sentAt ?? row.dispatchedAt!, now);
    // Once per slot, never before the message existed, and not hours late after a restart.
    if (!slot || !row.dispatchedAt || row.dispatchedAt >= slot || now.getTime() - slot.getTime() > 30 * 60_000) continue;
    if (row.sentAt && slot <= row.sentAt) continue;
    sent += await dispatchBroadcast(row);
  }
  return sent;
}
