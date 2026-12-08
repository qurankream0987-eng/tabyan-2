import { describe, expect, it } from "vitest";
import { calendarToTimings, planAdhkarReminders } from "../lib/notifications/adhkar-plan";

describe("adhkar reminder plan", () => {
  const now = new Date(2026, 11, 6, 10, 0); // 6 Dec 2026, 10:00 local

  it("schedules Fajr/Asr + 30 min and drops what already passed", () => {
    const timings = [
      { year: 2026, month: 12, day: 6, fajr: "04:55 (+03)", asr: "14:40 (+03)" },
      { year: 2026, month: 12, day: 7, fajr: "04:56 (+03)", asr: "14:40 (+03)" },
    ];
    const plan = planAdhkarReminders(timings, now);
    expect(plan[0].id).toBe("adhkar-2026-12-06-evening");
    expect(plan[0].at.getHours()).toBe(15);
    expect(plan[0].at.getMinutes()).toBe(10);
    expect(plan[1].id).toBe("adhkar-2026-12-07-morning");
    expect(plan[1].at.getHours()).toBe(5);
    expect(plan[1].at.getMinutes()).toBe(26);
    expect(plan[1].url).toBe("/student/adhkar?period=morning");
    // 7 days × 2 minus this morning's, which passed.
    expect(plan).toHaveLength(13);
  });

  it("falls back to fixed times without prayer times", () => {
    const plan = planAdhkarReminders(null, now);
    const morning = plan.find((p) => p.id === "adhkar-2026-12-08-morning")!;
    expect([morning.at.getHours(), morning.at.getMinutes()]).toEqual([6, 30]);
    const evening = plan.find((p) => p.id === "adhkar-2026-12-06-evening")!;
    expect([evening.at.getHours(), evening.at.getMinutes()]).toEqual([16, 30]);
  });

  it("reads the Aladhan calendar shape", () => {
    expect(calendarToTimings([{ timings: { Fajr: "05:01 (+03)", Asr: "14:41 (+03)" }, date: { gregorian: { date: "06-12-2026" } } }, { bad: true }]))
      .toEqual([{ year: 2026, month: 12, day: 6, fajr: "05:01 (+03)", asr: "14:41 (+03)" }]);
  });
});
