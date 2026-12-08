import { describe, expect, it, vi } from "vitest";

vi.mock("@workspace/db", () => ({
  db: {}, notificationOccasions: {}, notifications: {}, notificationSeries: {}, notificationSeriesItems: {},
  notificationSettings: {}, users: {}, adminNotificationsSent: {}, students: {},
}));

const { OCCASIONS, hijriOf, kuwaitClock, latestSeriesSlot, nextOccasionDate, nextSeriesSend, occasionFallsOn, seriesNotificationBody } =
  await import("./content-notifications");

const occasion = (key: string) => OCCASIONS.find((item) => item.key === key)!;
const fresh = { overrideDate: null, lastSentOn: null };

describe("Hijri occasions (Umm al-Qura, Kuwait days)", () => {
  it("reads the Umm al-Qura date", () => {
    expect(hijriOf("2026-02-18")).toEqual({ year: 1447, month: 9, day: 1 });
    expect(hijriOf("2026-05-26")).toEqual({ year: 1447, month: 12, day: 9 });
  });

  it("falls on the right days of 1447", () => {
    expect(occasionFallsOn(occasion("ramadan_start"), fresh, "2026-02-18")).toBe(true);
    expect(occasionFallsOn(occasion("eid_fitr"), fresh, "2026-03-20")).toBe(true);
    // The eve of Arafah (9 Dhul Hijjah = 26 May 2026) is the 25th.
    expect(occasionFallsOn(occasion("arafah_eve"), fresh, "2026-05-25")).toBe(true);
    expect(occasionFallsOn(occasion("eid_adha"), fresh, "2026-05-27")).toBe(true);
    expect(occasionFallsOn(occasion("friday"), fresh, "2026-12-04")).toBe(true);
    expect(occasionFallsOn(occasion("friday"), fresh, "2026-12-05")).toBe(false);
  });

  it("skips the white days of Ramadan and Dhul Hijjah", () => {
    // 12 Ramadan 1447 = 1 March 2026; 12 Dhul Hijjah 1447 = 29 May 2026.
    expect(hijriOf("2026-03-01")).toMatchObject({ month: 9, day: 12 });
    expect(occasionFallsOn(occasion("white_days"), fresh, "2026-03-01")).toBe(false);
    expect(occasionFallsOn(occasion("white_days"), fresh, "2026-05-29")).toBe(false);
  });

  it("follows a moved date (moon sighting) instead of the calendar, and never sends twice", () => {
    const moved = { overrideDate: "2026-02-19", lastSentOn: null };
    expect(occasionFallsOn(occasion("ramadan_start"), moved, "2026-02-18")).toBe(false);
    expect(occasionFallsOn(occasion("ramadan_start"), moved, "2026-02-19")).toBe(true);
    const sent = { overrideDate: null, lastSentOn: "2026-02-17" };
    expect(occasionFallsOn(occasion("ramadan_start"), sent, "2026-02-18")).toBe(false);
  });

  it("finds the next date of an occasion", () => {
    const now = new Date("2026-12-06T09:00:00Z");
    expect(nextOccasionDate(occasion("ramadan_start"), { ...fresh, sendHour: 9 }, now)).toBe("2027-02-08");
    expect(nextOccasionDate(occasion("friday"), { ...fresh, sendHour: 8 }, now)).toBe("2026-12-11");
  });
});

describe("rotating series (Kuwait hour)", () => {
  const createdAt = new Date("2026-12-01T05:00:00Z"); // Tuesday 08:00 Kuwait

  it("is due daily at its Kuwait hour", () => {
    const series = { frequency: "daily" as const, sendHour: 8, weekday: null, createdAt };
    expect(latestSeriesSlot(series, new Date("2026-12-06T05:10:00Z")).toISOString()).toBe("2026-12-06T05:00:00.000Z");
    expect(latestSeriesSlot(series, new Date("2026-12-06T04:59:00Z")).toISOString()).toBe("2026-12-05T05:00:00.000Z");
  });

  it("is due every other day from the day it was created", () => {
    const series = { frequency: "every_2_days" as const, sendHour: 8, weekday: null, createdAt };
    expect(latestSeriesSlot(series, new Date("2026-12-06T06:00:00Z")).toISOString()).toBe("2026-12-05T05:00:00.000Z");
  });

  it("is due weekly on its weekday", () => {
    const series = { frequency: "weekly" as const, sendHour: 9, weekday: 5, createdAt };
    expect(latestSeriesSlot(series, new Date("2026-12-06T06:00:00Z")).toISOString()).toBe("2026-12-04T06:00:00.000Z");
    expect(nextSeriesSend({ ...series, lastSentAt: new Date("2026-12-04T06:00:00Z") }, new Date("2026-12-06T06:00:00Z")).toISOString())
      .toBe("2026-12-11T06:00:00.000Z");
  });

  it("shows the source under the text", () => {
    expect(seriesNotificationBody({ text: "«الدينُ النصيحة»", source: "رواه مسلم" })).toBe("«الدينُ النصيحة»\n— رواه مسلم");
    expect(kuwaitClock(new Date("2026-12-06T21:30:00Z"))).toMatchObject({ iso: "2026-12-07", hour: 0 });
  });
});
