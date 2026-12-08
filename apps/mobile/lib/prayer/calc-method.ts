// Calculation method by country (Aladhan method ids, same map as the web).
// Shared by the prayer-times page and the local adhkar reminders.
export const METHOD_LABELS: Record<number, string> = {
  1: "جامعة العلوم الإسلامية — كراتشي", 2: "الجمعية الإسلامية لأمريكا الشمالية", 3: "رابطة العالم الإسلامي", 4: "أم القرى — مكة المكرمة",
  5: "الهيئة المصرية العامة للمساحة", 7: "معهد الجيوفيزياء — جامعة طهران", 8: "منطقة الخليج", 9: "الكويت", 10: "قطر", 11: "سنغافورة",
  12: "الاتحاد الإسلامي بفرنسا", 13: "رئاسة الشؤون الدينية التركية", 14: "الإدارة الروحية لمسلمي روسيا", 16: "الإمارات — دبي", 17: "ماليزيا (JAKIM)",
  18: "تونس", 19: "الجزائر", 20: "إندونيسيا (Kemenag)", 21: "المغرب", 22: "البرتغال", 23: "الأردن",
};
export const COUNTRY_METHODS: Record<string, number> = {
  SA: 4, KW: 9, QA: 10, AE: 16, BH: 8, OM: 8, YE: 8,
  EG: 5, JO: 23, MA: 21, TN: 18, DZ: 19,
  TR: 13, IR: 7, PK: 1, IN: 1, BD: 1, AF: 1, SG: 11, BN: 11, MY: 17, ID: 20,
  US: 2, CA: 2, FR: 12, PT: 22, RU: 14, GB: 3,
};
export const FALLBACK_METHOD = 3;
export function getCalcMethod(countryCode?: string | null) {
  const method = COUNTRY_METHODS[(countryCode ?? "").trim().toUpperCase()] ?? FALLBACK_METHOD;
  return { method, label: METHOD_LABELS[method] ?? METHOD_LABELS[FALLBACK_METHOD] };
}
