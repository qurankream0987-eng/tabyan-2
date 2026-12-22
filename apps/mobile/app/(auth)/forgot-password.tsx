import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { normalizeDigits } from "@workspace/tabyan-domain/input-normalization";
import { isNonWhitespacePassword } from "@workspace/tabyan-domain/password-validation";
import { Button, Card, Icon, Screen } from "../../components/ui";
import { useTheme } from "../../lib/theme";
import { trpc } from "../../lib/trpc";
import { userFacingErrorMessage } from "../../lib/user-facing-error";

const RESEND_SECONDS = 60;

/** Forgotten password: email → 6-digit code and a new password → back to sign-in. */
export default function ForgotPassword() {
  const { colors } = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ email?: string; role?: string }>();
  const [sent, setSent] = useState(false);
  const [email, setEmail] = useState(() => String(params.email ?? ""));
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [wait, setWait] = useState(0);
  const passwordRef = useRef<TextInput>(null);
  const confirmRef = useRef<TextInput>(null);
  const request = trpc.auth.requestPasswordReset.useMutation();
  const reset = trpc.auth.resetPassword.useMutation();

  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait((value) => value - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  const toLogin = (identifier?: string) => router.replace({
    pathname: "/login",
    params: { ...(params.role ? { role: params.role } : {}), ...(identifier ? { identifier } : {}) },
  });

  const sendCode = async () => {
    if (request.isPending || wait > 0) return;
    setError("");
    if (!email.trim().includes("@")) {
      setError("أدخل البريد الإلكتروني المسجّل في حسابك");
      return;
    }
    try {
      await request.mutateAsync({ email: email.trim() });
      setSent(true);
      setCode("");
      setWait(RESEND_SECONDS);
    } catch (caught) {
      setError(userFacingErrorMessage(caught, "تعذر إرسال الرمز. حاول مرة أخرى."));
    }
  };

  const submit = async () => {
    if (reset.isPending) return;
    setError("");
    if (code.length !== 6) return setError("أدخل الرمز المكوّن من 6 أرقام");
    if (!isNonWhitespacePassword(password)) return setError("أدخل كلمة السر الجديدة");
    if (password !== confirmPassword) return setError("كلمتا السر غير متطابقتين");
    try {
      await reset.mutateAsync({ email: email.trim(), code, password, confirmPassword });
      Alert.alert("تم تغيير كلمة السر", "سجّل الدخول بكلمة السر الجديدة.");
      toLogin(email.trim());
    } catch (caught) {
      setError(userFacingErrorMessage(caught, "تعذر تغيير كلمة السر. حاول مرة أخرى."));
    }
  };

  const inputStyle = [styles.input, { backgroundColor: colors.input, borderColor: colors.border, color: colors.text }];

  return (
    <View style={{ flex: 1 }}>
      <Screen contentStyle={styles.screen}>
        <Card style={styles.form}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="العودة لتسجيل الدخول"
            testID="reset-close"
            onPress={() => router.canGoBack() ? router.back() : toLogin()}
            style={[styles.closeButton, { backgroundColor: colors.card, borderColor: colors.border }]}
          >
            <Icon name="x" size={21} color={colors.primary} />
          </Pressable>
          <Text style={[styles.title, { color: colors.text }]}>استعادة كلمة السر</Text>
          <Text style={[styles.description, { color: colors.muted }]}>
            {sent
              ? "إذا كان هذا البريد مسجّلاً لحساب في تبيان، فسيصلك رمز من 6 أرقام صالح لمدة 15 دقيقة."
              : "أدخل البريد الإلكتروني المسجّل في حسابك لنرسل إليه رمز الاستعادة"}
          </Text>
          {sent ? (
            <>
              <Text style={[styles.email, { color: colors.text }]}>{email.trim()}</Text>
              {/* Mail from the support address often lands in spam until the sending domain is set up. */}
              <View testID="reset-spam-note" accessibilityRole="text" style={[styles.note, { backgroundColor: colors.selected, borderColor: colors.border }]}>
                <Text style={[styles.noteTitle, { color: colors.text }]}>لم تصلك الرسالة خلال دقيقة؟</Text>
                <Text style={[styles.noteBody, { color: colors.muted }]}>افتح مجلد الرسائل غير المرغوبة (Spam)، فقد تصل إليه رسالتنا. وإن وجدتها هناك فاضغط «ليست رسالة غير مرغوب فيها» لتصلك رسائلنا القادمة في البريد الوارد.</Text>
              </View>
              <TextInput
                key="code" testID="reset-code" accessibilityLabel="رمز التحقق" value={code} autoFocus
                onChangeText={(value) => { setCode(normalizeDigits(value).replace(/\D/g, "").slice(0, 6)); setError(""); }}
                placeholder="رمز التحقق" placeholderTextColor={colors.muted}
                keyboardType="number-pad" textContentType="oneTimeCode" autoComplete="one-time-code"
                style={inputStyle} textAlign="center" returnKeyType="next" onSubmitEditing={() => passwordRef.current?.focus()}
              />
              <TextInput
                ref={passwordRef} testID="reset-password" accessibilityLabel="كلمة السر الجديدة" value={password}
                onChangeText={(value) => { setPassword(value); setError(""); }}
                placeholder="كلمة السر الجديدة" placeholderTextColor={colors.muted}
                secureTextEntry={!showPassword} autoCapitalize="none" autoComplete="new-password" textContentType="newPassword"
                style={inputStyle} textAlign="center" returnKeyType="next" onSubmitEditing={() => confirmRef.current?.focus()}
              />
              <TextInput
                ref={confirmRef} testID="reset-confirm" accessibilityLabel="تأكيد كلمة السر الجديدة" value={confirmPassword}
                onChangeText={(value) => { setConfirmPassword(value); setError(""); }}
                placeholder="تأكيد كلمة السر الجديدة" placeholderTextColor={colors.muted}
                secureTextEntry={!showPassword} autoCapitalize="none" autoComplete="new-password" textContentType="newPassword"
                style={inputStyle} textAlign="center" returnKeyType="done" onSubmitEditing={() => void submit()}
              />
              <Pressable accessibilityRole="button" onPress={() => setShowPassword((value) => !value)} style={styles.link}>
                <Text style={[styles.linkText, { color: colors.muted }]}>{showPassword ? "إخفاء كلمة السر" : "إظهار كلمة السر"}</Text>
              </Pressable>
            </>
          ) : (
            <TextInput
              key="email" testID="reset-email" accessibilityLabel="البريد الإلكتروني" value={email} autoFocus
              onChangeText={(value) => { setEmail(value); setError(""); }}
              placeholder="البريد الإلكتروني" placeholderTextColor={colors.muted}
              keyboardType="email-address" autoCapitalize="none" autoCorrect={false} autoComplete="email" textContentType="emailAddress"
              style={inputStyle} textAlign="center" returnKeyType="send" onSubmitEditing={() => void sendCode()}
            />
          )}
          {error ? <Text accessibilityRole="alert" style={[styles.error, { color: colors.danger }]}>{error}</Text> : null}
          <Button
            testID="reset-submit"
            label={sent ? "حفظ كلمة السر الجديدة" : wait > 0 ? `انتظر ${wait} ثانية` : "إرسال الرمز"}
            onPress={() => void (sent ? submit() : sendCode())}
            loading={request.isPending || reset.isPending}
            disabled={sent ? !code || !password : !email.trim() || wait > 0}
            style={styles.submit}
          />
          {sent ? (
            <>
              <Pressable accessibilityRole="button" testID="reset-resend" disabled={wait > 0 || request.isPending} onPress={() => void sendCode()} style={[styles.link, { opacity: wait > 0 ? 0.6 : 1 }]}>
                <Text style={[styles.linkText, { color: colors.primary }]}>{wait > 0 ? `إعادة الإرسال بعد ${wait} ثانية` : "إعادة إرسال الرمز"}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => { setSent(false); setError(""); }} style={styles.link}>
                <Text style={[styles.linkText, { color: colors.muted }]}>تغيير البريد</Text>
              </Pressable>
            </>
          ) : (
            <Text style={[styles.description, styles.hint, { color: colors.muted }]}>ليس في حسابك بريد إلكتروني؟ تواصل مع الدعم لاستعادة حسابك.</Text>
          )}
        </Card>
      </Screen>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flexGrow: 1, paddingTop: 20, paddingBottom: 24, alignItems: "center", justifyContent: "center" },
  form: { width: "100%", maxWidth: 440, paddingHorizontal: 20, paddingTop: 56, paddingBottom: 20, borderRadius: 22, alignItems: "stretch" },
  closeButton: { position: "absolute", top: 12, left: 12, zIndex: 1, width: 40, height: 40, borderRadius: 20, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  title: { fontFamily: "Amiri_700Bold", fontSize: 27, lineHeight: 40, textAlign: "center" },
  description: { fontFamily: "IBMPlexSansArabic_400Regular", fontSize: 13, lineHeight: 22, textAlign: "center", marginTop: 4, marginBottom: 17 },
  hint: { marginTop: 14, marginBottom: 0 },
  email: { fontFamily: "IBMPlexSansArabic_600SemiBold", fontSize: 14, textAlign: "center", marginBottom: 12 },
  note: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 11, marginBottom: 14 },
  noteTitle: { fontFamily: "IBMPlexSansArabic_600SemiBold", fontSize: 13, lineHeight: 22, textAlign: "right" },
  noteBody: { fontFamily: "IBMPlexSansArabic_400Regular", fontSize: 12, lineHeight: 20, textAlign: "right", marginTop: 2 },
  input: { minHeight: 50, paddingVertical: 8, borderRadius: 14, borderWidth: 1, paddingHorizontal: 15, fontFamily: "IBMPlexSansArabic_400Regular", fontSize: 14, marginBottom: 11 },
  error: { fontFamily: "IBMPlexSansArabic_500Medium", fontSize: 12, textAlign: "center", lineHeight: 20, marginVertical: 8 },
  submit: { minHeight: 50, borderRadius: 999, marginTop: 10 },
  link: { minHeight: 44, alignItems: "center", justifyContent: "center" },
  linkText: { fontFamily: "IBMPlexSansArabic_600SemiBold", fontSize: 13 },
});
