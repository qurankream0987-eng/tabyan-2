import { and, asc, eq, gte, inArray, isNull, lt, or, sql } from "drizzle-orm";
import {
  db, notificationOccasions, notifications, notificationSeries, notificationSeriesItems, notificationSettings, users,
} from "@workspace/db";
import { broadcastRecipients } from "./admin-broadcast";

/** Kuwait time (UTC+3, no daylight saving): every scheduled content notification uses it. */
const KUWAIT_OFFSET_MS = 3 * 3_600_000;
const DAY_MS = 86_400_000;

/** Kuwait calendar day of a moment: "YYYY-MM-DD", the weekday (0 = Sunday) and the hour. */
export function kuwaitClock(now: Date): { iso: string; weekday: number; hour: number; minute: number } {
  const local = new Date(now.getTime() + KUWAIT_OFFSET_MS);
  return { iso: local.toISOString().slice(0, 10), weekday: local.getUTCDay(), hour: local.getUTCHours(), minute: local.getUTCMinutes() };
}

function addDays(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T12:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

const hijriFormat = new Intl.DateTimeFormat("en-u-ca-islamic-umalqura-nu-latn", {
  timeZone: "UTC", day: "numeric", month: "numeric", year: "numeric",
});

export type HijriDate = { year: number; month: number; day: number };

/** The Umm al-Qura Hijri date of a Kuwait calendar day. */
export function hijriOf(iso: string): HijriDate {
  const parts = Object.fromEntries(hijriFormat.formatToParts(new Date(`${iso}T12:00:00Z`)).map((part) => [part.type, part.value]));
  return { year: Number.parseInt(parts.year!, 10), month: Number.parseInt(parts.month!, 10), day: Number.parseInt(parts.day!, 10) };
}

const HIJRI_MONTHS = ["محرم", "صفر", "ربيع الأول", "ربيع الآخر", "جمادى الأولى", "جمادى الآخرة", "رجب", "شعبان", "رمضان", "شوال", "ذو القعدة", "ذو الحجة"];
export function hijriLabel(date: HijriDate): string {
  return `${date.day} ${HIJRI_MONTHS[date.month - 1]} ${date.year}هـ`;
}

type DayContext = { iso: string; weekday: number; hijri: HijriDate };

export type OccasionDefinition = {
  key: string;
  /** Name in the admin panel. */
  label: string;
  /** When it goes out, for the admin. */
  when: string;
  title: string;
  body: string;
  sendHour: number;
  defaultActive: boolean;
  /** A second send is refused this many days after the last one (a moved date never sends twice). */
  minGapDays: number;
  matches: (day: DayContext) => boolean;
};

const isHijri = (day: DayContext, month: number, date: number) => day.hijri.month === month && day.hijri.day === date;

/** The occasions and their default wording. The admin edits the wording, hour and dates. */
export const OCCASIONS: readonly OccasionDefinition[] = [
  {
    key: "ramadan_near", label: "اقتراب رمضان", when: "25 شعبان", sendHour: 20, defaultActive: true, minGapDays: 300,
    title: "رمضان على الأبواب 🌙",
    body: "بقيت أيام قليلة على شهر رمضان؛ هيّئ قلبك ووقتك للصيام والقيام وختم القرآن، وابدأ من الآن بوِرد يومي.",
    matches: (day) => isHijri(day, 8, 25),
  },
  {
    key: "ramadan_start", label: "أول رمضان", when: "1 رمضان", sendHour: 9, defaultActive: true, minGapDays: 300,
    title: "مبارك عليكم الشهر 🌙",
    body: "قال رسول الله ﷺ: «مَن صامَ رمضانَ إيمانًا واحتسابًا غُفِرَ له ما تقدَّمَ من ذنبِه» متفق عليه.",
    matches: (day) => isHijri(day, 9, 1),
  },
  {
    key: "last_ten", label: "العشر الأواخر", when: "20 رمضان", sendHour: 17, defaultActive: true, minGapDays: 300,
    title: "دخلت العشر الأواخر",
    body: "«كان رسول الله ﷺ إذا دخل العشرُ شدَّ مِئزرَه، وأحيا ليلَه، وأيقظ أهلَه» متفق عليه. تحرَّوا ليلة القدر في الوتر منها.",
    matches: (day) => isHijri(day, 9, 20),
  },
  {
    key: "eid_fitr", label: "عيد الفطر", when: "1 شوال", sendHour: 7, defaultActive: true, minGapDays: 300,
    title: "عيد فطر مبارك 🎉",
    body: "تقبّل الله منا ومنكم صالح الأعمال، وكل عام وأنتم بخير.",
    matches: (day) => isHijri(day, 10, 1),
  },
  {
    key: "dhul_hijjah", label: "عشر ذي الحجة", when: "1 ذو الحجة", sendHour: 8, defaultActive: true, minGapDays: 300,
    title: "أقبلت عشر ذي الحجة",
    body: "قال ﷺ: «ما مِن أيامٍ العملُ الصالحُ فيهنَّ أحبُّ إلى الله من هذه الأيام العشر» رواه أبو داود والترمذي، وأصله في البخاري. أكثروا فيها من التكبير والذكر والعمل الصالح.",
    matches: (day) => isHijri(day, 12, 1),
  },
  {
    key: "arafah_eve", label: "يوم عرفة", when: "مساء 8 ذو الحجة", sendHour: 20, defaultActive: true, minGapDays: 300,
    title: "غدًا يوم عرفة",
    body: "قال ﷺ: «صيامُ يومِ عرفةَ أحتسبُ على اللهِ أن يُكفِّرَ السنةَ التي قبلَه والسنةَ التي بعدَه» رواه مسلم.",
    matches: (day) => isHijri(day, 12, 8),
  },
  {
    key: "eid_adha", label: "عيد الأضحى", when: "10 ذو الحجة", sendHour: 7, defaultActive: true, minGapDays: 300,
    title: "عيد أضحى مبارك 🎉",
    body: "تقبّل الله منا ومنكم، وكل عام وأنتم بخير. أكثروا من التكبير في أيام التشريق.",
    matches: (day) => isHijri(day, 12, 10),
  },
  {
    key: "ashura_eve", label: "تاسوعاء وعاشوراء", when: "مساء 8 محرم", sendHour: 20, defaultActive: true, minGapDays: 300,
    title: "صيام تاسوعاء وعاشوراء",
    body: "يُستحب صيام التاسع والعاشر من محرم. قال ﷺ: «صيامُ يومِ عاشوراءَ أحتسبُ على اللهِ أن يُكفِّرَ السنةَ التي قبلَه» رواه مسلم.",
    matches: (day) => isHijri(day, 1, 8),
  },
  {
    key: "white_days", label: "الأيام البيض", when: "مساء 12 من كل شهر هجري (عدا رمضان وذي الحجة)", sendHour: 20, defaultActive: true, minGapDays: 20,
    title: "غدًا أول الأيام البيض",
    body: "قال ﷺ لأبي ذر: «إذا صُمتَ من الشهرِ ثلاثًا فصُمْ ثلاثَ عشرةَ وأربعَ عشرةَ وخمسَ عشرةَ» رواه الترمذي والنسائي.",
    matches: (day) => day.hijri.day === 12 && day.hijri.month !== 9 && day.hijri.month !== 12,
  },
  {
    key: "friday", label: "يوم الجمعة", when: "كل جمعة", sendHour: 8, defaultActive: true, minGapDays: 5,
    title: "جمعة مباركة",
    body: "لا تنسَ قراءة سورة الكهف والإكثار من الصلاة على النبي ﷺ. «مَن قرأ سورةَ الكهفِ يومَ الجمعةِ أضاءَ له من النورِ ما بينَ الجمعتين» رواه الحاكم والبيهقي، وصححه الألباني.",
    matches: (day) => day.weekday === 5,
  },
  {
    key: "monday_thursday", label: "صيام الإثنين والخميس", when: "مساء الأحد والأربعاء (عدا رمضان)", sendHour: 20, defaultActive: false, minGapDays: 2,
    title: "تذكير بصيام الغد",
    body: "قال ﷺ: «تُعرَضُ الأعمالُ يومَ الاثنينِ والخميسِ، فأُحبُّ أن يُعرَضَ عملي وأنا صائم» رواه الترمذي.",
    matches: (day) => (day.weekday === 0 || day.weekday === 3) && day.hijri.month !== 9,
  },
];

/** Content notifications a user gets at most per day (adhkar on the phone are not counted). */
export const DAILY_CONTENT_CAP = 3;
const CONTENT_TYPES = ["hadith_day", "ayah_day", "benefit", "ibn_qayyim", "occasion"];

type Audience = "all_users" | "all_students" | "all_teachers";

/**
 * Who receives a content notification: the audience, minus those who turned that kind off
 * and those who already had the day's share of content notifications.
 */
async function contentRecipients(audience: Audience, setting: "hadithOfDay" | "ayahOfDay" | "occasions", now: Date): Promise<string[]> {
  const candidates = await broadcastRecipients({ audienceType: audience, audienceTarget: null, audienceUserIds: null });
  if (!candidates.length) return [];
  const excluded = new Set<string>();
  for (let index = 0; index < candidates.length; index += 1000) {
    const chunk = candidates.slice(index, index + 1000);
    const off = await db.select({ userId: notificationSettings.userId }).from(notificationSettings)
      .where(and(inArray(notificationSettings.userId, chunk), eq(notificationSettings[setting], false)));
    for (const row of off) excluded.add(row.userId);
    const full = await db.select({ userId: notifications.userId }).from(notifications)
      .where(and(
        inArray(notifications.userId, chunk),
        inArray(notifications.type, CONTENT_TYPES),
        gte(notifications.createdAt, new Date(now.getTime() - 20 * 3_600_000)),
      ))
      .groupBy(notifications.userId)
      .having(sql`count(*) >= ${DAILY_CONTENT_CAP}`);
    for (const row of full) excluded.add(row.userId);
  }
  return candidates.filter((id) => !excluded.has(id));
}

async function insertNotifications(userIds: string[], title: string, body: string, type: string): Promise<void> {
  for (let index = 0; index < userIds.length; index += 500) {
    await db.insert(notifications).values(userIds.slice(index, index + 500).map((userId) => ({
      id: crypto.randomUUID(), userId, title, body, type,
    })));
  }
}

// ── Series ──────────────────────────────────────────────────────────────────

type Series = typeof notificationSeries.$inferSelect;

const kuwaitDayNumber = (moment: Date) => Math.floor((moment.getTime() + KUWAIT_OFFSET_MS) / DAY_MS);

/** The latest moment, at or before `now`, a series was due. */
export function latestSeriesSlot(series: Pick<Series, "frequency" | "sendHour" | "weekday" | "createdAt">, now: Date): Date {
  const local = new Date(now.getTime() + KUWAIT_OFFSET_MS);
  const slot = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), series.sendHour) - KUWAIT_OFFSET_MS);
  if (slot > now) slot.setUTCDate(slot.getUTCDate() - 1);
  const anchor = series.createdAt ?? now;
  if (series.frequency === "every_2_days") {
    while ((kuwaitDayNumber(slot) - kuwaitDayNumber(anchor)) % 2 !== 0) slot.setUTCDate(slot.getUTCDate() - 1);
  } else if (series.frequency === "weekly") {
    const weekday = series.weekday ?? new Date(anchor.getTime() + KUWAIT_OFFSET_MS).getUTCDay();
    while (new Date(slot.getTime() + KUWAIT_OFFSET_MS).getUTCDay() !== weekday) slot.setUTCDate(slot.getUTCDate() - 1);
  }
  return slot;
}

/** The next moment a series is due, for the admin. */
export function nextSeriesSend(series: Pick<Series, "frequency" | "sendHour" | "weekday" | "createdAt" | "lastSentAt">, now: Date): Date {
  // The slot due now (not yet sent) is next; otherwise look a day ahead until a new slot appears.
  const current = latestSeriesSlot(series, now);
  if ((!series.lastSentAt || series.lastSentAt < current) && now.getTime() - current.getTime() <= 30 * 60_000) return current;
  for (let days = 1; days <= 8; days += 1) {
    const slot = latestSeriesSlot(series, new Date(now.getTime() + days * DAY_MS));
    if (slot > now) return slot;
  }
  return current;
}

export function seriesNotificationBody(item: { text: string; source: string | null }): string {
  return item.source ? `${item.text}\n— ${item.source}` : item.text;
}

const seriesSetting = (type: string) => type === "ayah_day" ? "ayahOfDay" as const : "hadithOfDay" as const;

/**
 * Sends the next item of a series to its audience and moves it along. With `force` it goes now
 * (the admin's «أرسل التالي الآن»); otherwise only once per slot. Returns the recipients count, or
 * null when nothing went out.
 */
export async function sendSeriesItem(series: Series, now: Date, force = false): Promise<number | null> {
  const items = await db.select().from(notificationSeriesItems)
    .where(eq(notificationSeriesItems.seriesId, series.id))
    .orderBy(asc(notificationSeriesItems.position), asc(notificationSeriesItems.createdAt));
  if (!items.length) return null;
  let index = series.nextIndex;
  if (index >= items.length) {
    if (series.onFinish === "stop") {
      await db.update(notificationSeries).set({ isActive: false, updatedAt: now }).where(eq(notificationSeries.id, series.id));
      return null;
    }
    index = 0;
  }
  // Claim the send first, so two API instances never send the same slot twice.
  const claim = force
    ? eq(notificationSeries.id, series.id)
    : and(eq(notificationSeries.id, series.id), or(isNull(notificationSeries.lastSentAt), lt(notificationSeries.lastSentAt, latestSeriesSlot(series, now))));
  const nextIndex = index + 1;
  const finished = nextIndex >= items.length && series.onFinish === "stop";
  const claimed = await db.update(notificationSeries)
    .set({ lastSentAt: now, nextIndex, sentCount: sql`${notificationSeries.sentCount} + 1`, updatedAt: now, ...(finished ? { isActive: false } : {}) })
    .where(claim!)
    .returning({ id: notificationSeries.id });
  if (!claimed.length) return null;
  const item = items[index]!;
  const recipients = await contentRecipients(series.audienceType, seriesSetting(series.notificationType), now);
  await insertNotifications(recipients, series.title, seriesNotificationBody(item), series.notificationType);
  return recipients.length;
}

async function dispatchDueSeries(now: Date): Promise<number> {
  const active = await db.select().from(notificationSeries).where(eq(notificationSeries.isActive, true));
  let sent = 0;
  for (const series of active) {
    const slot = latestSeriesSlot(series, now);
    // Once per slot, not before the series existed, and not hours late after a restart.
    if (series.createdAt && slot < series.createdAt) continue;
    if (series.lastSentAt && series.lastSentAt >= slot) continue;
    if (now.getTime() - slot.getTime() > 30 * 60_000) continue;
    sent += (await sendSeriesItem(series, now)) ?? 0;
  }
  return sent;
}

// ── Occasions ───────────────────────────────────────────────────────────────

type OccasionRow = typeof notificationOccasions.$inferSelect;

/** Creates the admin's copy of each occasion with its default wording (once). */
export async function ensureOccasionRows(): Promise<OccasionRow[]> {
  await db.insert(notificationOccasions).values(OCCASIONS.map((occasion) => ({
    key: occasion.key, title: occasion.title, body: occasion.body, sendHour: occasion.sendHour, isActive: occasion.defaultActive,
  }))).onConflictDoNothing();
  return db.select().from(notificationOccasions);
}

const dayContext = (iso: string): DayContext => ({ iso, weekday: new Date(`${iso}T12:00:00Z`).getUTCDay(), hijri: hijriOf(iso) });
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / DAY_MS);

/** Whether an occasion falls on a Kuwait day: its moved date when one is set, else its Hijri rule. */
export function occasionFallsOn(definition: OccasionDefinition, row: Pick<OccasionRow, "overrideDate" | "lastSentOn">, iso: string): boolean {
  if (row.lastSentOn && (row.lastSentOn === iso || daysBetween(row.lastSentOn, iso) < definition.minGapDays)) return false;
  // A moved date replaces the rule until it has passed.
  if (row.overrideDate && row.overrideDate >= iso) return row.overrideDate === iso;
  return definition.matches(dayContext(iso));
}

/** The next Kuwait day (from today) an occasion goes out, within a year. */
export function nextOccasionDate(definition: OccasionDefinition, row: Pick<OccasionRow, "overrideDate" | "lastSentOn" | "sendHour">, now: Date): string | null {
  const clock = kuwaitClock(now);
  for (let offset = 0; offset <= 400; offset += 1) {
    const iso = addDays(clock.iso, offset);
    if (offset === 0 && clock.hour > row.sendHour) continue;
    if (occasionFallsOn(definition, row, iso)) return iso;
  }
  return null;
}

async function dispatchDueOccasions(now: Date): Promise<number> {
  const clock = kuwaitClock(now);
  const rows = await ensureOccasionRows();
  let sent = 0;
  for (const row of rows) {
    const definition = OCCASIONS.find((occasion) => occasion.key === row.key);
    // Within the hour it is due (a restart later in the day does not send it late).
    if (!definition || !row.isActive || clock.hour !== row.sendHour) continue;
    if (!occasionFallsOn(definition, row, clock.iso)) continue;
    const claimed = await db.update(notificationOccasions)
      .set({ lastSentOn: clock.iso, overrideDate: null, updatedAt: now })
      .where(and(eq(notificationOccasions.key, row.key), or(isNull(notificationOccasions.lastSentOn), sql`${notificationOccasions.lastSentOn} <> ${clock.iso}`)))
      .returning({ key: notificationOccasions.key });
    if (!claimed.length) continue;
    const recipients = await contentRecipients("all_users", "occasions", now);
    await insertNotifications(recipients, row.title, row.body, "occasion");
    sent += recipients.length;
  }
  return sent;
}

/** Series and occasions whose time has come (run every minute by the API). */
export async function dispatchDueContent(now = new Date()): Promise<number> {
  return (await dispatchDueSeries(now)) + (await dispatchDueOccasions(now));
}

/** Users a content kind can reach (for the admin's numbers). */
export async function activeUsersCount(): Promise<number> {
  const [row] = await db.select({ count: sql<number>`count(*)::int` }).from(users)
    .where(and(eq(users.isActive, true), inArray(users.role, ["student", "teacher"])));
  return row?.count ?? 0;
}

// ── Ready-made series ──────────────────────────────────────────────────────

export type SeriesPreset = {
  key: string;
  title: string;
  description: string;
  notificationType: "hadith_day" | "ayah_day" | "benefit";
  items: Array<{ text: string; source: string }>;
};

/** Authentic hadiths, short enough for a notification. Review before turning the series on. */
export const SERIES_PRESETS: readonly SeriesPreset[] = [
  {
    key: "hadith_daily",
    title: "حديث اليوم",
    description: "30 حديثًا صحيحًا قصيرًا في فضل القرآن والعلم والأخلاق",
    notificationType: "hadith_day",
    items: [
      { text: "«إنما الأعمالُ بالنيات، وإنما لكلِّ امرئٍ ما نوى»", source: "متفق عليه" },
      { text: "«خيرُكم من تعلَّم القرآنَ وعلَّمه»", source: "رواه البخاري" },
      { text: "«الماهرُ بالقرآنِ مع السَّفَرةِ الكرامِ البَرَرة، والذي يقرأُ القرآنَ ويتتعتعُ فيه وهو عليه شاقٌّ له أجران»", source: "متفق عليه، واللفظ لمسلم" },
      { text: "«اقرؤوا القرآنَ؛ فإنه يأتي يومَ القيامةِ شفيعًا لأصحابه»", source: "رواه مسلم" },
      { text: "«مَن قرأ حرفًا من كتابِ اللهِ فله به حسنة، والحسنةُ بعشرِ أمثالها، لا أقول: الم حرف، ولكن ألفٌ حرف، ولامٌ حرف، وميمٌ حرف»", source: "رواه الترمذي" },
      { text: "«يُقال لصاحبِ القرآن: اقرأ وارتقِ ورتِّل كما كنتَ ترتِّلُ في الدنيا، فإنَّ منزلتَك عند آخرِ آيةٍ تقرؤها»", source: "رواه أبو داود والترمذي" },
      { text: "«إنَّ اللهَ يرفعُ بهذا الكتابِ أقوامًا ويضعُ به آخرين»", source: "رواه مسلم" },
      { text: "«مَن سلك طريقًا يلتمسُ فيه علمًا سهَّل اللهُ له به طريقًا إلى الجنة»", source: "رواه مسلم" },
      { text: "«مَن يُرِدِ اللهُ به خيرًا يُفقِّهْه في الدين»", source: "متفق عليه" },
      { text: "«لا يؤمنُ أحدُكم حتى يحبَّ لأخيه ما يحبُّ لنفسه»", source: "متفق عليه" },
      { text: "«مَن كان يؤمنُ باللهِ واليومِ الآخرِ فليقلْ خيرًا أو ليصمتْ»", source: "متفق عليه" },
      { text: "«الكلمةُ الطيبةُ صدقة»", source: "متفق عليه" },
      { text: "«تبسُّمُك في وجهِ أخيك لك صدقة»", source: "رواه الترمذي" },
      { text: "«كلمتان خفيفتان على اللسان، ثقيلتان في الميزان، حبيبتان إلى الرحمن: سبحان اللهِ وبحمده، سبحان اللهِ العظيم»", source: "متفق عليه" },
      { text: "«أحبُّ الأعمالِ إلى اللهِ أدومُها وإن قلَّ»", source: "متفق عليه" },
      { text: "«المسلمُ مَن سلِم المسلمون من لسانِه ويدِه»", source: "متفق عليه" },
      { text: "«ليس الشديدُ بالصُّرَعة، إنما الشديدُ الذي يملكُ نفسَه عند الغضب»", source: "متفق عليه" },
      { text: "«اتقِ اللهَ حيثما كنت، وأتبعِ السيئةَ الحسنةَ تمحُها، وخالقِ الناسَ بخُلُقٍ حسن»", source: "رواه الترمذي" },
      { text: "«مِن حُسنِ إسلامِ المرءِ تركُه ما لا يعنيه»", source: "رواه الترمذي" },
      { text: "«الدينُ النصيحة»", source: "رواه مسلم" },
      { text: "«إنَّ اللهَ لا ينظرُ إلى صورِكم وأموالِكم، ولكن ينظرُ إلى قلوبِكم وأعمالِكم»", source: "رواه مسلم" },
      { text: "«مَن صلَّى عليَّ صلاةً صلَّى اللهُ عليه بها عشرًا»", source: "رواه مسلم" },
      { text: "«احرِصْ على ما ينفعُك، واستعنْ باللهِ ولا تعجزْ»", source: "رواه مسلم" },
      { text: "«إنَّ اللهَ رفيقٌ يحبُّ الرِّفقَ في الأمرِ كلِّه»", source: "متفق عليه" },
      { text: "«أقربُ ما يكونُ العبدُ من ربِّه وهو ساجد، فأكثِروا الدعاء»", source: "رواه مسلم" },
      { text: "«الطُّهورُ شطرُ الإيمان، والحمدُ للهِ تملأُ الميزان»", source: "رواه مسلم" },
      { text: "«مَن نفَّس عن مؤمنٍ كُربةً من كُرَبِ الدنيا نفَّس اللهُ عنه كُربةً من كُرَبِ يومِ القيامة»", source: "رواه مسلم" },
      { text: "«لا تحقِرَنَّ من المعروفِ شيئًا، ولو أن تلقى أخاك بوجهٍ طَلْق»", source: "رواه مسلم" },
      { text: "«أيها الناسُ، أفشوا السلام، وأطعموا الطعام، وصِلوا الأرحام، وصلُّوا بالليلِ والناسُ نيام، تدخلوا الجنةَ بسلام»", source: "رواه الترمذي وابن ماجه" },
      { text: "«أكملُ المؤمنين إيمانًا أحسنُهم خُلُقًا»", source: "رواه أبو داود والترمذي" },
    ],
  },
];
