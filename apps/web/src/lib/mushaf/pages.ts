/**
 * تحميل بيانات صفحات المصحف — JSON محلي لكل صفحة (public/mushaf/pages) مع:
 * - ذاكرة مؤقتة في الذاكرة (لا يتكرر الطلب داخل الجلسة)
 * - Cache API للعودة السريعة والصمود مع ضعف الشبكة
 * - جلب مسبق للصفحات المجاورة (تقليب بلا وميض أبيض)
 * لا يُحمَّل أكثر من صفحة وما حولها — ممنوع جلب الـ604 دفعة واحدة.
 */
import type { MushafPageData } from "./types";

export const TOTAL_PAGES = 604;
/** نسبة عرض/ارتفاع صفحة الطبعة المدنية */
export const PAGE_ASPECT = 622 / 917;

/** Phones fill the viewport edge to edge (mode "fill"); wider screens centre an aspect-true leaf. */
export const PAGE_SIDE_MARGIN = 4;
export const DESKTOP_MIN_W = 768;
export const DESKTOP_MAX_PAGE_W = 720;
export const SHORT_LANDSCAPE_MAX_W = 1024;
export const SHORT_LANDSCAPE_MAX_H = 500;
export const PAGE_VERTICAL_MARGIN = 0;
/** Narrow reading stages have no CSS padding; the paper itself is the stage. */
export const NARROW_STAGE_PADDING = 0;
/**
 * هامش الورقة العلوي/السفلي (بالبكسل) خارج شبكة أسطر QCF: سطر «الجزء · السورة»
 * في الأعلى ورقم الصفحة في الأسفل، كما في هوامش الطبعة المدنية. ارتفاع الورقة =
 * كتلة الأسطر (622/917) + هذان الهامشان.
 */
export const PAGE_FRAME_INSET = 28;
/** من إطار الصفحة إلى أول الأسطر وآخرها. */
export const FRAME_GAP = 7;
/** تحت الإطار حين يكون رقم الصفحة خارج الورقة، في الشريط أسفل الشاشة. */
export const FRAME_EDGE = 4;
/** أقصى تقريب بين الأسطر، وفقط حين يُظهر الإطار كله دون تمرير. */
const MAX_TIGHTEN = 0.96;

/** عرض السطر الكامل داخل الإطار. */
export function pageTextWidth(w: number): number {
  return w - 2 * Math.max(17, w * 0.04);
}
/** ارتفاع كتلة الأسطر بكثافة المطبوع: أعرض سطر فيه 94٪ من عرض الصفحة. */
function printedLinesH(w: number): number {
  return pageTextWidth(w) / 0.94 / PAGE_ASPECT;
}

export interface MushafPageFit {
  w: number;
  h: number;
  /** "fill": paper spans the whole phone viewport; "aspect": printed proportions, centred. */
  mode: "aspect" | "fill";
  /** The page number sits below the paper, which then needs no bottom margin for it. */
  numberBelow: boolean;
}

export function computeMushafPageFit(boxW: number, boxH: number): MushafPageFit {
  if (boxW <= 16 || boxH <= 16) {
    return { w: 0, h: 0, mode: "aspect", numberBelow: false };
  }
  // Phones (including wide, short landscape viewports) take the full width; the paper
  // stretches to the viewport height (the 15 lines spread out) and only grows taller
  // than it — scrolling vertically — when the width-fitted glyphs would not fit.
  const phoneViewport = boxW < DESKTOP_MIN_W
    || (boxW < SHORT_LANDSCAPE_MAX_W && boxH < SHORT_LANDSCAPE_MAX_H);
  if (phoneViewport) {
    const linesH = printedLinesH(boxW);
    if (boxH >= linesH + (PAGE_FRAME_INSET + FRAME_GAP) * 2) return { w: boxW, h: boxH, mode: "fill", numberBelow: false };
    const margins = PAGE_FRAME_INSET + FRAME_GAP * 2 + FRAME_EDGE;
    const fits = boxH >= linesH * MAX_TIGHTEN + margins;
    return { w: boxW, h: fits ? boxH : linesH + margins, mode: "fill", numberBelow: true };
  }
  const available = Math.max(0, boxW - PAGE_SIDE_MARGIN * 2);
  const availableHeight = Math.max(0, boxH - PAGE_VERTICAL_MARGIN * 2 - PAGE_FRAME_INSET * 2);
  if (availableHeight === 0) return { w: 0, h: 0, mode: "aspect", numberBelow: false };
  const w = Math.min(available, availableHeight * PAGE_ASPECT, DESKTOP_MAX_PAGE_W);
  return { w, h: w / PAGE_ASPECT + PAGE_FRAME_INSET * 2, mode: "aspect", numberBelow: false };
}

const CACHE_NAME = "tabyan-mushaf-qcf2";
const LEGACY_CACHES = ["tabyan-mushaf-pages-v1", "tabyan-mushaf-v2", "tabyan-mushaf-qcf1"]; // ذاكرة صور PNG القديمة — تُمحى مرة واحدة

/** Pages whose data was corrected after devices had stored them: a new address, so that the stored copy is not used. */
const CORRECTED_PAGES = [27, 589];

const mem = new Map<number, Promise<MushafPageData>>();

function pageUrl(page: number): string {
  return `${import.meta.env.BASE_URL}mushaf/pages/${page}.json${CORRECTED_PAGES.includes(page) ? "?r=2" : ""}`;
}

async function fetchPage(page: number): Promise<MushafPageData> {
  const url = pageUrl(page);
  let cache: Cache | null = null;
  try {
    cache = await caches.open(CACHE_NAME);
    const hit = await cache.match(url);
    if (hit) return (await hit.json()) as MushafPageData;
  } catch {
    /* Cache API قد يكون غير متاح — نكمل بالشبكة */
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`تعذر تحميل الصفحة ${page} (HTTP ${res.status})`);
  const clone = res.clone();
  const data = (await res.json()) as MushafPageData;
  cache?.put(url, clone).catch(() => {});
  return data;
}

/** يحمّل صفحة (مصداقية 1..604) — الوعد مخزّن، والفشل يُنسى كي تعمل إعادة المحاولة */
export function loadPage(page: number): Promise<MushafPageData> {
  if (page < 1 || page > TOTAL_PAGES) return Promise.reject(new Error(`صفحة خارج النطاق: ${page}`));
  let p = mem.get(page);
  if (!p) {
    p = fetchPage(page);
    p.catch(() => mem.delete(page));
    mem.set(page, p);
  }
  return p;
}

/** جلب مسبق هادئ للصفحات المجاورة — الأخطاء تُبتلع عمداً (مجرد تحسين) */
export function prefetchAround(page: number): void {
  for (const n of [page + 1, page - 1, page + 2]) {
    if (n >= 1 && n <= TOTAL_PAGES) loadPage(n).catch(() => {});
  }
}

/** عدد الصفحات المحفوظة في ذاكرة الجهاز (لمؤشر الفهرس) */
export async function cachedPageCount(): Promise<number> {
  try {
    const c = await caches.open(CACHE_NAME);
    const keys = await c.keys();
    return keys.filter((k) => k.url.includes("/mushaf/pages/")).length;
  } catch {
    return 0;
  }
}

/** تفريغ ذاكرة صفحات المصحف من الجهاز */
export async function clearMushafCache(): Promise<void> {
  try {
    await caches.delete(CACHE_NAME);
  } catch {
    /* تجاهُل */
  }
}

/** إزالة ذاكرة صور PNG القديمة (النظام السابق) — تُستدعى مرة واحدة عند فتح صفحة المصحف */
export function purgeLegacyMushafCaches(): void {
  for (const name of LEGACY_CACHES) caches.delete(name).catch(() => {});
  caches.open(CACHE_NAME)
    .then((c) => Promise.all(CORRECTED_PAGES.map((page) => c.delete(`${import.meta.env.BASE_URL}mushaf/pages/${page}.json`))))
    .catch(() => {});
}
