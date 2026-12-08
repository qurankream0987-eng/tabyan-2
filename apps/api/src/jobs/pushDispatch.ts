import { eq, inArray, isNull } from "drizzle-orm";
import { schedule } from "node-cron";
import { db, notifications, notificationSettings, pushDevices } from "@workspace/db";
import { dispatchDueBroadcasts } from "@workspace/tabyan-trpc/admin-broadcast";
import { dispatchDueContent } from "@workspace/tabyan-trpc/content-notifications";
import { logger } from "../lib/logger";
import { pushConfigured, sendPush } from "../push/fcm";

type Settings = typeof notificationSettings.$inferSelect;

/** The setting that lets each kind of notification reach the phone (besides the master switch). */
export function allowedBySettings(type: string, settings: Settings | undefined): boolean {
  if (!settings) return true;
  if (!settings.pushEnabled) return false;
  switch (type) {
    case "reminder": case "session_reminder": return settings.sessionReminders;
    case "session": case "session_change": return settings.sessionChanges;
    case "result": case "evaluation": case "placement": case "promotion": return settings.evaluations;
    case "activity": case "achievement": return settings.achievements;
    case "ayah_day": case "ayah": return settings.ayahOfDay;
    case "hadith_day": case "ibn_qayyim": case "benefit": return settings.hadithOfDay;
    case "occasion": return settings.occasions;
    case "payment": return settings.payments;
    case "general": case "announcement": return settings.announcements;
    default: return true; // personal replies (fatwa, recording…) follow the master switch only
  }
}

let running = false;

/**
 * Sends every new in-app notification to the recipient's phones. Each notification is tried
 * once and marked sent, skipped (no phone, or turned off) or failed; ones older than an hour
 * are not sent late.
 */
export async function runPushDispatch(now = new Date()): Promise<void> {
  if (running) return;
  running = true;
  try {
    const pending = await db.select({
      id: notifications.id, userId: notifications.userId, title: notifications.title, body: notifications.body,
      type: notifications.type, url: notifications.primaryActionUrl, createdAt: notifications.createdAt,
    }).from(notifications)
      .where(isNull(notifications.pushState))
      .orderBy(notifications.createdAt)
      .limit(200);
    if (!pending.length) return;

    const stale = pending.filter((row) => !row.createdAt || now.getTime() - row.createdAt.getTime() > 3_600_000);
    if (stale.length) {
      await db.update(notifications).set({ pushState: "skipped" }).where(inArray(notifications.id, stale.map((row) => row.id)));
    }
    const fresh = pending.filter((row) => !stale.includes(row));
    if (!fresh.length) return;
    if (!pushConfigured()) {
      await db.update(notifications).set({ pushState: "skipped" }).where(inArray(notifications.id, fresh.map((row) => row.id)));
      return;
    }

    const userIds = [...new Set(fresh.map((row) => row.userId))];
    const devices = await db.select().from(pushDevices).where(inArray(pushDevices.userId, userIds));
    const settings = new Map((await db.select().from(notificationSettings)
      .where(inArray(notificationSettings.userId, userIds))).map((row) => [row.userId, row]));

    for (const row of fresh) {
      const targets = devices.filter((device) => device.userId === row.userId);
      if (!targets.length || !allowedBySettings(row.type, settings.get(row.userId))) {
        await db.update(notifications).set({ pushState: "skipped" }).where(eq(notifications.id, row.id));
        continue;
      }
      let delivered = false;
      for (const device of targets) {
        const result = await sendPush(device.token, {
          title: row.title,
          body: row.body,
          data: { notificationId: row.id, type: row.type, ...(row.url ? { url: row.url } : {}) },
        });
        if (result.status === "ok") delivered = true;
        else if (result.status === "unregistered") await db.delete(pushDevices).where(eq(pushDevices.token, device.token));
        else await db.update(pushDevices).set({ lastError: result.reason }).where(eq(pushDevices.token, device.token));
      }
      await db.update(notifications).set({ pushState: delivered ? "sent" : "failed" }).where(eq(notifications.id, row.id));
    }
  } catch (error) {
    logger.error({ err: error }, "push dispatch failed");
  } finally {
    running = false;
  }
}

export function startPushDispatchScheduler(): void {
  // New notifications reach phones within a few seconds; scheduled admin messages are checked every minute.
  setInterval(() => { void runPushDispatch(); }, 5_000).unref();
  schedule("* * * * *", () => {
    void dispatchDueBroadcasts()
      .then((sent) => { if (sent) logger.info({ sent }, "scheduled admin notifications dispatched"); })
      .catch((error) => logger.error({ err: error }, "scheduled admin notifications failed"));
    // «حديث اليوم» series and the Islamic occasions.
    void dispatchDueContent()
      .then((sent) => { if (sent) logger.info({ sent }, "scheduled content notifications dispatched"); })
      .catch((error) => logger.error({ err: error }, "scheduled content notifications failed"));
  });
}
