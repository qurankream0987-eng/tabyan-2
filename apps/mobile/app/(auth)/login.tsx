import { useRouter } from "expo-router";
import { useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Alert, Image, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { Button, Card, Icon, Screen } from "../../components/ui";
import { useTheme } from "../../lib/theme";
import { trpc } from "../../lib/trpc";
import { useAuth } from "../../lib/auth";
import { userFacingErrorMessage } from "../../lib/user-facing-error";
import { normalizeLoginIdentifier, resolveNativeLoginMethod, type NativeLoginRole } from "../../lib/account/native-login-method";
import { holdGoogleCompletion, openGoogleSignIn } from "../../lib/account/google-sign-in";
import { openAppleSignIn } from "../../lib/account/apple-sign-in";
import { GoogleButton, OrDivider } from "../../components/auth/google-button";
import { AppleAuthButton } from "../../components/auth/apple-button";
import { useBiometricEnrollment } from "../../components/account/biometric-setting";
import {
  biometricSupport, clearBiometricCredential, takeAutoPrompt, withBiometric, confirmBiometric, readBiometricCredential, saveBiometricCredential,
  type BiometricCredential, type BiometricSupport,
} from "../../lib/account/biometric";

function errorMessage(error: unknown) {
  return userFacingErrorMessage(error, "تعذر تسجيل الدخول. تحقق من بياناتك.");
}

export default function Login() {
  const { colors, isDark } = useTheme();
  const { signIn } = useAuth();
  const router = useRouter();
  const params = useLocalSearchParams<{
    identifier?: string;
    role?: "student" | "teacher" | "admin";
    reason?: "existing-account";
  }>();
  const [identifier, setIdentifier] = useState(() => String(params.identifier ?? ""));
  const [password, setPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(true);
  // Without a role the screen signs in anyone: phone or email for students and
  // teachers, a username for teachers and admins.
  const loginRole: NativeLoginRole = params.role ?? "any";
  const staffLogin = loginRole === "teacher" || loginRole === "admin";
  const [error, setError] = useState("");
  const studentLogin = trpc.auth.studentPasswordLogin.useMutation();
  const accountLogin = trpc.auth.passwordLogin.useMutation();
  const googleClient = trpc.auth.googleClient.useQuery(undefined, { enabled: !staffLogin });
  const appleContinue = trpc.auth.appleContinue.useMutation();
  const [googleBusy, setGoogleBusy] = useState(false);
  const [appleBusy, setAppleBusy] = useState(false);
  const biometricLogin = trpc.auth.biometricLogin.useMutation();
  const enableBiometric = useBiometricEnrollment();
  const [bioSupport, setBioSupport] = useState<BiometricSupport | null>(null);
  const [bioCredential, setBioCredential] = useState<BiometricCredential | null>(null);
  const [bioBusy, setBioBusy] = useState(false);
  const autoPrompted = useRef(false);
  const loading = studentLogin.isPending || accountLogin.isPending || googleBusy || appleBusy || bioBusy;
  // Fingerprint/face sign-in is offered when this phone holds a credential for the role being signed in.
  const bioReady = Boolean(bioSupport?.available && bioCredential && loginRole !== "admin" && (loginRole === "any" || loginRole === bioCredential.role));

  const goHome = (role: string) => router.replace(role === "teacher" ? "/teacher" : role === "admin" ? "/admin" : "/student/home");

  const loginWithBiometric = async () => {
    if (!bioCredential || !bioSupport) return;
    setError("");
    const confirmed = await confirmBiometric(`الدخول إلى تبيان ${withBiometric(bioSupport.label)}`);
    if (confirmed !== "ok") {
      if (confirmed === "failed") setError(`تعذر التحقق ${withBiometric(bioSupport.label)}. سجّل الدخول بكلمة السر.`);
      return;
    }
    setBioBusy(true);
    try {
      const result = await biometricLogin.mutateAsync({ deviceId: bioCredential.deviceId, secret: bioCredential.secret });
      await saveBiometricCredential({ ...bioCredential, secret: result.secret, name: result.name });
      const role = result.role === "teacher" ? "teacher" : "student";
      await signIn(result.token, role, result.name);
      goHome(role);
    } catch (caught) {
      // A revoked or replaced device: forget it here so the password form is the way in.
      const code = (caught as { data?: { code?: string } })?.data?.code;
      if (code === "UNAUTHORIZED" || code === "FORBIDDEN") {
        await clearBiometricCredential();
        setBioCredential(null);
      }
      setError(errorMessage(caught));
    } finally {
      setBioBusy(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    void Promise.all([biometricSupport(), readBiometricCredential()]).then(([support, credential]) => {
      if (cancelled) return;
      setBioSupport(support);
      setBioCredential(credential);
    });
    return () => { cancelled = true; };
  }, []);

  // The first login screen after the app opens asks for the fingerprint/face by itself (not after a sign-out).
  useEffect(() => {
    if (!bioReady || autoPrompted.current || params.identifier || params.reason) return;
    autoPrompted.current = true;
    if (!takeAutoPrompt()) return;
    void loginWithBiometric();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bioReady]);

  /** After a password sign-in on a phone with a fingerprint/face set up and nothing enrolled yet, offer it once. */
  const offerBiometric = async (role: string) => {
    if (role === "admin" || !bioSupport?.available || bioCredential) return;
    const label = bioSupport.label;
    const wants = await new Promise<boolean>((resolve) => {
      Alert.alert(`الدخول ${withBiometric(label)}`, `هل تريد الدخول في المرات القادمة ${withBiometric(label)} بدل كتابة كلمة السر؟`, [
        { text: "ليس الآن", style: "cancel", onPress: () => resolve(false) },
        { text: "تفعيل", onPress: () => resolve(true) },
      ], { cancelable: true, onDismiss: () => resolve(false) });
    });
    if (!wants) return;
    try {
      await enableBiometric(bioSupport, null);
    } catch {
      // Sign-in already succeeded; it can be turned on later from the settings.
    }
  };

  const submitLogin = async () => {
    setError("");
    const value = normalizeLoginIdentifier(identifier);
    if (!value || !password) {
      setError(loginRole === "admin" ? "أدخل اسم المستخدم وكلمة السر" : loginRole === "teacher" ? "أدخل اسم المستخدم أو رقم الهاتف وكلمة السر" : "أدخل رقم الهاتف أو البريد الإلكتروني وكلمة السر");
      return;
    }
    try {
      const loginMethod = resolveNativeLoginMethod(loginRole, value);
      if (loginMethod === "invalid-student-identifier") {
        setError("حساب الطالب يسجل الدخول برقم الهاتف أو البريد الإلكتروني فقط");
        return;
      }
      const result = loginMethod === "student"
        ? await studentLogin.mutateAsync({ identifier: value, password, rememberMe })
        : await accountLogin.mutateAsync({ username: value, password, rememberMe });

      if (params.role && result.role !== params.role) {
        const roleName = params.role === "teacher" ? "معلم" : params.role === "admin" ? "مشرف" : "طالب";
        throw new Error(`هذا الحساب ليس حساب ${roleName}`);
      }

      await signIn(result.token, result.role, result.name);
      await offerBiometric(result.role);
      goHome(result.role);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  };

  const continueWithApple = async () => {
    setAppleBusy(true);
    setError("");
    try {
      const credential = await openAppleSignIn();
      if (credential.status === "cancelled") return;
      if (credential.status === "error") {
        setError(credential.message);
        return;
      }
      const result = await appleContinue.mutateAsync({
        identityToken: credential.identityToken,
        rawNonce: credential.rawNonce,
        fullName: credential.fullName || undefined,
      });
      if (result.status === "login") {
        const role = result.role === "teacher" ? "teacher" : "student";
        await signIn(result.token, role, result.name);
        router.replace(role === "teacher" ? "/teacher" : "/student/home");
        return;
      }
      if (result.status === "complete") {
        holdGoogleCompletion({ ticket: result.ticket, fullName: result.fullName, email: result.email, provider: "apple" });
        router.push({ pathname: "/register", params: { mode: "choice" } });
        return;
      }
      setError(result.message);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setAppleBusy(false);
    }
  };

  const continueWithGoogle = async () => {
    const clientId = googleClient.data?.clientId;
    if (!clientId) {
      setError("دخول جوجل غير متاح الآن");
      return;
    }
    setGoogleBusy(true);
    setError("");
    try {
      const result = await openGoogleSignIn(clientId);
      if (result.status === "cancelled") return;
      if (result.status === "login") {
        const role = result.role === "teacher" ? "teacher" : "student";
        await signIn(result.token, role, result.name);
        router.replace(role === "teacher" ? "/teacher" : "/student/home");
        return;
      }
      if (result.status === "complete") {
        holdGoogleCompletion(result);
        router.push({ pathname: "/register", params: { mode: "choice" } });
        return;
      }
      setError(result.message);
    } catch {
      setError("تعذر الدخول بجوجل");
    } finally {
      setGoogleBusy(false);
    }
  };

  return (
    <View style={{ flex: 1 }}>
      <Screen contentStyle={styles.screen}>
        <Card style={styles.form}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="إغلاق تسجيل الدخول"
            testID="login-close"
            onPress={() => router.canGoBack() ? router.back() : router.replace("/")}
            style={[styles.closeButton, { backgroundColor: colors.card, borderColor: colors.border }]}
          >
            <Icon name="x" size={21} color={colors.primary} />
          </Pressable>
          <Image source={isDark ? require("../../assets/images/logo-dark.png") : require("../../assets/images/logo-light.png")} resizeMode="contain" style={styles.logo} accessibilityLabel="تبيان" />
          <Text style={[styles.title, { color: colors.text }]}>
            {loginRole === "teacher" ? "دخول المعلم" : loginRole === "admin" ? "دخول المشرف" : "تسجيل الدخول"}
          </Text>
          <Text style={[styles.description, { color: colors.muted }]}>
            {!staffLogin
              ? "استخدم رقم الهاتف أو البريد الإلكتروني مع كلمة السر"
              : loginRole === "teacher"
                ? "استخدم اسم المستخدم أو رقم الهاتف مع كلمة السر"
                : "استخدم اسم المستخدم وكلمة السر"}
          </Text>
          {params.reason === "existing-account" && !staffLogin ? (
            <View style={[styles.notice, { backgroundColor: colors.input, borderColor: colors.border }]}>
              <Icon name="info" size={18} color={colors.primary} />
              <Text style={[styles.noticeText, { color: colors.text }]}>
                هذا الرقم مرتبط بحساب موجود. أدخل كلمة السر لتسجيل الدخول؛ لن تُنشأ كلمة سر جديدة.
              </Text>
            </View>
          ) : null}
          <TextInput
            value={identifier}
            onChangeText={(value) => { setIdentifier(value); setError(""); }}
            placeholder={!staffLogin ? "الهاتف أو البريد الإلكتروني" : loginRole === "teacher" ? "اسم المستخدم أو رقم الهاتف" : "اسم المستخدم"}
            placeholderTextColor={colors.muted}
            autoCapitalize="none"
            keyboardType="default"
            style={[styles.input, { backgroundColor: colors.input, borderColor: colors.border, color: colors.text }]}
            textAlign="center"
            autoComplete="username"
          />
          <TextInput
            value={password}
            onChangeText={(value) => { setPassword(value); setError(""); }}
            placeholder="كلمة السر"
            placeholderTextColor={colors.muted}
            secureTextEntry
            autoComplete="current-password"
            style={[styles.input, { backgroundColor: colors.input, borderColor: colors.border, color: colors.text }]}
            textAlign="center"
          />
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: rememberMe }}
            testID="login-remember-me"
            onPress={() => setRememberMe((value) => !value)}
            style={styles.remember}
          >
            <View style={[styles.check, { borderColor: rememberMe ? colors.primary : colors.border, backgroundColor: rememberMe ? colors.primary : "transparent" }]}>
              {rememberMe ? <Icon name="check" size={14} color={colors.primaryText} /> : null}
            </View>
            <Text style={[styles.rememberText, { color: colors.muted }]}>تذكرني على هذا الجهاز</Text>
          </Pressable>
          {error ? <Text style={[styles.error, { color: colors.danger }]}>{error}</Text> : null}
          <Button
            testID="login-submit"
            label={loading ? "جارٍ الدخول…" : !staffLogin ? "تسجيل الدخول" : "دخول"}
            onPress={() => void submitLogin()}
            loading={loading}
            disabled={!identifier.trim() || !password}
            style={styles.submit}
          />
          {loginRole !== "admin" ? (
            <Pressable
              accessibilityRole="link"
              testID="login-forgot-password"
              onPress={() => router.push({
                pathname: "/forgot-password",
                params: { ...(params.role ? { role: params.role } : {}), ...(identifier.includes("@") ? { email: identifier.trim() } : {}) },
              })}
              style={styles.forgot}
            >
              <Text style={[styles.forgotText, { color: colors.primary }]}>نسيت كلمة السر؟</Text>
            </Pressable>
          ) : null}
          {bioReady && bioSupport ? (
            <Pressable
              testID="login-biometric"
              accessibilityRole="button"
              accessibilityLabel={`الدخول ${withBiometric(bioSupport.label)}`}
              disabled={loading}
              onPress={() => void loginWithBiometric()}
              style={[styles.biometric, { borderColor: colors.border, opacity: loading ? 0.6 : 1 }]}
            >
              <Icon name={bioSupport.icon} size={20} color={colors.primary} />
              <Text style={[styles.biometricText, { color: colors.text }]} numberOfLines={1}>
                الدخول {withBiometric(bioSupport.label)}{bioCredential?.name ? ` — ${bioCredential.name.split(" ")[0]}` : ""}
              </Text>
            </Pressable>
          ) : null}
          {!staffLogin && (Platform.OS === "ios" || googleClient.data?.clientId) ? (
            <>
              <OrDivider color={colors.muted} lineColor={colors.border} />
              {Platform.OS === "ios" ? (
                <AppleAuthButton testID="login-apple" disabled={loading || appleBusy} onPress={() => void continueWithApple()} />
              ) : null}
              {googleClient.data?.clientId ? (
                <GoogleButton testID="login-google" busy={googleBusy} disabled={loading} onPress={() => void continueWithGoogle()} style={Platform.OS === "ios" ? styles.googleAfterApple : undefined} />
              ) : null}
            </>
          ) : null}
          {!staffLogin ? (
            <Pressable
              testID="login-register-new-account"
              onPress={() => router.push("/register")}
              style={[styles.register, { borderColor: colors.border, marginTop: 12 }]}
            >
              <Text style={[styles.registerText, { color: colors.text }]}>إنشاء حساب جديد</Text>
            </Pressable>
          ) : null}
        </Card>
      </Screen>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flexGrow: 1, paddingTop: 20, paddingBottom: 24, alignItems: "center", justifyContent: "center" },
  form: { width: "100%", maxWidth: 440, paddingHorizontal: 20, paddingTop: 46, paddingBottom: 20, borderRadius: 22, alignItems: "stretch" },
  closeButton: { position: "absolute", top: 12, left: 12, zIndex: 1, width: 40, height: 40, borderRadius: 20, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  logo: { width: 56, height: 48, alignSelf: "center", marginBottom: 8 },
  title: { fontFamily: "Amiri_700Bold", fontSize: 27, lineHeight: 40, textAlign: "center" },
  description: { fontFamily: "IBMPlexSansArabic_400Regular", fontSize: 12, lineHeight: 21, textAlign: "center", marginTop: 4, marginBottom: 17 },
  notice: { flexDirection: "row-reverse", alignItems: "flex-start", gap: 8, borderWidth: 1, borderRadius: 14, padding: 12, marginBottom: 14 },
  noticeText: { flex: 1, fontFamily: "IBMPlexSansArabic_500Medium", fontSize: 12, lineHeight: 20, textAlign: "right" },
  input: { minHeight: 50, paddingVertical: 8, borderRadius: 14, borderWidth: 1, paddingHorizontal: 15, fontFamily: "IBMPlexSansArabic_400Regular", fontSize: 14, marginBottom: 11 },
  remember: { flexDirection: "row-reverse", justifyContent: "center", alignItems: "center", gap: 8, marginTop: 1, marginBottom: 5, paddingHorizontal: 4 },
  check: { width: 22, height: 22, borderRadius: 7, borderWidth: 1, alignItems: "center", justifyContent: "center", flexShrink: 0 },
  // Wraps on narrow phones instead of truncating.
  rememberText: { flexShrink: 1, minWidth: 150, fontFamily: "IBMPlexSansArabic_500Medium", fontSize: 13, lineHeight: 20, textAlign: "right" },
  error: { fontFamily: "IBMPlexSansArabic_500Medium", fontSize: 12, textAlign: "center", lineHeight: 20, marginVertical: 8 },
  submit: { minHeight: 50, borderRadius: 999, marginTop: 10 },
  forgot: { minHeight: 44, alignItems: "center", justifyContent: "center", marginTop: 4 },
  forgotText: { fontFamily: "IBMPlexSansArabic_600SemiBold", fontSize: 13 },
  googleAfterApple: { marginTop: 10 },
  biometric: { minHeight: 48, borderRadius: 999, borderWidth: 1, flexDirection: "row-reverse", alignItems: "center", justifyContent: "center", gap: 8, marginTop: 10, paddingHorizontal: 16 },
  biometricText: { flexShrink: 1, fontFamily: "IBMPlexSansArabic_600SemiBold", fontSize: 14 },
  register: { minHeight: 48, borderRadius: 999, borderWidth: 1, justifyContent: "center", alignItems: "center" },
  registerText: { fontFamily: "IBMPlexSansArabic_600SemiBold", fontSize: 14 },
});
