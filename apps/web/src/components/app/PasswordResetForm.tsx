import { useEffect, useState } from "react";
import PrimaryButton from "./PrimaryButton";
import { trpc } from "@/providers/trpc";
import { useToast } from "@/hooks/useToast";
import { userFacingErrorMessage } from "@/lib/user-facing-error";
import { normalizeDigits } from "@workspace/tabyan-domain/input-normalization";
import { isNonWhitespacePassword } from "@workspace/tabyan-domain/password-validation";

const inputCls =
  "w-full rounded-xl border-2 border-input bg-white dark:bg-card px-4 py-3 font-readex text-lg outline-none focus:border-burgundy dark:focus:border-gold transition text-center";
const RESEND_SECONDS = 60;

/** Forgotten password: email → 6-digit code and a new password → back to sign-in. */
export default function PasswordResetForm({ initialEmail = "", onBack, onDone }: {
  initialEmail?: string; onBack: () => void; onDone: (email: string) => void;
}) {
  const { toast } = useToast();
  const [sent, setSent] = useState(false);
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [err, setErr] = useState("");
  const [wait, setWait] = useState(0);
  const request = trpc.auth.requestPasswordReset.useMutation();
  const reset = trpc.auth.resetPassword.useMutation();

  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait((value) => value - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  const sendCode = async () => {
    if (request.isPending || wait > 0) return;
    setErr("");
    if (!email.trim().includes("@")) return setErr("أدخل البريد الإلكتروني المسجّل في حسابك");
    try {
      await request.mutateAsync({ email: email.trim() });
      setSent(true);
      setCode("");
      setWait(RESEND_SECONDS);
    } catch (error) {
      setErr(userFacingErrorMessage(error, "تعذّر إرسال الرمز — حاول مرة أخرى"));
    }
  };

  const submit = async () => {
    if (reset.isPending) return;
    setErr("");
    if (code.length !== 6) return setErr("أدخل الرمز المكوّن من 6 أرقام");
    if (!isNonWhitespacePassword(password)) return setErr("أدخل كلمة السر الجديدة");
    if (password !== confirmPassword) return setErr("كلمتا السر غير متطابقتين");
    try {
      await reset.mutateAsync({ email: email.trim(), code, password, confirmPassword });
      toast("تم تغيير كلمة السر — سجّل الدخول بها", "success");
      onDone(email.trim());
    } catch (error) {
      setErr(userFacingErrorMessage(error, "تعذّر تغيير كلمة السر — حاول مرة أخرى"));
    }
  };

  return (
    <div>
      <div className="text-center mb-6">
        <h2 className="font-amiri text-2xl text-burgundy font-bold">استعادة كلمة السر</h2>
        <p className="text-sm text-muted-foreground font-readex mt-1">
          {sent
            ? "إذا كان هذا البريد مسجّلاً لحساب في تبيان، فسيصلك رمز من 6 أرقام صالح لمدة 15 دقيقة."
            : "أدخل البريد الإلكتروني المسجّل في حسابك لنرسل إليه رمز الاستعادة"}
        </p>
      </div>
      {sent ? (
        <>
          <p dir="ltr" className="mb-3 break-all text-center font-readex text-sm font-bold text-foreground">{email.trim()}</p>
          {/* Mail from the support address often lands in spam until the sending domain is set up. */}
          <div role="note" data-testid="reset-spam-note" className="mb-4 rounded-xl border border-gold/40 bg-gold/10 px-4 py-3 text-right font-readex">
            <p className="text-sm font-bold text-foreground">لم تصلك الرسالة خلال دقيقة؟</p>
            <p className="mt-1 text-xs leading-6 text-muted-foreground">افتح مجلد الرسائل غير المرغوبة (Spam)، فقد تصل إليه رسالتنا. وإن وجدتها هناك فاضغط «ليست رسالة غير مرغوب فيها» لتصلك رسائلنا القادمة في البريد الوارد.</p>
          </div>
          <input
            key="code" autoFocus dir="ltr" inputMode="numeric" autoComplete="one-time-code" value={code}
            onChange={(e) => { setCode(normalizeDigits(e.target.value).replace(/\D/g, "").slice(0, 6)); setErr(""); }}
            placeholder="رمز التحقق" aria-label="رمز التحقق" data-testid="input-reset-code" className={inputCls}
          />
          <input
            type="password" dir="ltr" autoComplete="new-password" value={password}
            onChange={(e) => { setPassword(e.target.value); setErr(""); }}
            placeholder="كلمة السر الجديدة" aria-label="كلمة السر الجديدة" data-testid="input-reset-password" className={`${inputCls} mt-3`}
          />
          <input
            type="password" dir="ltr" autoComplete="new-password" value={confirmPassword}
            onChange={(e) => { setConfirmPassword(e.target.value); setErr(""); }}
            onKeyDown={(e) => e.key === "Enter" && void submit()}
            placeholder="تأكيد كلمة السر الجديدة" aria-label="تأكيد كلمة السر الجديدة" data-testid="input-reset-confirm" className={`${inputCls} mt-3`}
          />
        </>
      ) : (
        <input
          key="email" autoFocus type="email" dir="ltr" autoComplete="email" value={email}
          onChange={(e) => { setEmail(e.target.value); setErr(""); }}
          onKeyDown={(e) => e.key === "Enter" && void sendCode()}
          placeholder="البريد الإلكتروني" aria-label="البريد الإلكتروني" data-testid="input-reset-email" className={inputCls}
        />
      )}
      {err ? <p role="alert" className="mt-3 text-center font-readex text-sm font-bold text-red-500">{err}</p> : null}
      <PrimaryButton
        data-testid="button-reset-submit"
        onClick={() => void (sent ? submit() : sendCode())}
        disabled={request.isPending || reset.isPending || (!sent && wait > 0)}
        className="w-full mt-5 py-3 text-base"
      >
        {sent
          ? (reset.isPending ? "جارٍ الحفظ…" : "حفظ كلمة السر الجديدة")
          : request.isPending ? "جارٍ الإرسال…" : wait > 0 ? `انتظر ${wait} ثانية` : "إرسال الرمز"}
      </PrimaryButton>
      {sent ? (
        <div className="mt-3 flex flex-wrap justify-center gap-x-5 gap-y-2 font-readex text-sm font-bold text-muted-foreground">
          <button type="button" onClick={() => void sendCode()} disabled={wait > 0 || request.isPending} className="py-1 hover:text-foreground transition disabled:opacity-60">
            {wait > 0 ? `إعادة الإرسال بعد ${wait} ثانية` : "إعادة إرسال الرمز"}
          </button>
          <button type="button" onClick={() => { setSent(false); setErr(""); }} className="py-1 hover:text-foreground transition">تغيير البريد</button>
        </div>
      ) : (
        <p className="mt-3 text-center font-readex text-xs text-muted-foreground">ليس في حسابك بريد إلكتروني؟ تواصل مع الدعم لاستعادة حسابك.</p>
      )}
      <button type="button" onClick={onBack} className="w-full mt-3 rounded-xl border-2 border-input py-3 font-readex font-bold text-sm text-muted-foreground hover:bg-muted transition">
        العودة لتسجيل الدخول
      </button>
    </div>
  );
}
