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
    subject: "رمز التحقق لاستعادة كلمة المرور | تبيان",
    text: [
      "السلام عليكم،",
      "",
      `وصلنا طلب لاستعادة كلمة المرور لحسابك في تبيان. رمز الاستعادة: ${code}`,
      "",
      `الرمز صالح لمدة ${minutes} دقيقة ويُستخدم مرة واحدة. لا تشاركه مع أحد، ففريق تبيان لا يطلبه منك.`,
      "إذا لم تطلب استعادة كلمة المرور، فتجاهل هذه الرسالة؛ كلمة المرور الحالية لم تتغير.",
    ].join("\n"),
    // Tables and inline styles only: mail apps drop stylesheets and web fonts, so the font list falls back
    // to the best Arabic face each system has (Segoe UI on Windows, SF Arabic on Apple, Noto on Android).
    html: `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>استعادة كلمة المرور</title></head>
<body style="margin:0;padding:0;background:#f3efe6;font-family:'IBM Plex Sans Arabic','Segoe UI','SF Arabic','Geeza Pro','Noto Sans Arabic',Tahoma,Arial,sans-serif">
<div style="display:none;max-height:0;overflow:hidden">رمز التحقق صالح لمدة ${minutes} دقيقة ويُستخدم مرة واحدة.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f3efe6" style="background:#f3efe6"><tr><td align="center" style="padding:32px 12px">
<table role="presentation" dir="rtl" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;font-family:'IBM Plex Sans Arabic','Segoe UI','SF Arabic','Geeza Pro','Noto Sans Arabic',Tahoma,Arial,sans-serif">
<tr><td align="right" style="padding:0 4px 14px;font-size:22px;font-weight:bold;color:#800020;letter-spacing:0">تبيان <span style="font-size:13px;font-weight:normal;color:#8a7d70">| منصة قرآنية لتعلّم القرآن الكريم</span></td></tr>
<tr><td bgcolor="#ffffff" style="background:#ffffff;border:1px solid #e7dfd0;border-top:4px solid #800020;border-radius:10px;padding:32px 28px;color:#2b2320">
<h1 style="margin:0 0 12px;font-size:21px;line-height:1.5;font-weight:bold;color:#2b2320">استعادة كلمة المرور</h1>
<p style="margin:0 0 24px;font-size:16px;line-height:1.9;color:#4a4039">السلام عليكم، وصلنا طلب لاستعادة كلمة المرور لحسابك في تبيان. أدخل رمز التحقق التالي في صفحة الاستعادة:</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" bgcolor="#faf6ec" style="background:#faf6ec;border:1px solid #e2cf95;border-radius:8px;padding:18px 8px">
<div style="font-size:13px;color:#8a7d70;margin:0 0 6px">رمز التحقق</div>
<div dir="ltr" style="font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:34px;line-height:1.2;font-weight:bold;letter-spacing:10px;color:#800020">${code}</div></td></tr></table>
<p style="margin:20px 0 0;font-size:15px;line-height:1.9;color:#4a4039">الرمز صالح لمدة <b>${minutes} دقيقة</b> ويُستخدم مرة واحدة فقط.</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:24px"><tr><td style="border-top:1px solid #eee7da;padding-top:18px;font-size:14px;line-height:1.9;color:#6b5f56">
لا تشارك هذا الرمز مع أي شخص؛ فريق تبيان لن يطلبه منك أبداً.<br>إذا لم تطلب استعادة كلمة المرور، فتجاهل هذه الرسالة، وستبقى كلمة المرور الحالية كما هي.</td></tr></table>
</td></tr>
<tr><td align="center" style="padding:18px 8px 0;font-size:12px;line-height:1.9;color:#8a7d70">وصلتك هذه الرسالة تلقائياً من منصة تبيان، ولا يُتابَع الرد عليها.<br><a href="https://www.tibyanquran.com" dir="ltr" style="color:#800020;text-decoration:none">www.tibyanquran.com</a></td></tr>
</table></td></tr></table></body></html>`,
  };
}
