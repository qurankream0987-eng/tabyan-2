import { describe, expect, it, vi } from "vitest";

vi.mock("@workspace/db", () => ({ db: {}, notifications: {}, notificationSettings: {}, pushDevices: {} }));
vi.mock("@workspace/tabyan-trpc/admin-broadcast", () => ({ dispatchDueBroadcasts: async () => 0 }));
vi.mock("@workspace/tabyan-trpc/content-notifications", () => ({ dispatchDueContent: async () => 0 }));

const { allowedBySettings } = await import("./pushDispatch");

const settings = {
  pushEnabled: true, sessionReminders: true, sessionChanges: true, evaluations: true, achievements: true,
  announcements: true, ayahOfDay: true, payments: true, adhkarReminders: true, hadithOfDay: true, occasions: true,
} as Parameters<typeof allowedBySettings>[1];

describe("which notifications reach the phone", () => {
  it("sends everything by default and when the user has no settings row", () => {
    expect(allowedBySettings("general", settings)).toBe(true);
    expect(allowedBySettings("fatwa", undefined)).toBe(true);
  });

  it("respects the master switch", () => {
    expect(allowedBySettings("fatwa", { ...settings!, pushEnabled: false })).toBe(false);
  });

  it("respects each category's switch", () => {
    expect(allowedBySettings("reminder", { ...settings!, sessionReminders: false })).toBe(false);
    expect(allowedBySettings("result", { ...settings!, evaluations: false })).toBe(false);
    expect(allowedBySettings("ayah_day", { ...settings!, ayahOfDay: false })).toBe(false);
    expect(allowedBySettings("general", { ...settings!, announcements: false })).toBe(false);
    expect(allowedBySettings("hadith_day", { ...settings!, hadithOfDay: false })).toBe(false);
    expect(allowedBySettings("hadith_day", { ...settings!, ayahOfDay: false })).toBe(true);
    expect(allowedBySettings("occasion", { ...settings!, occasions: false })).toBe(false);
    // A personal reply follows only the master switch.
    expect(allowedBySettings("fatwa", { ...settings!, announcements: false })).toBe(true);
  });
});
