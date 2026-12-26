import { beforeEach, describe, expect, it, vi } from "vitest";
import { authStore } from "./auth";

describe("a guest's pass", () => {
  beforeEach(() => {
    const kept = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => kept.set(key, value),
      removeItem: (key: string) => kept.delete(key),
    });
    return () => vi.unstubAllGlobals();
  });
  it("signs requests but is not an account on this device", () => {
    authStore.setGuest("guest-token");
    expect([authStore.token, authStore.role, authStore.isGuest, authStore.hasKnownAccount]).toEqual(["guest-token", "student", true, false]);
  });
  it("ends when a real account signs in", () => {
    authStore.setGuest("guest-token");
    authStore.set("real-token", "student", "x");
    expect([authStore.isGuest, authStore.hasKnownAccount]).toEqual([false, true]);
  });
});
