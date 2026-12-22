import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isMailConfigured, sendMail } from "./mailer";
import { resetCodeEmail } from "./password-reset";

const SECRET = "s".repeat(48);
const URL_OK = "https://script.google.com/macros/s/AKfy_test-1/exec";
const source = readFileSync(new URL("../../../../tools/mail/mail-relay.gs", import.meta.url), "utf8");

/** Runs the real Apps Script file with Google's services stubbed. */
function relayScript(secret = SECRET, quota = 100) {
  const mails: Array<Record<string, unknown>> = [];
  const context: Record<string, any> = {
    console: { error: () => undefined },
    MailApp: { getRemainingDailyQuota: () => quota, sendEmail: (mail: Record<string, unknown>) => mails.push(mail) },
    ContentService: { MimeType: { JSON: "json" }, createTextOutput: (text: string) => ({ setMimeType: () => text }) },
  };
  runInNewContext(source.replace("__MAIL_RELAY_SECRET__", secret), context);
  return { mails, post: (contents: string) => context.doPost({ postData: { contents } }) as string };
}

function connect(script: ReturnType<typeof relayScript>) {
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: { body: string }) => new Response(script.post(init.body))));
}

describe("mail through the Apps Script relay", () => {
  beforeEach(() => {
    vi.stubEnv("SMTP_USER", "");
    vi.stubEnv("MAIL_RELAY_URL", URL_OK);
    vi.stubEnv("MAIL_RELAY_SECRET", SECRET);
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("delivers the recovery message", async () => {
    const script = relayScript();
    connect(script);
    await sendMail(resetCodeEmail("student@example.com", "123456"));
    expect(script.mails).toHaveLength(1);
    expect(script.mails[0]).toMatchObject({ to: "student@example.com", name: "منصة تبيان القرآنية", body: expect.stringContaining("123456"), htmlBody: expect.stringContaining("123456") });
    expect(script.mails[0].htmlBody).not.toContain("<img");
  });

  it("fails when the secret is wrong, the daily limit is used up, or Google answers with a page", async () => {
    const wrong = relayScript("x".repeat(48));
    connect(wrong);
    await expect(sendMail(resetCodeEmail("a@example.com", "123456"))).rejects.toMatchObject({ code: "RELAY_FORBIDDEN" });
    expect(wrong.mails).toHaveLength(0);
    connect(relayScript(SECRET, 0));
    await expect(sendMail(resetCodeEmail("a@example.com", "123456"))).rejects.toMatchObject({ code: "RELAY_QUOTA" });
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>login</html>", { status: 200 })));
    await expect(sendMail(resetCodeEmail("a@example.com", "123456"))).rejects.toMatchObject({ code: "RELAY_HTTP_200" });
  });

  it("refuses several recipients, an unset secret, and any address outside Google", () => {
    const script = relayScript();
    expect(script.post(JSON.stringify({ secret: SECRET, to: "a@example.com,b@example.com", subject: "s", text: "t" }))).toContain("BAD_REQUEST");
    // A sender name that could smuggle in another address is replaced by the brand name.
    script.post(JSON.stringify({ secret: SECRET, to: "a@example.com", subject: "s", text: "t", name: "x <evil@example.com>" }));
    expect(script.mails.pop()).toMatchObject({ name: "تبيان" });
    expect(relayScript("").post(JSON.stringify({ secret: "", action: "ping" }))).toContain("FORBIDDEN");
    expect(script.mails).toHaveLength(0);
    expect(isMailConfigured()).toBe(true);
    vi.stubEnv("MAIL_RELAY_URL", "https://example.com/macros/s/x/exec");
    expect(isMailConfigured()).toBe(false);
  });
});
