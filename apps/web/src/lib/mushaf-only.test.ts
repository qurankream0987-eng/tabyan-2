import { describe, expect, it } from "vitest";
import { homeFor, MUSHAF_ONLY } from "./mushaf-only";

describe("mushaf-only build", () => {
  it("is off unless the build asks for it", () => {
    expect(MUSHAF_ONLY).toBe(false);
    expect(["student", "teacher", "admin"].map((role) => homeFor(role))).toEqual(["/student/home", "/teacher", "/admin"]);
  });
  it("brings every account back to the Mushaf", () => {
    expect(["student", "teacher", "admin"].map((role) => homeFor(role, true))).toEqual(["/mushaf", "/mushaf", "/mushaf"]);
  });
});
