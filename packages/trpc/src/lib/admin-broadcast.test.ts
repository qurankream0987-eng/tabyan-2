import { describe, expect, it, vi } from "vitest";

vi.mock("@workspace/db", () => ({ db: {}, adminNotificationsSent: {}, notifications: {}, students: {}, users: {} }));

const { latestRecurringSlot } = await import("./admin-broadcast");

describe("recurring admin notifications (Kuwait time, UTC+3)", () => {
  const created = new Date("2026-11-20T10:00:00Z"); // a Friday, 13:00 in Kuwait

  it("is due at 06:00 Kuwait (03:00 UTC) the same day once that time has passed", () => {
    expect(latestRecurringSlot("daily_morning", created, new Date("2026-11-26T05:00:00Z"))?.toISOString()).toBe("2026-11-26T03:00:00.000Z");
  });

  it("falls back to yesterday's slot before today's time", () => {
    expect(latestRecurringSlot("daily_evening", created, new Date("2026-11-26T12:00:00Z"))?.toISOString()).toBe("2026-11-25T18:00:00.000Z");
  });

  it("repeats weekly on the weekday of its first send", () => {
    // 2026-11-26 is a Thursday: the latest Friday 06:00 Kuwait is 2026-11-20 03:00 UTC.
    expect(latestRecurringSlot("weekly", created, new Date("2026-11-26T12:00:00Z"))?.toISOString()).toBe("2026-11-20T03:00:00.000Z");
  });

  it("ignores an unknown pattern", () => {
    expect(latestRecurringSlot("hourly", created, new Date())).toBeNull();
  });
});
