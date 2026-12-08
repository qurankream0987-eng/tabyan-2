// Pure planning for the local morning/evening adhkar reminders (no Expo imports, so it is testable).

export type AdhkarPeriod = "morning" | "evening";

/** One day's prayer times as the Aladhan calendar gives them ("05:01" or "05:01 (+03)"). */
export type DayTimings = { year: number; month: number; day: number; fajr: string; asr: string };

export type PlannedReminder = { id: string; period: AdhkarPeriod; at: Date; title: string; body: string; url: string };

export const ADHKAR_REMINDER_PREFIX = "adhkar-";
export const ADHKAR_DAYS_AHEAD = 7;
/** Minutes after Fajr / Asr: time for the prayer itself first. */
export const ADHKAR_OFFSET_MINUTES = 30;
/** Without the phone's location: fixed local times. */
const FALLBACK_TIME: Record<AdhkarPeriod, string> = { morning: "06:30", evening: "16:30" };

const MORNING_BODIES = [
  "«أصبحنا وأصبح الملك لله» — حان وقت أذكار الصباح",
  "ابدأ يومك بذكر الله: أذكار الصباح بانتظارك",
  "«اللهم بك أصبحنا وبك أمسينا» — أذكار الصباح",
];
const EVENING_BODIES = [
  "«أمسينا وأمسى الملك لله» — حان وقت أذكار المساء",
  "اختم نهارك بذكر الله: أذكار المساء بانتظارك",
  "«اللهم بك أمسينا وبك أصبحنا» — أذكار المساء",
];

export function parseClock(raw: string): { h: number; m: number } | null {
  const match = /^(\d{1,2}):(\d{2})/.exec(raw.trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  return h < 24 && m < 60 ? { h, m } : null;
}

const pad = (n: number) => String(n).padStart(2, "0");

function reminder(period: AdhkarPeriod, year: number, month: number, day: number, clock: { h: number; m: number }, offset: number): PlannedReminder {
  const at = new Date(year, month - 1, day, clock.h, clock.m + offset, 0, 0);
  const bodies = period === "morning" ? MORNING_BODIES : EVENING_BODIES;
  return {
    id: `${ADHKAR_REMINDER_PREFIX}${year}-${pad(month)}-${pad(day)}-${period}`,
    period,
    at,
    title: period === "morning" ? "أذكار الصباح" : "أذكار المساء",
    body: bodies[day % bodies.length],
    url: `/student/adhkar?period=${period}`,
  };
}

/**
 * Reminders for the next `ADHKAR_DAYS_AHEAD` days starting today (device local time).
 * With prayer times: Fajr/Asr + offset. Without (`timings` null or a day missing): fixed times.
 * Anything already in the past is dropped.
 */
export function planAdhkarReminders(timings: DayTimings[] | null, now: Date): PlannedReminder[] {
  const byDate = new Map((timings ?? []).map((t) => [`${t.year}-${t.month}-${t.day}`, t]));
  const out: PlannedReminder[] = [];
  for (let i = 0; i < ADHKAR_DAYS_AHEAD; i += 1) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    const y = d.getFullYear();
    const mo = d.getMonth() + 1;
    const da = d.getDate();
    const t = byDate.get(`${y}-${mo}-${da}`);
    const fajr = t ? parseClock(t.fajr) : null;
    const asr = t ? parseClock(t.asr) : null;
    out.push(fajr
      ? reminder("morning", y, mo, da, fajr, ADHKAR_OFFSET_MINUTES)
      : reminder("morning", y, mo, da, parseClock(FALLBACK_TIME.morning)!, 0));
    out.push(asr
      ? reminder("evening", y, mo, da, asr, ADHKAR_OFFSET_MINUTES)
      : reminder("evening", y, mo, da, parseClock(FALLBACK_TIME.evening)!, 0));
  }
  return out.filter((r) => r.at.getTime() > now.getTime() + 60_000);
}

/** Aladhan /v1/calendar rows → DayTimings (gregorian date is "DD-MM-YYYY"). */
export function calendarToTimings(rows: unknown): DayTimings[] {
  if (!Array.isArray(rows)) return [];
  const out: DayTimings[] = [];
  for (const row of rows as Array<{ timings?: Record<string, string>; date?: { gregorian?: { date?: string } } }>) {
    const date = row?.date?.gregorian?.date;
    const match = date ? /^(\d{2})-(\d{2})-(\d{4})$/.exec(date) : null;
    if (!match || !row.timings?.Fajr || !row.timings?.Asr) continue;
    out.push({ day: Number(match[1]), month: Number(match[2]), year: Number(match[3]), fajr: row.timings.Fajr, asr: row.timings.Asr });
  }
  return out;
}
