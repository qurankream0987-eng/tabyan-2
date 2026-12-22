/**
 * تبيان: إرسال رسائل السيرفر من حساب Gmail هذا.
 * Google Apps Script web app. Railway blocks SMTP, so the API posts each message here over HTTPS.
 * Deploy as: Web app / Execute as: Me / Who has access: Anyone.
 * Replace the placeholder with the server's MAIL_RELAY_SECRET; never commit the real value.
 */
var SECRET = "__MAIL_RELAY_SECRET__";

function doPost(e) {
  var body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (error) {
    return answer({ ok: false, error: "BAD_REQUEST" });
  }
  if (!body || SECRET.length < 32 || body.secret !== SECRET) return answer({ ok: false, error: "FORBIDDEN" });
  try {
    // Checks the connection without sending anything.
    if (body.action === "ping") return answer({ ok: true, version: 3, remaining: MailApp.getRemainingDailyQuota() });
    if (!/^[^\s@,;<>]+@[^\s@,;<>]+$/.test(String(body.to)) || !body.subject || !body.text) {
      return answer({ ok: false, error: "BAD_REQUEST" });
    }
    if (MailApp.getRemainingDailyQuota() < 1) return answer({ ok: false, error: "QUOTA" });
    // The sender name comes from the server; a missing or odd one falls back to the brand name.
    var name = typeof body.name === "string" && /^[^<>@"\r\n]{1,60}$/.test(body.name) ? body.name : "تبيان";
    var mail = { to: body.to, subject: body.subject, body: body.text, htmlBody: body.html || undefined, name: name };
    MailApp.sendEmail(mail);
    return answer({ ok: true });
  } catch (error) {
    console.error(error);
    return answer({ ok: false, error: "SEND_FAILED" });
  }
}

function answer(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}
