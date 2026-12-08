import { z } from "zod";
import { asc, desc, eq, inArray, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { adminProcedure } from "../middleware";
import { auditLogs, db, notificationOccasions, notificationSeries, notificationSeriesItems } from "@workspace/db";
import {
  OCCASIONS, SERIES_PRESETS, ensureOccasionRows, hijriLabel, hijriOf, kuwaitClock, nextOccasionDate, nextSeriesSend,
  sendSeriesItem,
} from "../lib/content-notifications";

async function audit(adminId: string, action: string, targetId?: string, details?: unknown) {
  await db.insert(auditLogs).values({
    id: crypto.randomUUID(), adminId, action, targetType: "content_notification", targetId,
    details: details ? JSON.parse(JSON.stringify(details)) : null,
  });
}

const seriesFields = {
  title: z.string().trim().min(2).max(120),
  notificationType: z.enum(["hadith_day", "ayah_day", "benefit"]),
  frequency: z.enum(["daily", "every_2_days", "weekly"]),
  sendHour: z.number().int().min(0).max(23),
  weekday: z.number().int().min(0).max(6).nullable(),
  audienceType: z.enum(["all_users", "all_students", "all_teachers"]),
  onFinish: z.enum(["repeat", "stop"]),
};
const itemInput = z.object({ text: z.string().trim().min(3).max(800), source: z.string().trim().max(200).nullable().optional() });

async function requireSeries(id: string) {
  const [series] = await db.select().from(notificationSeries).where(eq(notificationSeries.id, id)).limit(1);
  if (!series) throw new TRPCError({ code: "NOT_FOUND", message: "السلسلة غير موجودة" });
  return series;
}

async function appendItems(seriesId: string, items: Array<{ text: string; source?: string | null }>) {
  const [last] = await db.select({ max: sql<number>`coalesce(max(${notificationSeriesItems.position}), -1)::int` })
    .from(notificationSeriesItems).where(eq(notificationSeriesItems.seriesId, seriesId));
  const start = (last?.max ?? -1) + 1;
  for (let index = 0; index < items.length; index += 200) {
    await db.insert(notificationSeriesItems).values(items.slice(index, index + 200).map((item, offset) => ({
      id: crypto.randomUUID(), seriesId, position: start + index + offset, text: item.text, source: item.source || null,
    })));
  }
}

/** Scheduled content: rotating series («حديث اليوم»…) and the Islamic occasions. Merged into the admin router. */
export const adminContentProcedures = {
  contentSeriesList: adminProcedure.query(async () => {
    const now = new Date();
    const series = await db.select().from(notificationSeries).orderBy(desc(notificationSeries.createdAt));
    const counts = series.length ? await db.select({ seriesId: notificationSeriesItems.seriesId, count: sql<number>`count(*)::int` })
      .from(notificationSeriesItems).where(inArray(notificationSeriesItems.seriesId, series.map((row) => row.id)))
      .groupBy(notificationSeriesItems.seriesId) : [];
    const itemCount = new Map(counts.map((row) => [row.seriesId, row.count]));
    return series.map((row) => {
      const items = itemCount.get(row.id) ?? 0;
      return {
        ...row,
        itemsCount: items,
        nextItemNumber: items ? (row.nextIndex >= items ? 1 : row.nextIndex + 1) : null,
        nextSendAt: row.isActive && items ? nextSeriesSend(row, now).toISOString() : null,
      };
    });
  }),

  contentSeriesPresets: adminProcedure.query(() => SERIES_PRESETS.map((preset) => ({
    key: preset.key, title: preset.title, description: preset.description, itemsCount: preset.items.length,
  }))),

  /** A ready-made series, created paused so its content is reviewed before it goes out. */
  contentSeriesCreateFromPreset: adminProcedure
    .input(z.object({ key: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const preset = SERIES_PRESETS.find((item) => item.key === input.key);
      if (!preset) throw new TRPCError({ code: "NOT_FOUND", message: "القالب غير موجود" });
      const id = crypto.randomUUID();
      await db.insert(notificationSeries).values({
        id, title: preset.title, notificationType: preset.notificationType, frequency: "daily", sendHour: 8,
        audienceType: "all_users", onFinish: "repeat", isActive: false, createdBy: ctx.user.id,
      });
      await appendItems(id, preset.items);
      await audit(ctx.user.id, "create_content_series", id, { preset: preset.key });
      return { id };
    }),

  contentSeriesCreate: adminProcedure
    .input(z.object({ ...seriesFields, items: z.array(itemInput).max(1000).default([]) }))
    .mutation(async ({ ctx, input }) => {
      const id = crypto.randomUUID();
      const { items, ...fields } = input;
      await db.insert(notificationSeries).values({
        id, ...fields, weekday: fields.frequency === "weekly" ? fields.weekday ?? 5 : null, isActive: false, createdBy: ctx.user.id,
      });
      if (items.length) await appendItems(id, items);
      await audit(ctx.user.id, "create_content_series", id, { title: input.title, items: items.length });
      return { id };
    }),

  contentSeriesUpdate: adminProcedure
    .input(z.object({
      id: z.string(),
      title: seriesFields.title.optional(),
      notificationType: seriesFields.notificationType.optional(),
      frequency: seriesFields.frequency.optional(),
      sendHour: seriesFields.sendHour.optional(),
      weekday: seriesFields.weekday.optional(),
      audienceType: seriesFields.audienceType.optional(),
      onFinish: seriesFields.onFinish.optional(),
      isActive: z.boolean().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const { id, ...changes } = input;
      const series = await requireSeries(id);
      if (changes.isActive) {
        const [count] = await db.select({ count: sql<number>`count(*)::int` }).from(notificationSeriesItems).where(eq(notificationSeriesItems.seriesId, id));
        if (!count?.count) throw new TRPCError({ code: "BAD_REQUEST", message: "أضف عنصرًا واحدًا على الأقل قبل التفعيل" });
      }
      const frequency = changes.frequency ?? series.frequency;
      const weekday = frequency === "weekly" ? (changes.weekday ?? series.weekday ?? 5) : null;
      // Turning a finished «stop» series back on starts it over.
      const restart = changes.isActive && !series.isActive && series.onFinish === "stop" ? { nextIndex: 0 } : {};
      await db.update(notificationSeries).set({ ...changes, weekday, ...restart, updatedAt: new Date() }).where(eq(notificationSeries.id, id));
      await audit(ctx.user.id, "update_content_series", id, changes);
      return { ok: true };
    }),

  contentSeriesDelete: adminProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      await requireSeries(input.id);
      await db.delete(notificationSeries).where(eq(notificationSeries.id, input.id));
      await audit(ctx.user.id, "delete_content_series", input.id);
      return { ok: true };
    }),

  contentSeriesItems: adminProcedure
    .input(z.object({ seriesId: z.string() }))
    .query(async ({ input }) => db.select().from(notificationSeriesItems)
      .where(eq(notificationSeriesItems.seriesId, input.seriesId))
      .orderBy(asc(notificationSeriesItems.position), asc(notificationSeriesItems.createdAt))),

  contentSeriesAddItems: adminProcedure
    .input(z.object({ seriesId: z.string(), items: z.array(itemInput).min(1).max(1000) }))
    .mutation(async ({ ctx, input }) => {
      await requireSeries(input.seriesId);
      await appendItems(input.seriesId, input.items);
      await audit(ctx.user.id, "add_content_series_items", input.seriesId, { count: input.items.length });
      return { added: input.items.length };
    }),

  contentSeriesUpdateItem: adminProcedure
    .input(z.object({ id: z.string(), text: itemInput.shape.text, source: itemInput.shape.source }))
    .mutation(async ({ input }) => {
      const updated = await db.update(notificationSeriesItems).set({ text: input.text, source: input.source || null })
        .where(eq(notificationSeriesItems.id, input.id)).returning({ id: notificationSeriesItems.id });
      if (!updated.length) throw new TRPCError({ code: "NOT_FOUND", message: "العنصر غير موجود" });
      return { ok: true };
    }),

  contentSeriesDeleteItem: adminProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ input }) => {
      const [item] = await db.select().from(notificationSeriesItems).where(eq(notificationSeriesItems.id, input.id)).limit(1);
      if (!item) throw new TRPCError({ code: "NOT_FOUND", message: "العنصر غير موجود" });
      await db.delete(notificationSeriesItems).where(eq(notificationSeriesItems.id, input.id));
      // Keep the series pointing at the same next item.
      const [series] = await db.select().from(notificationSeries).where(eq(notificationSeries.id, item.seriesId)).limit(1);
      const items = await db.select({ position: notificationSeriesItems.position }).from(notificationSeriesItems)
        .where(eq(notificationSeriesItems.seriesId, item.seriesId)).orderBy(asc(notificationSeriesItems.position));
      if (series) {
        const removedIndex = items.filter((row) => row.position < item.position).length;
        const nextIndex = removedIndex < series.nextIndex ? series.nextIndex - 1 : series.nextIndex;
        await db.update(notificationSeries).set({ nextIndex: Math.max(0, nextIndex) }).where(eq(notificationSeries.id, series.id));
      }
      return { ok: true };
    }),

  /** Sends the next item now, to try a series out (it then continues from the item after). */
  contentSeriesSendNext: adminProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const series = await requireSeries(input.id);
      const sent = await sendSeriesItem(series, new Date(), true);
      if (sent === null) throw new TRPCError({ code: "BAD_REQUEST", message: "لا توجد عناصر لإرسالها" });
      await audit(ctx.user.id, "send_content_series_item", input.id, { count: sent });
      return { sentCount: sent };
    }),

  contentOccasionsList: adminProcedure.query(async () => {
    const now = new Date();
    const rows = new Map((await ensureOccasionRows()).map((row) => [row.key, row]));
    const today = kuwaitClock(now).iso;
    return {
      today: { date: today, hijri: hijriLabel(hijriOf(today)) },
      occasions: OCCASIONS.map((definition) => {
        const row = rows.get(definition.key)!;
        const next = nextOccasionDate(definition, row, now);
        return {
          key: definition.key, label: definition.label, when: definition.when,
          title: row.title, body: row.body, sendHour: row.sendHour, isActive: row.isActive,
          overrideDate: row.overrideDate && row.overrideDate >= today ? row.overrideDate : null,
          lastSentOn: row.lastSentOn,
          nextDate: next, nextHijri: next ? hijriLabel(hijriOf(next)) : null,
          defaultTitle: definition.title, defaultBody: definition.body,
        };
      }),
    };
  }),

  contentOccasionUpdate: adminProcedure
    .input(z.object({
      key: z.string(),
      title: z.string().trim().min(2).max(200).optional(),
      body: z.string().trim().min(3).max(1000).optional(),
      sendHour: z.number().int().min(0).max(23).optional(),
      isActive: z.boolean().optional(),
      /** Kuwait date the next occurrence moves to (a moon sighting), or null to follow the calendar. */
      overrideDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      if (!OCCASIONS.some((occasion) => occasion.key === input.key)) throw new TRPCError({ code: "NOT_FOUND", message: "المناسبة غير موجودة" });
      await ensureOccasionRows();
      const { key, ...changes } = input;
      if (changes.overrideDate && changes.overrideDate < kuwaitClock(new Date()).iso) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "اختر تاريخًا من اليوم فصاعدًا" });
      }
      await db.update(notificationOccasions).set({ ...changes, updatedAt: new Date() }).where(eq(notificationOccasions.key, key));
      await audit(ctx.user.id, "update_occasion_notification", key, changes);
      return { ok: true };
    }),
};
