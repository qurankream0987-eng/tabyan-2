/** Birthdate choices for student registration. Every option is a date the server accepts: age 4–100. */

export const BIRTH_MONTH_NAMES = [
  "يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو",
  "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر",
] as const;

export type CalendarParts = { year: number; month: number; day: number };

export function daysInCalendarMonth(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function shiftYears(now: Date, years: number): CalendarParts {
  const year = now.getUTCFullYear() + years;
  const month = now.getUTCMonth() + 1;
  const day = Math.min(now.getUTCDate(), daysInCalendarMonth(year, month));
  return { year, month, day };
}

function addDays(parts: CalendarParts, days: number): CalendarParts {
  const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  date.setUTCDate(date.getUTCDate() + days);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

/** Inclusive range. The newest allowed date is exactly 4 years ago; the oldest is one day after 101 years ago. */
export function birthdateLimits(now = new Date()) {
  return { min: addDays(shiftYears(now, -101), 1), max: shiftYears(now, -4) };
}

function range(start: number, end: number) {
  const values: number[] = [];
  for (let value = start; value <= end; value++) values.push(value);
  return values;
}

export function birthYears(now = new Date()) {
  const { min, max } = birthdateLimits(now);
  return range(min.year, max.year).reverse();
}

export function birthMonths(year: number, now = new Date()) {
  const { min, max } = birthdateLimits(now);
  if (year < min.year || year > max.year) return [];
  const start = year === min.year ? min.month : 1;
  const end = year === max.year ? max.month : 12;
  return range(start, end);
}

export function birthDays(year: number, month: number, now = new Date()) {
  const { min, max } = birthdateLimits(now);
  const months = birthMonths(year, now);
  if (!months.includes(month)) return [];
  const start = year === min.year && month === min.month ? min.day : 1;
  const end = year === max.year && month === max.month
    ? Math.min(daysInCalendarMonth(year, month), max.day)
    : daysInCalendarMonth(year, month);
  return range(start, end);
}

export function clampBirthParts(parts: { year: string; month: string; day: string }, now = new Date()) {
  const years = birthYears(now);
  const fallbackYear = years[Math.min(years.length - 1, 12)] ?? years[0];
  const year = years.includes(Number(parts.year)) ? Number(parts.year) : fallbackYear;
  const months = birthMonths(year, now);
  const month = months.includes(Number(parts.month)) ? Number(parts.month) : months[0];
  const days = birthDays(year, month, now);
  const day = days.includes(Number(parts.day)) ? Number(parts.day) : days[0];
  return { year: String(year), month: String(month), day: String(day) };
}

/** A valid starting point near age 12, so the wheels open on a realistic date instead of the boundary. */
export function defaultBirthParts(now = new Date()) {
  const shifted = shiftYears(now, -12);
  return clampBirthParts({
    year: String(shifted.year),
    month: String(shifted.month),
    day: String(shifted.day),
  }, now);
}

export function formatBirthdate(year: string, month: string, day: string) {
  const name = BIRTH_MONTH_NAMES[Number(month) - 1];
  if (!year || !name || !day) return "";
  return `${Number(day)} ${name} ${year}`;
}
