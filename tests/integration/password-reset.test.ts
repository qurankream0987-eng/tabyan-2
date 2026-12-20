import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Runs against the local development database only; the email itself is captured.
const isLocal = /@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? "");
const sent: Array<{ to: string; text: string }> = [];
let failSend = false;
vi.mock("../../packages/trpc/src/lib/mailer", () => ({
  isMailConfigured: () => true,
  sendMail: async (message: { to: string; text: string }) => {
    if (failSend) throw Object.assign(new Error("blocked"), { code: "ETIMEDOUT" });
    sent.push(message);
  },
}));

describe.skipIf(!isLocal)("password reset by email", () => {
  const id = randomUUID();
  const email = `reset-${id.slice(0, 8)}@example.com`;
  const phone = `+9655${String(Date.now()).slice(-7)}`;
  const ip = `test-${id.slice(0, 8)}`;
  let m: typeof import("@workspace/db");
  let orm: typeof import("drizzle-orm");
  let api: any;
  const login = (password: string) => api.studentPasswordLogin({ identifier: email, password });
  const codeOf = (index = -1) => /\d{6}/.exec(sent.at(index)!.text)![0];
  const other = (code: string) => (code === "000000" ? "000001" : "000000");
  const reset = (code: string, password = "new-pass") => api.resetPassword({ email, code, password, confirmPassword: password });
  const request = async (address = email) => {
    const answer = await api.requestPasswordReset({ email: address });
    await new Promise((resolve) => setTimeout(resolve, 30));
    return answer;
  };

  beforeAll(async () => {
    m = await import("@workspace/db");
    orm = await import("drizzle-orm");
    const { authRouter } = await import("../../packages/trpc/src/routers/auth");
    api = authRouter.createCaller({ req: { headers: { "x-forwarded-for": ip } }, res: {}, user: null } as never);
    const bcrypt = (await import("../../packages/trpc/node_modules/bcryptjs").catch(() => import("bcryptjs" as string))).default;
    await m.db.insert(m.users).values({ id, fullName: "طالب اختبار الاستعادة", phone, email, role: "student", passwordHash: await bcrypt.hash("old-pass", 4) });
  });
  beforeEach(async () => {
    sent.length = 0;
    failSend = false;
    await m.db.delete(m.passwordResetCodes).where(orm.eq(m.passwordResetCodes.userId, id));
  });
  afterAll(async () => {
    if (!m) return;
    await m.db.delete(m.users).where(orm.eq(m.users.id, id));
    await m.db.delete(m.securityEvents).where(orm.eq(m.securityEvents.ipAddress, ip));
    await m.db.delete(m.studentPasswordLoginAttempts).where(orm.inArray(m.studentPasswordLoginAttempts.identifier, [email, phone, phone.slice(4)]));
    await m.pool.end();
  });

  it("answers the same for an unknown address and sends nothing", async () => {
    expect(await request("nobody-here@example.com")).toEqual(await request());
    expect(sent.map((message) => message.to)).toEqual([email]);
  });

  it("changes the password once, signs out old sessions and lifts the login lock", async () => {
    const { token } = await login("old-pass");
    for (const identifier of [email, phone.slice(4)]) {
      await m.db.insert(m.studentPasswordLoginAttempts).values({
        id: randomUUID(), identifier, failedAttempts: 5, failureTimestamps: [], blockedUntil: new Date(Date.now() + 3600000), updatedAt: new Date(),
      });
    }
    await expect(login("old-pass")).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
    await request(email.toUpperCase());
    const code = codeOf();
    const [stored] = await m.db.select().from(m.passwordResetCodes).where(orm.eq(m.passwordResetCodes.userId, id));
    expect(JSON.stringify(stored)).not.toContain(`"${code}"`);
    await expect(reset(code)).resolves.toEqual({ ok: true });
    expect(await m.db.select().from(m.authTokens).where(orm.eq(m.authTokens.token, token))).toHaveLength(0);
    await expect(login("new-pass")).resolves.toMatchObject({ ok: true });
    await expect(api.studentPasswordLogin({ identifier: phone.slice(4), password: "new-pass" })).resolves.toMatchObject({ ok: true });
    await expect(login("old-pass")).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(reset(code)).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("rejects the right code after five wrong ones", async () => {
    await request();
    const code = codeOf();
    for (let i = 0; i < 5; i++) await expect(reset(other(code))).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(reset(code)).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("rejects an expired code and accepts Arabic digits before that", async () => {
    await request();
    const code = codeOf();
    await m.db.update(m.passwordResetCodes).set({ expiresAt: new Date(Date.now() - 1000) }).where(orm.eq(m.passwordResetCodes.userId, id));
    await expect(reset(code)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await m.db.update(m.passwordResetCodes).set({ expiresAt: new Date(Date.now() + 60000) }).where(orm.eq(m.passwordResetCodes.userId, id));
    await expect(reset(code.replace(/\d/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)]))).resolves.toEqual({ ok: true });
  });

  it("waits a minute between codes, and only the newest works", async () => {
    await request();
    const first = codeOf();
    await request();
    expect(sent).toHaveLength(1);
    await m.db.update(m.passwordResetCodes).set({ createdAt: new Date(Date.now() - 61000) }).where(orm.eq(m.passwordResetCodes.userId, id));
    await request();
    expect(sent).toHaveLength(2);
    if (first !== codeOf()) await expect(reset(first)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(reset(codeOf())).resolves.toEqual({ ok: true });
  });

  it("does not count a code whose email failed", async () => {
    failSend = true;
    await expect(request()).resolves.toEqual({ ok: true });
    await vi.waitFor(async () => expect(await m.db.select().from(m.passwordResetCodes).where(orm.eq(m.passwordResetCodes.userId, id))).toHaveLength(0));
    failSend = false;
    await request();
    expect(sent).toHaveLength(1);
  });
});
