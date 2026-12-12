/**
 * مُرحِّل إيميلات تبيان — Google Apps Script يعمل على حساب الجيميل المرسِل.
 *
 * لماذا؟ Railway يحجب منافذ SMTP، فالسيرفر يرسل هنا عبر HTTPS والسكريبت يرسل من الجيميل.
 * السكريبت لا يقبل نصاً حراً: يبني الرسالة بنفسه من الرمز فقط، فلو تسرّب السر
 * لا يمكن استخدامه لإرسال رسائل عشوائية.
 *
 * الإعداد: Project Settings ← Script properties ← RELAY_SECRET (نفس قيمة EMAIL_RELAY_SECRET على Railway).
 * النشر: Deploy ← New deployment ← Web app ← Execute as: Me ← Who has access: Anyone.
 */

var PURPOSES = {
  reset: {
    subject: 'رمز استعادة كلمة المرور — تبيان',
    title: 'استعادة كلمة المرور',
    line: 'استخدم هذا الرمز لتعيين كلمة مرور جديدة لحسابك في تبيان:',
  },
  verify: {
    subject: 'رمز تأكيد البريد الإلكتروني — تبيان',
    title: 'تأكيد البريد الإلكتروني',
    line: 'استخدم هذا الرمز لتأكيد بريدك الإلكتروني في تبيان:',
  },
};

function doPost(e) {
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var secret = PropertiesService.getScriptProperties().getProperty('RELAY_SECRET');
    if (!secret || body.secret !== secret) return json_({ ok: false, error: 'unauthorized' });

    var to = String(body.to || '').trim();
    var code = String(body.code || '');
    var purpose = PURPOSES[body.purpose];
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to) || to.length > 150) return json_({ ok: false, error: 'bad_to' });
    if (!/^\d{6}$/.test(code)) return json_({ ok: false, error: 'bad_code' });
    if (!purpose) return json_({ ok: false, error: 'bad_purpose' });
    if (MailApp.getRemainingDailyQuota() < 1) return json_({ ok: false, error: 'quota' });

    MailApp.sendEmail({
      to: to,
      subject: purpose.subject,
      name: 'تبيان',
      body: purpose.title + '\n\n' + purpose.line + '\n\n' + code +
        '\n\nالرمز صالح لمدة 10 دقائق. إن لم تطلب هذا الرمز فتجاهل الرسالة.',
      htmlBody: html_(purpose, code),
    });
    return json_({ ok: true });
  } catch (err) {
    return json_({ ok: false, error: 'exception' });
  }
}

function html_(p, code) {
  return '<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;' +
    'background:#fffdf7;border:1px solid #e8dcc0;border-radius:12px;color:#2b2b2b;text-align:right">' +
    '<h2 style="margin:0 0 12px;color:#800020">' + p.title + '</h2>' +
    '<p style="margin:0 0 16px;line-height:1.8">' + p.line + '</p>' +
    '<div dir="ltr" style="font-size:32px;font-weight:bold;letter-spacing:8px;text-align:center;' +
    'padding:14px;background:#4c091b;color:#d4af37;border-radius:10px">' + code + '</div>' +
    '<p style="margin:16px 0 0;font-size:13px;color:#777;line-height:1.8">الرمز صالح لمدة 10 دقائق. ' +
    'إن لم تطلب هذا الرمز فتجاهل الرسالة، ولا تشاركه مع أحد.</p></div>';
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/** شغّلها مرة من المحرر لمنح الصلاحيات واختبار الإرسال لنفس الحساب */
function testSend() {
  var me = Session.getActiveUser().getEmail();
  MailApp.sendEmail({ to: me, subject: PURPOSES.reset.subject, name: 'تبيان',
    body: 'اختبار', htmlBody: html_(PURPOSES.reset, '123456') });
  Logger.log('أُرسل إلى ' + me + ' — المتبقي اليوم: ' + MailApp.getRemainingDailyQuota());
}
