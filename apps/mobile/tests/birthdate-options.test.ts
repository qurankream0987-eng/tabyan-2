import { describe, expect, it } from "vitest";
import { getStudentRegistrationAge } from "@workspace/tabyan-trpc/registration-validation";
import {
  birthDays,
  birthMonths,
  birthYears,
  birthdateLimits,
  clampBirthParts,
  defaultBirthParts,
} from "../lib/account/birthdate-options";

const now = new Date(Date.UTC(2026, 11, 1));

function iso(year: number, month: number, day: number) {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

describe("student birthdate picker options", () => {
  it("offers only dates whose age is between 4 and 100", () => {
    const { min, max } = birthdateLimits(now);
    expect(getStudentRegistrationAge(iso(max.year, max.month, max.day), now)).toBe(4);
    expect(getStudentRegistrationAge(iso(min.year, min.month, min.day), now)).toBe(100);
    expect(birthYears(now)[0]).toBe(max.year);
    expect(birthYears(now).at(-1)).toBe(min.year);
    expect(birthMonths(max.year, now)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(birthDays(max.year, 12, now)).toEqual([1]);
    expect(birthMonths(min.year, now)).toEqual([12]);
    expect(birthDays(min.year, 12, now)[0]).toBe(2);
  });

  it("clamps a short month and keeps an explicit choice inside the range", () => {
    expect(clampBirthParts({ year: "2022", month: "12", day: "31" }, now)).toEqual({
      year: "2022",
      month: "12",
      day: "1",
    });
    expect(clampBirthParts({ year: "2014", month: "6", day: "15" }, now)).toEqual({
      year: "2014",
      month: "6",
      day: "15",
    });
    const fallback = defaultBirthParts(now);
    expect(getStudentRegistrationAge(iso(Number(fallback.year), Number(fallback.month), Number(fallback.day)), now)).toBe(12);
  });
});
