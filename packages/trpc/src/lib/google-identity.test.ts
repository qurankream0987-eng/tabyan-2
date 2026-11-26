import { beforeAll, describe, expect, it } from "vitest";

beforeAll(() => {
  process.env.DATABASE_URL ??= "postgres://unused:unused@127.0.0.1:5432/unused";
  process.env.SESSION_SECRET ??= "google-ticket-test-secret-value";
});

describe("google signup ticket", () => {
  it("round-trips the Google account and rejects a changed ticket", async () => {
    const { readGoogleTicket, signGoogleTicket } = await import("./google-identity");
    const ticket = signGoogleTicket({ sub: "google-sub", email: "student@gmail.com", name: "محمد أحمد" });
    expect(readGoogleTicket(ticket)).toMatchObject({ sub: "google-sub", email: "student@gmail.com", name: "محمد أحمد" });

    const [payload, signature] = ticket.split(".");
    expect(() => readGoogleTicket(`${payload}.${signature.slice(0, -1)}x`)).toThrow(/جوجل/);
  });

  it("sends a new Google account to the app without a session token", async () => {
    const { googleReturnUrl } = await import("./google-identity");
    const url = googleReturnUrl("app.1234567890", {
      status: "complete",
      ticket: "signed-ticket",
      name: "محمد",
      email: "student@gmail.com",
    });
    expect(url.startsWith("tabyan://auth/google?")).toBe(true);
    expect(url).not.toContain("token=");
    expect(url).toContain("status=complete");
  });
});
