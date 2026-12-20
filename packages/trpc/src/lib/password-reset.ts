import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import type { MailMessage } from "./mailer";

export const RESET_CODE_TTL_MS = 15 * 60 * 1000;
export const RESET_CODE_MAX_ATTEMPTS = 5;
export const RESET_RESEND_COOLDOWN_MS = 60 * 1000;
export const RESET_MAX_CODES_PER_HOUR = 4;

export function createResetCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

/** Bound to the row id, so equal codes never share a stored hash. */
export function resetCodeHash(rowId: string, code: string): string {
  return createHash("sha256").update(`tabyan-password-reset:${rowId}:${code}`).digest("hex");
}

export function resetCodeMatches(rowId: string, code: string, storedHash: string): boolean {
  const given = Buffer.from(resetCodeHash(rowId, code), "hex");
  const stored = Buffer.from(storedHash, "hex");
  return given.length === stored.length && timingSafeEqual(given, stored);
}

export function resetCodeEmail(to: string, code: string): MailMessage {
  const minutes = RESET_CODE_TTL_MS / 60_000;
  return {
    to,
    subject: "رمز استعادة كلمة المرور في تبيان",
    text: [
      "السلام عليكم،",
      "",
      `رمز استعادة كلمة المرور لحسابك في تبيان: ${code}`,
      "",
      `الرمز صالح لمدة ${minutes} دقيقة ويُستخدم مرة واحدة. لا تشاركه مع أحد، ففريق تبيان لا يطلبه منك.`,
      "إذا لم تطلب استعادة كلمة المرور، فتجاهل هذه الرسالة؛ كلمة المرور الحالية لم تتغير.",
    ].join("\n"),
    html: `<!doctype html><html lang="ar" dir="rtl"><body style="margin:0;padding:24px;background:#f7f3ea;font-family:Tahoma,Arial,sans-serif;color:#2b2320">
<div dir="rtl" style="max-width:460px;margin:0 auto;background:#ffffff;border:1px solid #e6dcc8;border-radius:12px;padding:28px;text-align:right;line-height:1.8">
<p style="margin:0 0 12px">السلام عليكم،</p>
<p style="margin:0 0 16px">رمز استعادة كلمة المرور لحسابك في تبيان:</p>
<p dir="ltr" style="margin:0 0 16px;text-align:center;font-size:32px;font-weight:bold;letter-spacing:8px;color:#6b1f2a">${code}</p>
<p style="margin:0 0 12px">الرمز صالح لمدة ${minutes} دقيقة ويُستخدم مرة واحدة. لا تشاركه مع أحد، ففريق تبيان لا يطلبه منك.</p>
<p style="margin:0;font-size:13px;color:#766a60">إذا لم تطلب استعادة كلمة المرور، فتجاهل هذه الرسالة؛ كلمة المرور الحالية لم تتغير.</p>
</div></body></html>`,
  };
}
