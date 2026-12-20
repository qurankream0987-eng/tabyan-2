import nodemailer from "nodemailer";

export type MailMessage = { to: string; subject: string; text: string; html: string };

/** Credentials come only from the server environment; a Gmail app password may be pasted with its spaces. */
function smtpSettings() {
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_APP_PASSWORD?.replace(/\s+/g, "");
  if (!user || !pass) return null;
  return { user, pass, host: process.env.SMTP_HOST?.trim() || "smtp.gmail.com", port: Number(process.env.SMTP_PORT) || 465 };
}

export function isMailConfigured(): boolean {
  return smtpSettings() !== null;
}

export async function sendMail(message: MailMessage): Promise<void> {
  const settings = smtpSettings();
  if (!settings) throw new Error("MAIL_NOT_CONFIGURED");
  const transport = nodemailer.createTransport({
    host: settings.host,
    port: settings.port,
    secure: settings.port === 465,
    requireTLS: settings.port !== 465,
    auth: { user: settings.user, pass: settings.pass },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  try {
    await transport.sendMail({ from: { name: "تبيان", address: settings.user }, ...message });
  } finally {
    transport.close();
  }
}
