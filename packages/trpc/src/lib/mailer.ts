import nodemailer from "nodemailer";

export type MailMessage = { to: string; subject: string; text: string; html: string };

/** The name mail apps show as the sender. */
export const MAIL_FROM_NAME = "منصة تبيان القرآنية";

/** Credentials come only from the server environment; a Gmail app password may be pasted with its spaces. */
function smtpSettings() {
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_APP_PASSWORD?.replace(/\s+/g, "");
  if (!user || !pass) return null;
  return { user, pass, host: process.env.SMTP_HOST?.trim() || "smtp.gmail.com", port: Number(process.env.SMTP_PORT) || 465 };
}

/** The Google Apps Script in tools/mail/mail-relay.gs, for hosts that block SMTP. Used first when set. */
function relaySettings() {
  const url = process.env.MAIL_RELAY_URL?.trim();
  const secret = process.env.MAIL_RELAY_SECRET?.trim();
  // The secret and the message leave the server only to Google.
  if (!url || !secret || !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url)) return null;
  return { url, secret };
}

export function isMailConfigured(): boolean {
  return relaySettings() !== null || smtpSettings() !== null;
}

function mailError(code: string) {
  return Object.assign(new Error(`Mail relay: ${code}`), { code });
}

async function sendThroughRelay(relay: { url: string; secret: string }, message: MailMessage) {
  // Apps Script always answers 200 through a redirect; only the JSON body tells whether it was sent.
  const response = await fetch(relay.url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ secret: relay.secret, name: MAIL_FROM_NAME, ...message }),
    signal: AbortSignal.timeout(30_000),
  });
  const result = await response.json().catch(() => null) as { ok?: boolean; error?: string } | null;
  if (!result?.ok) throw mailError(`RELAY_${result?.error ?? `HTTP_${response.status}`}`);
}

export async function sendMail(message: MailMessage): Promise<void> {
  const relay = relaySettings();
  if (relay) return sendThroughRelay(relay, message);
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
    await transport.sendMail({ from: { name: MAIL_FROM_NAME, address: settings.user }, ...message });
  } finally {
    transport.close();
  }
}
