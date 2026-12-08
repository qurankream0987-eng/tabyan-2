import { useLocalSearchParams, useRouter, useFocusEffect } from "expo-router";
import { useCallback, useId, useMemo, useRef, useState } from "react";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import {
  FlatList,
  AccessibilityInfo,
  Image,
  Keyboard,
  Modal as NativeModal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  findNodeHandle,
} from "react-native";
import { Button, Card, Header, Screen } from "../../components/ui";
import { useTheme, palette } from "../../lib/theme";
import { trpc } from "../../lib/trpc";
import { useAuth } from "../../lib/auth";
import { COUNTRIES, normalizeNationalPhoneInput, toE164, validatePhoneNumber } from "@workspace/tabyan-domain/countries";
import { normalizeDigits } from "@workspace/tabyan-domain/input-normalization";
import { userFacingErrorDetails } from "../../lib/user-facing-error";
import { toast } from "../../lib/toast";
import { detectCountry } from "../../lib/account/detect-country";
import { openGoogleSignIn, takeGoogleCompletion } from "../../lib/account/google-sign-in";
import { openAppleSignIn } from "../../lib/account/apple-sign-in";
import { GoogleButton, OrDivider } from "../../components/auth/google-button";
import { AppleAuthButton } from "../../components/auth/apple-button";
import { BirthdatePicker, type BirthdatePickerHandle } from "../../components/auth/birthdate-picker";
import { registrationProgress, studentRegistrationFlow } from "../../lib/account/registration-steps";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  getStudentRegistrationAge,
  getStudentRegistrationStepDecision,
  normalizedStudentRegistrationName,
  registrationStepForField,
  validateStudentRegistration,
  validateStudentRegistrationStep,
  type StudentRegistrationField,
  type StudentRegistrationValues,
} from "@workspace/tabyan-trpc/registration-validation";

type Step = "choice" | "name" | "birthdate" | "phone" | "school" | "level" | "grade" | "password" | "email";
type SchoolStage = "primary" | "middle" | "high";

const STAGES: Array<{ key: SchoolStage; title: string }> = [
  { key: "primary", title: "الابتدائية" },
  { key: "middle", title: "المتوسطة" },
  { key: "high", title: "الثانوية" },
];

const GRADES: Record<SchoolStage, string[]> = {
  primary: ["الصف الأول", "الصف الثاني", "الصف الثالث", "الصف الرابع", "الصف الخامس"],
  middle: ["الصف السادس", "الصف السابع", "الصف الثامن", "الصف التاسع"],
  high: ["الصف العاشر", "الصف الحادي عشر", "الصف الثاني عشر"],
};

/** Web StudentRegisterFlow ProgressBar: «الخطوة X من Y», the percentage, and a burgundy→gold fill. */
export function RegistrationProgress({ number, total, percent }: { number: number; total: number; percent: number }) {
  const { colors, isDark } = useTheme();
  const [width, setWidth] = useState(0);
  const gradientId = useId();
  const fillWidth = Math.round((width * percent) / 100);
  return (
    <>
      <View style={styles.progressHeader}>
        <Text style={[styles.progressText, { color: colors.muted }]}>الخطوة {number} من {total}</Text>
        <Text style={[styles.progressText, { color: isDark ? palette.gold : palette.goldDark }]}>{percent}%</Text>
      </View>
      <View
        style={[styles.progressTrack, { backgroundColor: isDark ? `${palette.gold}1A` : `${palette.burgundy}1A` }]}
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      >
        {width > 0 && fillWidth > 0 ? (
          <Svg width={width} height={8} style={styles.progressSvg}>
            <Defs>
              <LinearGradient id={`reg-${gradientId}`} x1="0" y1="0" x2={width} y2="0" gradientUnits="userSpaceOnUse">
                {/* Fill grows from the right (RTL): gold at the start, burgundy at the far end. */}
                <Stop offset="0" stopColor={palette.burgundy} />
                <Stop offset="1" stopColor={palette.gold} />
              </LinearGradient>
            </Defs>
            <Rect x={width - fillWidth} y={0} width={fillWidth} height={8} rx={4} fill={`url(#reg-${gradientId})`} />
          </Svg>
        ) : null}
      </View>
    </>
  );
}

function StepHeader({ title, subtitle }: { title: string; subtitle?: string }) {
  const { colors } = useTheme();
  return (
    <View style={styles.stepHeader}>
      <Text style={[styles.stepTitle, { color: colors.text }]}>{title}</Text>
      {subtitle ? <Text style={[styles.stepSubtitle, { color: colors.muted }]}>{subtitle}</Text> : null}
    </View>
  );
}

function ChoiceCard({
  title,
  subtitle,
  selected,
  onPress,
  fieldRef,
}: {
  title: string;
  subtitle?: string;
  selected: boolean;
  onPress: () => void;
  fieldRef?: (node: View | null) => void;
}) {
  const { colors, isDark } = useTheme();
  return (
    <Pressable
      ref={fieldRef}
      onPress={onPress}
      style={[
        styles.choice,
        {
          backgroundColor: selected ? (isDark ? `${palette.gold}18` : `${palette.burgundy}0d`) : colors.input,
          borderColor: selected ? (isDark ? palette.gold : palette.burgundy) : colors.border,
        },
      ]}
    >
      <View style={styles.choiceCopy}>
        <Text style={[styles.choiceTitle, { color: colors.text }]}>{title}</Text>
        {subtitle ? <Text style={[styles.choiceSubtitle, { color: colors.muted }]}>{subtitle}</Text> : null}
      </View>
      <View style={[styles.radio, { borderColor: selected ? colors.primary : colors.border }]}>
        {selected ? <View style={[styles.radioDot, { backgroundColor: colors.primary }]} /> : null}
      </View>
    </Pressable>
  );
}

export function CountryPicker({ dial, onSelect }: { dial: string; onSelect: (value: string) => void }) {
  const { colors, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const selected = COUNTRIES.find((country) => country.dial === dial) ?? COUNTRIES[0];

  return (
    <>
      <Pressable
        onPress={() => { Keyboard.dismiss(); setOpen(true); }}
        accessibilityLabel="الدولة ورمز الاتصال"
        style={[styles.countryButton, { backgroundColor: colors.input, borderColor: colors.border }]}
      >
        <Text style={[styles.countryButtonText, { color: colors.text }]}>{selected.flag} {selected.name}</Text>
        <Text style={[styles.countryDial, { color: colors.muted }]}>+{selected.dial} ︾</Text>
      </Pressable>
      <NativeModal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.countryModal, { backgroundColor: isDark ? "#451322" : "#FFFCF5", paddingBottom: Math.max(24, insets.bottom + 16) }]}>
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: colors.text }]}>اختر الدولة</Text>
              <Pressable onPress={() => setOpen(false)} accessibilityLabel="إغلاق اختيار الدولة">
                <Text style={[styles.closeText, { color: colors.primary }]}>إغلاق</Text>
              </Pressable>
            </View>
            <FlatList
              data={COUNTRIES}
              keyExtractor={(country) => country.iso}
              keyboardShouldPersistTaps="handled"
              renderItem={({ item }) => (
                <Pressable
                  onPress={() => { onSelect(item.dial); setOpen(false); }}
                  style={[styles.countryRow, { borderBottomColor: colors.border }]}
                >
                  <Text style={[styles.countryName, { color: colors.text }]}>{item.flag} {item.name}</Text>
                  <Text style={[styles.countryDial, { color: colors.muted }]}>+{item.dial}</Text>
                </Pressable>
              )}
            />
          </View>
        </View>
      </NativeModal>
    </>
  );
}

export default function Register() {
  const { colors, isDark } = useTheme();
  const { signIn } = useAuth();
  const router = useRouter();
  const params = useLocalSearchParams<{ mode?: string }>();
  const startAtChoice = params.mode === "choice";
  const [step, setStep] = useState<Step>(() => startAtChoice ? "choice" : "name");
  const [fullName, setFullName] = useState("");
  const [dobY, setDobY] = useState("");
  const [dobM, setDobM] = useState("");
  const [dobD, setDobD] = useState("");
  const [dial, setDial] = useState("965");
  const [phone, setPhone] = useState("");
  const [phoneHasInvalidCharacters, setPhoneHasInvalidCharacters] = useState(false);
  const [inSchool, setInSchool] = useState<boolean | null>(null);
  const [stage, setStage] = useState<SchoolStage | null>(null);
  const [grade, setGrade] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [email, setEmail] = useState("");
  const [googleTicket, setGoogleTicket] = useState("");
  const [appleTicket, setAppleTicket] = useState("");
  // A provider name that already has the three parts registration asks for skips that step.
  const [providerSkipName, setProviderSkipName] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [appleBusy, setAppleBusy] = useState(false);
  const [error, setError] = useState("");
  const [locating, setLocating] = useState(false);
  const registrationFieldRefs = useRef<Partial<Record<StudentRegistrationField, TextInput | View | BirthdatePickerHandle | null>>>({});
  const confirmPasswordRef = useRef<TextInput | null>(null);
  const checkPhone = trpc.auth.checkPhone.useMutation();
  const completeProfile = trpc.auth.completeProfile.useMutation();
  const googleClient = trpc.auth.googleClient.useQuery();
  const appleContinue = trpc.auth.appleContinue.useMutation();
  const busy = checkPhone.isPending || completeProfile.isPending || googleBusy || appleBusy;
  const socialTicket = googleTicket || appleTicket;
  const birthDate = dobY && dobM && dobD ? `${dobY}-${dobM.padStart(2, "0")}-${dobD.padStart(2, "0")}` : "";
  const age = useMemo(() => getStudentRegistrationAge(birthDate), [birthDate]);
  const phoneValidationError = phoneHasInvalidCharacters
    ? "رقم الهاتف غير صحيح، يرجى التأكد من الرقم وإعادة المحاولة."
    : validatePhoneNumber(dial, normalizeNationalPhoneInput(dial, phone));
  const registrationValues: StudentRegistrationValues = {
    fullName,
    birthDate,
    phoneError: phoneValidationError,
    inSchool,
    schoolStage: stage,
    schoolGrade: grade,
    password,
    confirmPassword,
    email,
    googleAccount: !!socialTicket,
  };
  const serverError = completeProfile.error ? userFacingErrorDetails(completeProfile.error, "تعذر إنشاء الحساب. حاول مرة أخرى.") : null;
  const visibleError = error || serverError?.message || "";

  const applyExternalAccount = (pending: { ticket: string; fullName: string; email: string; provider?: "google" | "apple" }) => {
    const apple = pending.provider === "apple";
    setAppleTicket(apple ? pending.ticket : "");
    setGoogleTicket(apple ? "" : pending.ticket);
    const providerName = normalizedStudentRegistrationName(pending.fullName);
    setFullName(providerName);
    setEmail(pending.email);
    const nameReady = !validateStudentRegistrationStep("name", {
      fullName: providerName, birthDate: "", phoneError: null, inSchool: null, schoolStage: null,
      schoolGrade: "", password: "", confirmPassword: "", email: pending.email, googleAccount: true,
    });
    setProviderSkipName(nameReady);
    setStep(nameReady ? "birthdate" : "name");
    setError("");
  };

  useFocusEffect(useCallback(() => {
    const pending = takeGoogleCompletion();
    if (!pending) return;
    applyExternalAccount(pending);
  }, []));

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
        applyExternalAccount({ ...result, provider: "apple" });
        return;
      }
      setError(result.message);
    } catch (caught) {
      setError(userFacingErrorDetails(caught, "تعذر الدخول بأبل").message);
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
        applyExternalAccount({ ...result, provider: "google" });
        return;
      }
      setError(result.message);
    } catch {
      setError("تعذر الدخول بجوجل");
    } finally {
      setGoogleBusy(false);
    }
  };
  // The web flow ends at a biometric (WebAuthn) step; there is no equivalent here without a native module, so registration ends at the email step.
  const flow = studentRegistrationFlow(inSchool, socialTicket ? { skipName: providerSkipName } : undefined);
  // With Google the school step (out of school) or the grade step is the last one.
  const finishLabel = completeProfile.isPending ? "جارٍ إنشاء الحساب…" : "إنشاء الحساب";
  const progress = step === "choice" ? null : registrationProgress(flow, step);

  const clearError = () => {
    setError("");
    if (completeProfile.error) completeProfile.reset();
  };

  const focusRegistrationField = (field: StudentRegistrationField) => {
    requestAnimationFrame(() => {
      const target = registrationFieldRefs.current[field];
      if (!target) return;
      if ("focus" in target && typeof target.focus === "function") {
        target.focus();
        return;
      }
      const nativeHandle = findNodeHandle(target as TextInput);
      if (nativeHandle !== null) AccessibilityInfo.setAccessibilityFocus(nativeHandle);
    });
  };

  const clearErrorWhenStepIsValid = (
    validationStep: Exclude<Step, "choice">,
    changes: Partial<StudentRegistrationValues>,
  ) => {
    if (error && !validateStudentRegistrationStep(validationStep, { ...registrationValues, ...changes })) {
      clearError();
    }
  };

  const goBack = () => {
    clearError();
    if (step === "name" && startAtChoice) setStep("choice");
    else if (step === "birthdate") setStep("name");
    else if (step === "phone") setStep("birthdate");
    else if (step === "school") setStep("phone");
    else if (step === "level") setStep("school");
    else if (step === "grade") setStep("level");
    else if (step === "password") setStep(inSchool ? "grade" : "school");
    else if (step === "email") setStep("password");
    else router.back();
  };

  /** Web `detectLocation`: pick the country from the device position, with the same notices. */
  const locateCountry = async () => {
    if (locating) return;
    setLocating(true);
    try {
      const country = await detectCountry();
      if (!country) { toast("تعذر تحديد الدولة تلقائيًا، اختر الدولة يدويًا.", "info"); return; }
      setDial(country.dial);
      clearErrorWhenStepIsValid("phone", {
        phoneError: phoneHasInvalidCharacters
          ? "رقم الهاتف غير صحيح، يرجى التأكد من الرقم وإعادة المحاولة."
          : validatePhoneNumber(country.dial, normalizeNationalPhoneInput(country.dial, phone)),
      });
      toast(`تم تحديد الدولة: ${country.name}`, "success");
    } catch {
      toast("تعذر تحديد الدولة تلقائيًا، اختر الدولة يدويًا.", "info");
    } finally {
      setLocating(false);
    }
  };

  const submitRegistration = async () => {
    clearError();
    const validationError = validateStudentRegistration(registrationValues);
    if (validationError) {
      setStep(registrationStepForField(validationError.field));
      setError(validationError.message);
      focusRegistrationField(validationError.field);
      return;
    }
    const normalizedName = normalizedStudentRegistrationName(fullName);
    try {
      const result = await completeProfile.mutateAsync({
        fullName: normalizedName,
        phone: toE164(dial, normalizeNationalPhoneInput(dial, phone)),
        birthDate,
        inSchool: inSchool ?? undefined,
        schoolStage: inSchool ? stage ?? undefined : undefined,
        schoolGrade: inSchool ? grade : undefined,
        // A Google account signs in with Google: no Tabyan password is set for it.
        password: socialTicket ? undefined : password,
        confirmPassword: socialTicket ? undefined : confirmPassword,
        role: "student",
        rememberMe: true,
        email: email.trim() ? email.trim().toLowerCase() : undefined,
        googleTicket: googleTicket || undefined,
        appleTicket: appleTicket || undefined,
      });
      await signIn(result.token, result.role, normalizedName);
      router.replace("/student/home");
    } catch (caught) {
      const details = userFacingErrorDetails(caught, "تعذر إنشاء الحساب. حاول مرة أخرى.");
      if (details.message.includes("الرقم مسجل مسبقاً")) setStep("phone");
      setError(details.message);
      if (details.message.includes("الرقم مسجل مسبقاً")) focusRegistrationField("phone");
    }
  };

  const next = async () => {
    clearError();
    if (step === "choice") return;
    const decision = getStudentRegistrationStepDecision(step, registrationValues);
    if (decision.error) {
      setError(decision.error.message);
      focusRegistrationField(decision.error.field);
      return;
    }
    if (step === "name") {
      const normalizedName = normalizedStudentRegistrationName(fullName);
      setFullName(normalizedName);
      Keyboard.dismiss();
      setStep(decision.nextStep!);
      return;
    }
    if (step === "birthdate") {
      Keyboard.dismiss();
      setStep(decision.nextStep!);
      return;
    }
    if (step === "phone") {
      const nationalPhone = normalizeNationalPhoneInput(dial, phone);
      Keyboard.dismiss();
      try {
        const result = await checkPhone.mutateAsync({ phone: toE164(dial, nationalPhone) });
        if (result.registered) {
          router.replace({
            pathname: "/login",
            params: {
              identifier: toE164(dial, nationalPhone),
              role: "student",
              reason: "existing-account",
            },
          });
          return;
        }
        setPhone(nationalPhone);
        setStep("school");
      } catch (caught) {
        setError(userFacingErrorDetails(caught, "تعذّر التحقق من الرقم — حاول مرة أخرى").message);
      }
      return;
    }
    if (step === "school") {
      if (!decision.nextStep) { await submitRegistration(); return; }
      setStep(decision.nextStep);
      return;
    }
    if (step === "level") {
      setStep(decision.nextStep!);
      return;
    }
    if (step === "grade") {
      if (!decision.nextStep) { await submitRegistration(); return; }
      setStep(decision.nextStep);
      return;
    }
    if (step === "password") {
      setStep(decision.nextStep!);
      return;
    }
    await submitRegistration();
  };

  const inputStyle = (hasError = false) => [
    styles.input,
    {
      backgroundColor: colors.input,
      borderColor: hasError ? colors.danger : colors.border,
      color: colors.text,
    },
  ];

  const actions = (primaryLabel: string, onPrimary = next, primaryLoading = false) => (
    <View style={styles.actions}>
      <Button label="السابق" variant="secondary" onPress={goBack} style={styles.actionButton} />
      <Button label={primaryLabel} onPress={() => void onPrimary()} loading={primaryLoading} disabled={busy && !primaryLoading} style={styles.actionButton} />
    </View>
  );

  return (
    <View style={{ flex: 1 }}>
      <Header title={step === "choice" ? "ابدأ رحلتك" : "حساب جديد"} back />
      <Screen scroll scrollStyle={{ flex: 1 }} contentStyle={styles.screen}>
        <View style={styles.brand}>
          <Image source={isDark ? require("../../assets/images/logo-dark.png") : require("../../assets/images/logo-light.png")} resizeMode="contain" style={styles.logo} accessibilityLabel="تبيان" />
        </View>
        <Card style={styles.card}>
          {progress ? <RegistrationProgress {...progress} /> : null}

          {step === "choice" ? (
            <>
              <StepHeader
                title="ابدأ رحلتك مجاناً"
                subtitle="لديك حساب؟ سجّل الدخول، أو أنشئ حساباً يدوياً"
              />
              <Pressable
                testID="student-choice-login"
                accessibilityRole="button"
                accessibilityLabel="لدي حساب بالفعل — تسجيل الدخول"
                accessibilityState={{ disabled: busy }}
                disabled={busy}
                onPress={() => router.push("/login")}
                style={[styles.choiceButton, { backgroundColor: colors.primary, borderColor: colors.primary }]}
              >
                <Text style={[styles.choiceButtonText, { color: colors.primaryText }]}>لدي حساب بالفعل — تسجيل الدخول</Text>
              </Pressable>
              <Pressable
                testID="student-choice-register-phone"
                accessibilityRole="button"
                accessibilityLabel="التسجيل كطالب جديد"
                accessibilityState={{ disabled: busy }}
                disabled={busy}
                onPress={() => { clearError(); setStep("name"); }}
                style={[styles.choiceButton, styles.choiceSecondary, { backgroundColor: colors.input, borderColor: colors.border }]}
              >
                <Text style={[styles.choiceButtonText, { color: colors.text }]}>التسجيل كطالب جديد</Text>
              </Pressable>
              {Platform.OS === "ios" || googleClient.data?.clientId ? (
                <>
                  <OrDivider color={colors.muted} lineColor={colors.border} />
                  {Platform.OS === "ios" ? (
                    <AppleAuthButton testID="student-choice-apple" disabled={busy || appleBusy} onPress={() => void continueWithApple()} />
                  ) : null}
                  {googleClient.data?.clientId ? (
                    <GoogleButton testID="student-choice-google" busy={googleBusy} disabled={busy} onPress={() => void continueWithGoogle()} style={Platform.OS === "ios" ? styles.googleAfterApple : undefined} />
                  ) : null}
                </>
              ) : null}
              {visibleError ? <Text style={[styles.error, { color: colors.danger, marginTop: 10 }]}>{visibleError}</Text> : null}
            </>
          ) : null}

          {step === "name" ? (
            <>
              <StepHeader
                title="ما اسمك الكامل؟"
                subtitle={appleTicket
                  ? "أبل أكد الحساب. كمّل البيانات المطلوبة، والحساب مش هيتفتح غير بعد الحفظ."
                  : googleTicket
                    ? "جوجل أكد الحساب. كمّل البيانات المطلوبة، والحساب مش هيتفتح غير بعد الحفظ."
                    : "سيظهر اسمك لمعلمك وزملائك في الحلقة — اكتب ثلاثة أسماء، وكل اسم من حرفين فأكثر"}
              />
              <TextInput
                ref={(ref) => { registrationFieldRefs.current.fullName = ref; }}
                value={fullName}
                onChangeText={(value) => {
                  setFullName(value);
                  clearErrorWhenStepIsValid("name", { fullName: value });
                }}
                placeholder="مثال: محمد أحمد علي"
                placeholderTextColor={colors.muted}
                style={inputStyle()}
                textAlign="right"
                autoFocus
                returnKeyType="next"
                onSubmitEditing={() => void next()}
              />
              {visibleError ? <Text style={[styles.error, { color: colors.danger }]}>{visibleError}</Text> : null}
              <Button label="التالي" onPress={() => void next()} style={styles.fullButton} />
            </>
          ) : null}

          {step === "birthdate" ? (
            <>
              <StepHeader title="متى وُلدت؟" subtitle="اختر تاريخ ميلادك من العجلات، وسيظهر عمرك قبل المتابعة" />
              <BirthdatePicker
                ref={(node) => { registrationFieldRefs.current.birthDate = node; }}
                year={dobY}
                month={dobM}
                day={dobD}
                hasError={Boolean(visibleError)}
                onChange={({ year, month, day }) => {
                  setDobY(year);
                  setDobM(month);
                  setDobD(day);
                  clearErrorWhenStepIsValid("birthdate", {
                    birthDate: `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`,
                  });
                }}
              />
              {age !== null && age >= 4 && age <= 100 ? <Text style={[styles.ageHint, { color: colors.primary }]}>العمر: {age} سنة{age >= 40 ? " — مسار تصحيح التلاوة متاح لك 🌟" : ""}</Text> : null}
              {visibleError ? <Text style={[styles.error, { color: colors.danger }]}>{visibleError}</Text> : null}
              {actions("التالي")}
            </>
          ) : null}

          {step === "phone" ? (
            <>
              <StepHeader title="رقم جوالك" subtitle="اختر دولتك وسيظهر مفتاحها تلقائياً — سيُستخدم الرقم مع كلمة السر للدخول" />
              <CountryPicker dial={dial} onSelect={(value) => {
                setDial(value);
                clearErrorWhenStepIsValid("phone", {
                  phoneError: phoneHasInvalidCharacters
                    ? "رقم الهاتف غير صحيح، يرجى التأكد من الرقم وإعادة المحاولة."
                    : validatePhoneNumber(value, normalizeNationalPhoneInput(value, phone)),
                });
              }} />
              <View style={styles.phoneInputWrap}>
                <TextInput
                  ref={(ref) => { registrationFieldRefs.current.phone = ref; }}
                  accessibilityLabel="رقم الهاتف بدون رمز الدولة"
                  value={phone}
                  onChangeText={(value) => {
                    const normalized = normalizeDigits(value);
                    const invalidCharacters = /[^\d\s().+-]/.test(normalized);
                    const nationalPhone = normalizeNationalPhoneInput(dial, value);
                    setPhoneHasInvalidCharacters(invalidCharacters);
                    setPhone(nationalPhone);
                    clearErrorWhenStepIsValid("phone", {
                      phoneError: invalidCharacters
                        ? "رقم الهاتف غير صحيح، يرجى التأكد من الرقم وإعادة المحاولة."
                        : validatePhoneNumber(dial, nationalPhone),
                    });
                  }}
                  placeholder="5XXXXXXXX"
                  placeholderTextColor={colors.muted}
                  keyboardType="phone-pad"
                  returnKeyType="next"
                  onSubmitEditing={() => void next()}
                  style={[inputStyle(), { flex: 1, writingDirection: "ltr" }]}
                  textAlign="left"
                  maxLength={15}
                />
              </View>
              <Button
                testID="register-detect-country"
                label={locating ? "جارٍ تحديد موقعك…" : "استخدم موقعي لتحديد الدولة تلقائياً"}
                variant="quiet"
                icon="map-pin"
                loading={locating}
                onPress={() => void locateCountry()}
                style={styles.locateButton}
              />
              {visibleError ? <Text style={[styles.error, { color: colors.danger }]}>{visibleError}</Text> : null}
              {actions(checkPhone.isPending ? "جارٍ التحقق…" : "التالي", next, checkPhone.isPending)}
            </>
          ) : null}

          {step === "school" ? (
            <>
              <StepHeader title="هل أنت طالب في المدرسة؟" subtitle="اختر ما ينطبق على وضعك الحالي" />
              <ChoiceCard fieldRef={(node) => { registrationFieldRefs.current.inSchool = node; }} title="نعم" subtitle="أنا مقيّد في مدرسة" selected={inSchool === true} onPress={() => {
                setInSchool(true);
                clearErrorWhenStepIsValid("school", { inSchool: true });
              }} />
              <ChoiceCard fieldRef={(node) => { registrationFieldRefs.current.inSchool = node; }} title="لا" subtitle="خريج أو خارج المدرسة" selected={inSchool === false} onPress={() => {
                setInSchool(false);
                clearErrorWhenStepIsValid("school", { inSchool: false });
              }} />
              {visibleError ? <Text style={[styles.error, { color: colors.danger }]}>{visibleError}</Text> : null}
              <Button
                label={socialTicket && inSchool === false ? finishLabel : "التالي"}
                onPress={() => void next()}
                loading={socialTicket && inSchool === false ? completeProfile.isPending : false}
                style={styles.fullButton}
              />
            </>
          ) : null}

          {step === "level" ? (
            <>
              <StepHeader title="ما مرحلتك الدراسية؟" subtitle="اختر المرحلة التي أنت فيها الآن" />
              {STAGES.map((item) => <ChoiceCard key={item.key} fieldRef={(node) => { registrationFieldRefs.current.schoolStage = node; }} title={item.title} selected={stage === item.key} onPress={() => {
                setStage(item.key);
                setGrade("");
                clearErrorWhenStepIsValid("level", { schoolStage: item.key });
              }} />)}
              {visibleError ? <Text style={[styles.error, { color: colors.danger }]}>{visibleError}</Text> : null}
              {actions("التالي")}
            </>
          ) : null}

          {step === "grade" && stage ? (
            <>
              <StepHeader title="ما صفّك الدراسي؟" subtitle={`اختر صفك في المرحلة ${STAGES.find((item) => item.key === stage)?.title}`} />
              <View style={styles.gradeGrid}>
                {GRADES[stage].map((item) => (
                  <Pressable key={item} ref={(node) => { registrationFieldRefs.current.schoolGrade = node; }} onPress={() => {
                    setGrade(item);
                    clearErrorWhenStepIsValid("grade", { schoolGrade: item });
                  }} style={[styles.gradePill, { backgroundColor: grade === item ? `${colors.primary}18` : colors.input, borderColor: grade === item ? colors.primary : colors.border }]}>
                    <Text style={[styles.gradeText, { color: colors.text }]}>{item}</Text>
                  </Pressable>
                ))}
              </View>
              {visibleError ? <Text style={[styles.error, { color: colors.danger }]}>{visibleError}</Text> : null}
              {socialTicket ? actions(finishLabel, next, completeProfile.isPending) : actions("التالي")}
            </>
          ) : null}

          {step === "password" ? (
            <>
              <StepHeader title="أنشئ كلمة سر" subtitle="يمكن أن تكون كلمة المرور حرفاً أو رقماً واحداً فأكثر" />
              <View style={styles.passwordField}>
                <Text style={[styles.fieldLabel, { color: colors.text }]}>كلمة السر</Text>
                <View style={styles.passwordWrap}>
                  <TextInput
                    ref={(ref) => { registrationFieldRefs.current.password = ref; }}
                    accessibilityLabel="كلمة السر"
                    value={password}
                    onChangeText={(value) => {
                      setPassword(value);
                      clearErrorWhenStepIsValid("password", { password: value });
                    }}
                    placeholder="أدخل كلمة السر" placeholderTextColor={colors.muted} secureTextEntry={!showPassword}
                    style={[inputStyle(), styles.passwordInput]} textAlign="right" autoFocus
                    returnKeyType="next" onSubmitEditing={() => confirmPasswordRef.current?.focus()}
                  />
                  <Pressable accessibilityRole="button" accessibilityLabel={showPassword ? "إخفاء كلمة السر" : "إظهار كلمة السر"} onPress={() => setShowPassword((value) => !value)} style={styles.eyeButton}><Text style={{ color: colors.muted }}>{showPassword ? "إخفاء" : "إظهار"}</Text></Pressable>
                </View>
              </View>
              <View style={styles.passwordField}>
                <Text style={[styles.fieldLabel, { color: colors.text }]}>تأكيد كلمة السر</Text>
                <View style={styles.passwordWrap}>
                  <TextInput
                    ref={(ref) => {
                      confirmPasswordRef.current = ref;
                      registrationFieldRefs.current.confirmPassword = ref;
                    }}
                    accessibilityLabel="تأكيد كلمة السر"
                    value={confirmPassword}
                    onChangeText={(value) => {
                      setConfirmPassword(value);
                      clearErrorWhenStepIsValid("password", { confirmPassword: value });
                    }}
                    placeholder="أعد إدخال كلمة السر" placeholderTextColor={colors.muted} secureTextEntry={!showConfirmPassword}
                    style={[inputStyle(), styles.passwordInput]} textAlign="right"
                    returnKeyType="next" onSubmitEditing={() => void next()}
                  />
                  <Pressable accessibilityRole="button" accessibilityLabel={showConfirmPassword ? "إخفاء تأكيد كلمة السر" : "إظهار تأكيد كلمة السر"} onPress={() => setShowConfirmPassword((value) => !value)} style={styles.eyeButton}><Text style={{ color: colors.muted }}>{showConfirmPassword ? "إخفاء" : "إظهار"}</Text></Pressable>
                </View>
              </View>
              <View style={styles.rules}>
                <Text style={{ color: password.trim().length > 0 ? colors.success : colors.muted }}>• محرف واحد غير مسافة على الأقل</Text>
                {confirmPassword ? <Text style={{ color: password === confirmPassword ? colors.success : colors.danger }}>{password === confirmPassword ? "• الكلمتان متطابقتان" : "• الكلمتان غير متطابقتين"}</Text> : null}
              </View>
              {visibleError ? <Text style={[styles.error, { color: colors.danger }]}>{visibleError}</Text> : null}
              {actions(completeProfile.isPending ? "جارٍ التسجيل…" : "التالي")}
            </>
          ) : null}

          {step === "email" ? (
            <>
              <StepHeader
                title={appleTicket ? "بريد حساب أبل" : googleTicket ? "بريد حساب جوجل" : "البريد الإلكتروني (اختياري)"}
                subtitle={socialTicket ? "البريد ده جاي من الحساب ومتأكد، ومش محتاج تغيّره" : "لاستعادة حسابك واستلام التنبيهات — يمكنك الإكمال بدونه"}
              />
              <TextInput
                ref={(ref) => { registrationFieldRefs.current.email = ref; }}
                value={email}
                editable={!socialTicket}
                onChangeText={(value) => {
                  setEmail(value);
                  clearErrorWhenStepIsValid("email", { email: value });
                }}
                placeholder="name@example.com" placeholderTextColor={colors.muted}
                keyboardType="email-address" autoCapitalize="none" autoComplete="email"
                style={inputStyle()} textAlign="left"
                returnKeyType="done" onSubmitEditing={() => void submitRegistration()}
              />
              {visibleError ? <Text style={[styles.error, { color: colors.danger }]}>{visibleError}</Text> : null}
              {actions(completeProfile.isPending ? "جارٍ التسجيل…" : "إكمال التسجيل", submitRegistration, completeProfile.isPending)}
            </>
          ) : null}
        </Card>
      </Screen>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { paddingTop: 0 },
  brand: { alignItems: "center", marginTop: 4, marginBottom: 3 },
  logo: { width: 90, height: 48 },
  card: { marginTop: 16, padding: 20 },
  progressHeader: { flexDirection: "row-reverse", justifyContent: "space-between", marginBottom: 7 },
  progressText: { fontFamily: "IBMPlexSansArabic_500Medium", fontSize: 11 },
  progressTrack: { height: 8, borderRadius: 8, overflow: "hidden", marginBottom: 24 },
  progressSvg: { position: "absolute", top: 0, left: 0 },
  locateButton: { alignSelf: "center", minHeight: 40, marginTop: -2, marginBottom: 4 },
  stepHeader: { marginBottom: 18 },
  stepTitle: { fontFamily: "IBMPlexSansArabic_700Bold", fontSize: 21, textAlign: "right" },
  stepSubtitle: { fontFamily: "IBMPlexSansArabic_400Regular", fontSize: 12, lineHeight: 21, textAlign: "right", marginTop: 5 },
  input: { minHeight: 52, paddingVertical: 8, flexShrink: 0, borderRadius: 16, borderWidth: 1, paddingHorizontal: 15, fontFamily: "IBMPlexSansArabic_400Regular", fontSize: 14, marginBottom: 10 },
  choiceButton: { minHeight: 50, borderRadius: 999, borderWidth: 1, paddingHorizontal: 14, alignItems: "center", justifyContent: "center", marginTop: 8 },
  googleAfterApple: { marginTop: 10 },
  choiceSecondary: { marginTop: 0 },
  choiceButtonText: { fontFamily: "IBMPlexSansArabic_600SemiBold", fontSize: 13, textAlign: "center" },
  ageHint: { fontFamily: "IBMPlexSansArabic_600SemiBold", textAlign: "center", fontSize: 12, marginBottom: 5 },
  countryButton: { minHeight: 52, borderRadius: 16, borderWidth: 1, paddingHorizontal: 14, flexDirection: "row-reverse", alignItems: "center", justifyContent: "space-between", marginBottom: 10 },
  countryButtonText: { fontFamily: "IBMPlexSansArabic_500Medium", fontSize: 13 },
  countryDial: { fontFamily: "IBMPlexSansArabic_400Regular", fontSize: 13, writingDirection: "ltr" },
  phoneInputWrap: { flexDirection: "row", alignItems: "center", gap: 8 },
  choice: { minHeight: 64, borderRadius: 16, borderWidth: 1, paddingHorizontal: 14, flexDirection: "row-reverse", alignItems: "center", gap: 12, marginBottom: 10 },
  choiceCopy: { flex: 1, alignItems: "flex-end" },
  choiceTitle: { fontFamily: "IBMPlexSansArabic_700Bold", fontSize: 15, textAlign: "right" },
  choiceSubtitle: { fontFamily: "IBMPlexSansArabic_400Regular", fontSize: 11, marginTop: 2, textAlign: "right" },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, alignItems: "center", justifyContent: "center" },
  radioDot: { width: 10, height: 10, borderRadius: 5 },
  gradeGrid: { flexDirection: "row-reverse", flexWrap: "wrap", gap: 8 },
  gradePill: { minWidth: "47%", minHeight: 48, paddingHorizontal: 8, borderRadius: 14, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  gradeText: { fontFamily: "IBMPlexSansArabic_600SemiBold", fontSize: 12, textAlign: "center" },
  passwordField: { marginBottom: 2 },
  fieldLabel: { fontFamily: "IBMPlexSansArabic_600SemiBold", fontSize: 12, textAlign: "right", marginBottom: 6 },
  passwordWrap: { position: "relative" },
  passwordInput: { paddingLeft: 76 },
  eyeButton: { position: "absolute", left: 8, top: 6, minWidth: 60, height: 40, alignItems: "center", justifyContent: "center", zIndex: 2 },
  rules: { gap: 4, marginTop: 2, marginBottom: 5, alignItems: "flex-end" },
  error: { fontFamily: "IBMPlexSansArabic_500Medium", fontSize: 12, lineHeight: 20, textAlign: "right", marginBottom: 8 },
  actions: { flexDirection: "row-reverse", gap: 10, marginTop: 8 },
  actionButton: { flex: 1 },
  fullButton: { marginTop: 8, width: "100%" },
  modalBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "flex-end" },
  countryModal: { maxHeight: "82%", borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 16, paddingTop: 16, paddingBottom: 24 },
  modalHeader: { flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center", paddingBottom: 12 },
  modalTitle: { fontFamily: "IBMPlexSansArabic_700Bold", fontSize: 18 },
  closeText: { fontFamily: "IBMPlexSansArabic_600SemiBold", fontSize: 13 },
  countryRow: { minHeight: 48, flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center", borderBottomWidth: StyleSheet.hairlineWidth },
  countryName: { fontFamily: "IBMPlexSansArabic_400Regular", fontSize: 13 },
});
