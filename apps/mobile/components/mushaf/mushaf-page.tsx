import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { Image, Platform, StyleSheet, Text, View, type NativeSyntheticEvent, type TextLayoutEventData } from "react-native";
import { SURAHS } from "@workspace/tabyan-domain/quran-surahs";
import { vocalizedSurahTitle } from "@workspace/tabyan-domain/quran-surah-names";
import { buildPageLines, type LineWord, type MushafLineModel, type MushafPageData } from "@workspace/tabyan-domain/mushaf-page-data";
import { BASMALA_FONT_PAGE, BASMALA_GLYPHS, computePageLayout, LINE_COUNT, maxFontSizeFor, QCF_WORD_GAP, type PageVariant } from "@workspace/tabyan-domain/mushaf-page-layout";
import { ensurePageFont, pageFontFamily } from "../../lib/mushaf/mushaf-assets";
import { JUZ_LIST } from "../../lib/mushaf/juz";
import { SURAH_NAME_FONT_FAMILY, SURAH_TITLE_STRETCH, surahBannerLayout, surahNameGlyph } from "@workspace/tabyan-domain/surah-banner";
import { useFonts } from "expo-font";
import { SurahBannerArt } from "./surah-banner-art";
import { inkOver, nextReveals, REVEAL_LEVELS, REVEAL_STEP_MS, sameInks } from "./word-reveal";
import type { NativeWordFeedback } from "../../lib/recitation/native-recitation";

/**
 * The illumination of the printed Madinah Mushaf's opening pages (KFGQPC, 1441 AH edition), recoloured to
 * the app's maroon and gold and built to a phone's height: its outer border round the page, the surah-name
 * panel and the tail panel, and between them a text panel framed by the medallion's own rule, maroon band
 * and rope. The page's lines are drawn in the panel in the page font. `left` (each side), `top` and
 * `bottom` give the text area as shares of the page.
 */
const ILLUMINATED_PAGES: Record<number, { source: number; left: number; top: number; bottom: number }> = {
  1: { source: require("../../assets/mushaf/opening-1.webp"), left: 0.1031, top: 0.1315, bottom: 0.1311 },
  2: { source: require("../../assets/mushaf/opening-2.webp"), left: 0.1031, top: 0.1311, bottom: 0.1304 },
};

/** Width/height of a printed Madinah Mushaf page. */
export const PAGE_ASPECT = 622 / 917;
/** Glyph size used to measure the widest line before fitting it to the page. */
const MEASURE_SIZE = 100;
/** Space each side of a word line, inside its row (styles.wordLine). */
const LINE_PADDING = 8;
/** How far a page's type may shrink for its lines to hold on one line each. */
const MIN_FIT_SCALE = 0.9;
const BASMALAH_TEXT = "بِسْمِ ٱللَّهِ ٱلرَّحْمَـٰنِ ٱلرَّحِيمِ";
/** The web surah ornament (932×154): an empty cartouche between two medallions. */
const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const toArabicDigits = (value: number) => String(value).replace(/\d/g, (digit) => ARABIC_DIGITS[Number(digit)]);

/** Printed black ink on the brand cream paper in both app themes, as on the web. */
export const MUSHAF_COLORS = {
  paper: "#F5EFE0",
  frame: "#E6D5B8",
  ink: "#000000",
  /** Surah ornament captions and the page margins (brand burgundy). */
  ornament: "#800020",
  outOfRange: "rgba(0, 0, 0, 0.25)",
  current: "#800020",
  correct: "#2F4A3A",
  /** Muted brown for status text around the page. */
  muted: "#6B5B4B",
  /** A word heard differently, not yet confirmed: amber, so the reader notices at once. */
  pending: "#C2620A",
  mistake: "#B3261E",
  /** A hidden word the reader is stopped on: a red block over it, the word itself not shown. */
  hiddenMistake: "#E2A39C",
  skipped: "rgba(179, 38, 30, 0.5)",
  corrected: "#2F6B4A",
  peeked: "#8A6A1C",
  /** Reading mode: the ayah being played or picked. */
  highlight: "#800020",
  highlightBackground: "rgba(212, 175, 55, 0.22)",
  /** Hidden recitation: the ayah markers that stay on the page, and the rule under each line. */
  marker: "#B8860B",
  rule: "rgba(212, 175, 55, 0.35)",
} as const;

export interface MushafRecitationState {
  /** Verse keys of the session range; words outside it are faded. */
  rangeKeys: ReadonlySet<string>;
  currentWord: { verseKey: string; position: number } | null;
  /** Feedback per `verseKey:position` from the shared mistake engine. */
  wordFeedback: ReadonlyMap<string, NativeWordFeedback>;
  hideMode: MushafHideMode;
  /** `verseKey:position` of the range words the reciter has reached. */
  revealedKeys: ReadonlySet<string>;
  /** Words outside the range keep the page's own ink instead of fading: the whole page reads as printed. */
  plainOutside?: boolean;
  /** Keep the other surahs on the page (reading from anywhere may go on into the next surah). */
  showOtherSurahs?: boolean;
}

/** Same modes as the web reader; the server stores the chosen one with the session. */
export type MushafHideMode = "progressive_reveal" | "first_word" | "full_hide" | "visible_review";

// Paper-coloured ink: Android drops a fully transparent colour on nested text.
const HIDDEN = { color: MUSHAF_COLORS.paper } as const;
// Glyph and background one colour: a solid block the size of the word.
const HIDDEN_MISTAKE = { color: MUSHAF_COLORS.hiddenMistake, backgroundColor: MUSHAF_COLORS.hiddenMistake } as const;

// One object per ink: a line is drawn again only when one of its words changes ink.
const MARKER_INK = { color: MUSHAF_COLORS.marker } as const;
const OUT_OF_RANGE_INK = { color: MUSHAF_COLORS.outOfRange } as const;
const CURRENT_INK = { color: MUSHAF_COLORS.current } as const;
const CORRECT_INK = { color: MUSHAF_COLORS.correct } as const;
const PENDING_INK = { color: MUSHAF_COLORS.pending } as const;

/**
 * During recitation each word keeps the page's heavier ink in its own colour, so coloured
 * feedback reads as clearly as the printed text (a black halo would darken it, and on a
 * hidden word would give it away).
 */
function recitedInk(style: ReturnType<typeof wordStyle>, level?: number) {
  const full = (style && "color" in style ? style.color : undefined) ?? MUSHAF_COLORS.ink;
  const color = level === undefined ? full : inkOver(full, MUSHAF_COLORS.paper, level);
  return [style, { color, textShadowColor: color, textShadowRadius: 0.4, textShadowOffset: { width: 0, height: 0 } }];
}

const lastRangeVerse = new WeakMap<ReadonlySet<string>, number>();
const verseOrder = (verseKey: string) => {
  const [surah, ayah] = verseKey.split(":").map(Number);
  return surah * 1000 + ayah;
};
/** Whether the verse comes after every verse of the range. */
function isAfterRange(verseKey: string, rangeKeys: ReadonlySet<string>) {
  if (rangeKeys.size === 0) return false;
  let last = lastRangeVerse.get(rangeKeys);
  if (last === undefined) {
    last = Math.max(...[...rangeKeys].map(verseOrder));
    lastRangeVerse.set(rangeKeys, last);
  }
  return verseOrder(verseKey) > last;
}

function wordStyle(word: LineWord, recitation: MushafRecitationState | undefined, highlightVerseKey: string | null | undefined) {
  if (!recitation) return word.verseKey === highlightVerseKey ? styles.highlighted : null;
  if (!recitation.rangeKeys.has(word.verseKey)) {
    // Reading from anywhere loads the text page by page and may go on into the next surah: the
    // words after what is loaded are the reader's next words, hidden like the rest (Al-Hashr
    // under the end of Al-Mujadila on page 545 showed in full until its text was loaded).
    if (recitation.plainOutside && recitation.showOtherSurahs && recitation.hideMode !== "visible_review" && isAfterRange(word.verseKey, recitation.rangeKeys)) {
      return word.type === 0 ? HIDDEN : word.type === 1 ? MARKER_INK : null;
    }
    return recitation.plainOutside ? null : OUT_OF_RANGE_INK;
  }
  // Ayah markers and pause marks stay visible as the reciter's reference; on a hidden page
  // the markers are gold, so the blank lines still read as a page of ayahs.
  if (word.type !== 0) return word.type === 1 && recitation.hideMode !== "visible_review" ? MARKER_INK : null;
  const key = `${word.verseKey}:${word.position}`;
  const feedback = recitation.wordFeedback.get(key);
  // Hidden words keep their glyphs (drawn in the paper colour), so the page never reflows as they appear.
  // A word the engine judged is shown once read (corrected, hinted); a mistake not yet read right stays a block.
  // full_hide keeps the whole range blank, as on the web, except a word the reader asked to see by a hint.
  const hidden = recitation.hideMode === "full_hide" || (!recitation.revealedKeys.has(key)
    && (recitation.hideMode === "progressive_reveal" || (recitation.hideMode === "first_word" && word.position !== 1)));
  // The word the reader is stopped on is marked where it is, without giving it away.
  if (hidden && feedback === "mistake") return HIDDEN_MISTAKE;
  if (recitation.hideMode === "full_hide") return feedback === "peeked" ? styles.peeked : HIDDEN;
  if (!feedback && hidden) return HIDDEN;
  const current = recitation.currentWord?.verseKey === word.verseKey
    && recitation.currentWord.position === word.position;
  // Mistakes stay visible on the current word; only a plain or correct word turns maroon.
  if (current && (!feedback || feedback === "correct")) return CURRENT_INK;
  switch (feedback) {
    case "correct":
      return CORRECT_INK;
    case "pending":
      return PENDING_INK;
    case "mistake":
      return styles.mistake;
    case "skipped":
      return styles.skipped;
    case "corrected":
      return styles.corrected;
    case "peeked":
      return styles.peeked;
    default:
      return null;
  }
}

type WordInk = ReturnType<typeof wordStyle>;

/** How far each just-revealed word of a line has come to its own colour. */
function useReveals(inks: readonly WordInk[]) {
  const [seen, setSeen] = useState(inks);
  const [running, setRunning] = useState<ReadonlyMap<number, number>>(() => new Map());
  // Set while rendering, so a revealed word is never painted once in full and then dimmed.
  if (seen !== inks) {
    setSeen(inks);
    const next = nextReveals(running, seen, inks, HIDDEN, HIDDEN_MISTAKE);
    if (next.size || running.size) setRunning(next);
  }
  useEffect(() => {
    if (!running.size) return;
    const timer = setTimeout(() => {
      setRunning(new Map([...running].map(([index, step]) => [index, step + 1] as const).filter(([, step]) => step < REVEAL_LEVELS.length)));
    }, REVEAL_STEP_MS);
    return () => clearTimeout(timer);
  }, [running]);
  return running;
}

/** One line's words. A page has about 130; a word that changes redraws only its own line. */
const WordLine = memo(function WordLine({ words, inks, family, fontSize, lineHeight, recited, onPressVerse, onLaidOut }: {
  words: readonly LineWord[];
  inks: readonly WordInk[];
  family: string;
  fontSize: number;
  lineHeight?: number;
  recited: boolean;
  onPressVerse?: (verseKey: string) => void;
  onLaidOut: (event: NativeSyntheticEvent<TextLayoutEventData>) => void;
}) {
  const reveals = useReveals(inks);
  return (
    <Text allowFontScaling={false} onTextLayout={onLaidOut} style={[styles.wordLine, { fontFamily: family, fontSize }, lineHeight === undefined ? null : { lineHeight }, recited ? null : styles.boldInk]}>
      {words.map((word, index) => {
        const step = reveals.get(index);
        return [
          // A narrower gap than the font's space, as on the printed page (QCF_WORD_GAP).
          index > 0 ? <Text key={`g${index}`} style={{ fontSize: fontSize * QCF_WORD_GAP }}> </Text> : null,
          <Text
            key={`${word.verseKey}:${word.position}`}
            style={recited ? recitedInk(inks[index], step === undefined ? undefined : REVEAL_LEVELS[step]) : inks[index]}
            onPress={onPressVerse ? () => onPressVerse(word.verseKey) : undefined}
          >
            {word.code}
          </Text>,
        ];
      })}
    </Text>
  );
}, (before, after) => before.words === after.words
  && before.family === after.family
  && before.fontSize === after.fontSize
  && before.lineHeight === after.lineHeight
  && before.recited === after.recited
  && before.onPressVerse === after.onPressVerse
  && before.onLaidOut === after.onLaidOut
  && sameInks(before.inks, after.inks));

/**
 * One Mushaf page drawn with its own QCF v2 font on the printed 15-line grid,
 * like the web reader. During recitation each word is coloured by the shared
 * mistake engine; colour and underline only, so the page geometry never moves.
 * The caller loads the page font (ensurePageFont) before rendering.
 * With `height` the paper fills that box edge to edge like a printed page: the juz and
 * the surah of the last ayah in the top margin, the page number in the bottom one, and
 * the 15 line boxes spread over the height between them.
 */
function MushafPage({
  data,
  width,
  height: fillHeight,
  recitation,
  highlightVerseKey,
  onPressVerse,
  fillWidth = false,
  onReady,
  plain = false,
}: {
  data: MushafPageData;
  width: number;
  /** Full-bleed paper height; omitted, the paper keeps the printed aspect as a framed card. */
  height?: number;
  recitation?: MushafRecitationState;
  /** Reading mode: the ayah to highlight (playing audio or picked). */
  highlightVerseKey?: string | null;
  /** Reading mode: a word was tapped. */
  onPressVerse?: (verseKey: string) => void;
  /** The widest line fills the width on every page, the short opening lines too (recitation, where reading size matters most). */
  fillWidth?: boolean;
  /** Called once the page is measured and its lines are drawn. */
  onReady?: (page: number) => void;
  /** Lines only: no margins and no surah title (the illumination around them carries both). */
  plain?: boolean;
}) {
  const paperH = fillHeight ?? width / PAGE_ASPECT;
  // Printed margins carry the labels; the line grid takes the height between them.
  const marginH = fillHeight && !plain ? Math.min(40, Math.max(26, paperH * 0.04)) : 0;
  const height = paperH - marginH * 2;
  const family = pageFontFamily(data.p);
  const lines = useMemo(() => buildPageLines(data).filter((line) => !plain || line.kind !== "surah-header"), [data, plain]);
  // The basmala is drawn with page 1's font; until it loads, Amiri stands in.
  const hasBasmala = lines.some((line) => line.kind === "basmalah");
  const [basmalaReady, setBasmalaReady] = useState(false);
  useEffect(() => {
    if (!hasBasmala) return;
    let live = true;
    ensurePageFont(BASMALA_FONT_PAGE).then(() => { if (live) setBasmalaReady(true); }, () => {});
    return () => { live = false; };
  }, [hasBasmala]);
  const wordLines = lines.filter((line) => line.kind === "words");
  const rowCount = Math.max(1, ...lines.map((line) => line.line));
  const variant: PageVariant = data.p === 1 || data.p === 2 ? "opening" : "standard";
  const layout = useMemo(() => computePageLayout(lines, rowCount, height, variant), [lines, rowCount, height, variant]);
  const titleRowH = height / LINE_COUNT;
  const lastVerse = data.v[data.v.length - 1];
  const marginFont = Math.min(16, marginH * 0.48);
  const titleSurah = lastVerse?.c;
  // Widths are per page; a new page starts unmeasured.
  const [measuredPage, setMeasuredPage] = useState({ page: data.p, widths: new Map<number, number>() });
  const lineWidths = measuredPage.page === data.p ? measuredPage.widths : new Map<number, number>();

  const measured = wordLines.length > 0 && wordLines.every((line) => lineWidths.has(line.line));
  // A glyph line is not quite as wide at the page size as its measure scaled: on a narrow phone the
  // widest line could run past the row and wrap, its end (an ayah marker) drawn under the line and
  // cut off. A line that wraps shrinks the page's type a step, until every line holds on one.
  const [fit, setFit] = useState({ page: data.p, width, scale: 1 });
  const fitScale = fit.page === data.p && fit.width === width ? fit.scale : 1;
  // The widest line fills the page width, as in the printed Mushaf (web: canvas measureText).
  const widest = Math.max(0, ...lineWidths.values());
  const fontSize = measured && widest > 0
    ? Math.min((Math.min(width * (plain ? 0.9 : 0.94), width - 2 * LINE_PADDING - 2) * MEASURE_SIZE * fitScale) / widest, fillWidth ? Infinity : maxFontSizeFor(layout.variant, height))
    : 0;
  const onLineLaidOut = useCallback((event: NativeSyntheticEvent<TextLayoutEventData>) => {
    if (event.nativeEvent.lines.length <= 1) return;
    setFit((previous) => {
      const scale = previous.page === data.p && previous.width === width ? previous.scale : 1;
      return scale <= MIN_FIT_SCALE ? previous : { page: data.p, width, scale: Math.max(MIN_FIT_SCALE, scale * 0.98) };
    });
  }, [data.p, width]);

  // fillWidth sets an opening page's short lines larger than its printed grid allows, so its rows
  // are spaced for that size, and the paper ends below them instead of keeping the printed height.
  const spread = fillWidth && layout.variant === "opening" && fontSize > 0
    ? Math.max(1, (fontSize * 1.6) / layout.wordRowH)
    : 1;
  const wordRowH = layout.wordRowH * spread;
  // A line's top within the block of lines, before the block is placed on the paper.
  const blockOffset = (line: number) => ((layout.tops.get(line) ?? 0) - layout.blockTop) * spread;
  const firstLine = lines[0];
  const lastLine = lines[lines.length - 1];
  const firstOffset = firstLine ? blockOffset(firstLine.line) : 0;
  const linesH = lastLine ? blockOffset(lastLine.line) + (lastLine.kind === "surah-header" ? titleRowH : wordRowH) - firstOffset : 0;
  // A full-height page centres the short opening pages (Al-Fatiha, the start of Al-Baqara)
  // between its margins, in the reader and in recitation.
  const centred = !!fillHeight && layout.variant === "opening";
  const placedTop = centred ? Math.max(0, (height - linesH) / 2) : layout.blockTop;
  const rowTop = (line: number) => placedTop + blockOffset(line) - (centred ? firstOffset : 0);
  // A faint rule under every word line while words are hidden: the reciter sees the page grid.
  const ruled = !!recitation && recitation.hideMode !== "visible_review";
  // A full-bleed paper keeps its height, so the page number stays in the bottom margin.
  const shownPaperH = spread > 1 && !fillHeight ? layout.blockTop * 2 + (layout.blockBottom - layout.blockTop) * spread : paperH;

  // While reciting, only the surah(s) of the range are drawn: the end of a surah does not show
  // the next one's title, basmala and opening lines (nor a beginning, the previous one's end).
  const rangeKeys = recitation?.showOtherSurahs ? undefined : recitation?.rangeKeys;
  const rangeSurahs = useMemo(() => {
    if (!rangeKeys || rangeKeys.size === 0) return null;
    return new Set([...rangeKeys].map((key) => Number(key.split(":")[0])));
  }, [rangeKeys]);
  const lineSurah = (line: MushafLineModel): number | undefined => {
    if (line.kind === "surah-header") return line.surahNumber;
    if (line.kind === "words") return line.words?.[0]?.chapter;
    // A basmala belongs to the title above it or, opening a page, to the verses below it.
    const header = lines.find((other) => other.kind === "surah-header" && other.line === line.line - 1);
    return header?.surahNumber ?? lines.find((other) => other.kind === "words" && other.line > line.line)?.words?.[0]?.chapter;
  };
  // The margin names the surah being recited, not the page's last one.
  const marginSurah = rangeSurahs
    ? [...data.v].reverse().find((verse) => rangeSurahs.has(verse.c))?.c ?? titleSurah
    : titleSurah;
  const outsideRange = (line: MushafLineModel) => {
    if (!rangeSurahs) return false;
    const surah = lineSurah(line);
    return surah !== undefined && !rangeSurahs.has(surah);
  };

  // Android ends a line's box at the font's ascent and clips what rises above it: the harakat
  // over a shadda, the pause marks, the madd. A line box as tall as its row leaves them room.
  const lineBox = Platform.OS === "android" ? { lineHeight: Math.max(wordRowH, fontSize * 1.6) } : null;

  const drawn = fontSize > 0;
  useEffect(() => {
    if (drawn) onReady?.(data.p);
  }, [drawn, data.p, onReady]);

  function onMeasure(line: number, event: NativeSyntheticEvent<TextLayoutEventData>) {
    const lineWidth = Math.max(0, ...event.nativeEvent.lines.map((textLine) => textLine.width));
    setMeasuredPage((previous) => {
      const widths = previous.page === data.p ? previous.widths : new Map<number, number>();
      if (previous.page === data.p && widths.get(line) === lineWidth) return previous;
      return { page: data.p, widths: new Map(widths).set(line, lineWidth) };
    });
  }

  return (
    <View style={[styles.paper, fillHeight ? null : styles.paperCard, plain ? styles.plainPaper : null, { width, height: shownPaperH }]}>
      {marginH > 0 && fontSize > 0 ? (
        <>
          <View style={[styles.marginRow, { top: 0, height: marginH }]} pointerEvents="none">
            <Text allowFontScaling={false} style={[styles.marginText, { fontSize: marginFont }]} numberOfLines={1}>{JUZ_LIST[data.j - 1]?.name ?? ""}</Text>
            <Text allowFontScaling={false} style={[styles.marginText, { fontSize: marginFont }]} numberOfLines={1}>
              {marginSurah ? vocalizedSurahTitle(marginSurah, SURAHS[marginSurah - 1]?.name ?? "") : ""}
            </Text>
          </View>
          <View style={[styles.marginRow, styles.marginFooter, { bottom: 0, height: marginH }]} pointerEvents="none">
            <Text allowFontScaling={false} style={[styles.marginText, { fontSize: marginFont }]}>{toArabicDigits(data.p)}</Text>
          </View>
        </>
      ) : null}
      {!measured ? (
        <View style={styles.measureBox} pointerEvents="none">
          {wordLines.map((line) => (
            <Text
              key={line.line}
              allowFontScaling={false}
              style={[styles.measureText, { fontFamily: family, fontSize: MEASURE_SIZE }]}
              onTextLayout={(event) => onMeasure(line.line, event)}
            >
              {line.words!.map((word, index) => (
                <Text key={index}>{index > 0 ? <Text style={{ fontSize: MEASURE_SIZE * QCF_WORD_GAP }}> </Text> : null}{word.code}</Text>
              ))}
            </Text>
          ))}
        </View>
      ) : null}
      {fontSize > 0 ? lines.map((line) => {
        if (outsideRange(line)) return null;
        const top = marginH + rowTop(line.line);
        if (line.kind === "surah-header") {
          return (
            <View key={`h-${line.line}`} style={[styles.row, { top, height: titleRowH }]}>
              <SurahBanner name={line.surahName ?? ""} number={line.surahNumber} width={width * 0.94} rowH={titleRowH} />
            </View>
          );
        }
        if (line.kind === "basmalah") {
          return (
            <View key={`b-${line.line}`} style={[styles.row, { top, height: wordRowH }]}>
              {basmalaReady ? (
                // The printed basmala: 1:1 in the page-1 QCF font, at the size of the page's lines.
                <Text allowFontScaling={false} style={[styles.wordLine, styles.basmalaLine, { fontFamily: pageFontFamily(BASMALA_FONT_PAGE), fontSize }, lineBox, styles.boldInk]}>
                  {BASMALA_GLYPHS.map((glyph, index) => [
                    index > 0 ? <Text key={`g${index}`} style={{ fontSize: fontSize * QCF_WORD_GAP }}> </Text> : null,
                    <Text key={glyph}>{glyph}</Text>,
                  ])}
                </Text>
              ) : (
                <Text allowFontScaling={false} style={[styles.basmalah, { fontSize: Math.min(fontSize * 1.1, titleRowH * 0.62) }]} numberOfLines={1}>
                  {BASMALAH_TEXT}
                </Text>
              )}
            </View>
          );
        }
        return (
          <View key={`l-${line.line}`} style={[styles.row, { top, height: wordRowH }]}>
            <WordLine
              words={line.words!}
              inks={line.words!.map((word) => wordStyle(word, recitation, highlightVerseKey))}
              family={family}
              fontSize={fontSize}
              lineHeight={lineBox?.lineHeight}
              recited={!!recitation}
              onPressVerse={onPressVerse}
              onLaidOut={onLineLaidOut}
            />
            {/* Drawn over the words: hidden glyphs are paper-coloured and would cut gaps in a rule beneath them. */}
            {ruled ? <View pointerEvents="none" style={[styles.rule, { bottom: wordRowH * 0.14 }]} /> : null}
          </View>
        );
      }) : null}
    </View>
  );
}

/** The two opening pages of the reader, inside their illumination; the lines are drawn in the medallion. */
function FramedMushafPage(props: Parameters<typeof MushafPage>[0]) {
  const art = !props.recitation && props.height !== undefined && !props.fillWidth ? ILLUMINATED_PAGES[props.data.p] : undefined;
  if (!art) return <MushafPage {...props} />;
  const W = props.width;
  const H = props.height!;
  const pad = W * 0.01;
  const box = { left: art.left * W + pad, width: W * (1 - 2 * art.left) - pad * 2, top: art.top * H + pad, height: H * (1 - art.top - art.bottom) - pad * 2 };
  return (
    <View style={[styles.paper, { width: W, height: H }]}>
      <Image source={art.source} accessibilityIgnoresInvertColors style={{ position: "absolute", left: 0, top: 0, width: W, height: H }} resizeMode="stretch" />
      <View style={{ position: "absolute", left: box.left, top: box.top }}>
        <MushafPage {...props} plain width={box.width} height={box.height} />
      </View>
    </View>
  );
}

export default memo(FramedMushafPage);

/**
 * The web SurahHeaderFrame: the ornament stretched over the title row, the surah name
 * in the cartouche; the two medallions stay plain ornaments.
 */
function SurahBanner({ name, number, width, rowH }: { name: string; number?: number; width: number; rowH: number }) {
  const bandH = Math.min(rowH * 0.96, width * 0.165);
  const layout = surahBannerLayout(width / bandH);
  // The printed mushaf's header calligraphy: one glyph per surah. Amiri stands in until it loads.
  const [fontReady] = useFonts({ [SURAH_NAME_FONT_FAMILY]: require("../../assets/fonts/sura-names.ttf") });
  const calligraphy = fontReady && number !== undefined;
  // The glyphs draw about 0.75 em tall and up to 2.5 em wide (surah 83), then are stretched; fit both ways inside the cartouche.
  const box = { left: width * layout.title.left, width: width * layout.title.width, top: bandH * layout.title.top, height: bandH * layout.title.height };
  const glyphSize = Math.min((box.height * 0.92) / 0.75, (box.width * 0.96) / (2.5 * SURAH_TITLE_STRETCH));
  return (
    <View style={[styles.surahBand, { width, height: bandH }]}>
      <SurahBannerArt width={width} height={bandH} />
      <View style={[styles.titleBox, box]}>
        {calligraphy ? (
          <Text allowFontScaling={false} accessibilityLabel={`سورة ${name}`} style={[styles.surahGlyph, { fontSize: glyphSize, lineHeight: box.height, ...(SURAH_TITLE_STRETCH !== 1 ? { transform: [{ scaleX: SURAH_TITLE_STRETCH }] } : {}) }]} numberOfLines={1} ellipsizeMode="clip">
            {surahNameGlyph(number)}
          </Text>
        ) : (
          // The line box spans the band so Amiri diacritics are not clipped above the letters.
          <Text allowFontScaling={false} style={[styles.surahTitle, { fontSize: bandH * 0.42, lineHeight: bandH }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
            {number !== undefined ? vocalizedSurahTitle(number, name) : `سُورَةُ ${name}`}
          </Text>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  paper: { alignSelf: "center", backgroundColor: MUSHAF_COLORS.paper, overflow: "hidden" },
  plainPaper: { backgroundColor: "transparent" },
  paperCard: { borderColor: MUSHAF_COLORS.frame, borderWidth: 1, borderRadius: 6 },
  marginRow: { position: "absolute", left: 0, right: 0, flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center", paddingHorizontal: "4%" },
  marginFooter: { justifyContent: "center" },
  marginText: { fontFamily: "Amiri_400Regular", color: MUSHAF_COLORS.ink, includeFontPadding: false },
  // Lines are laid out unconstrained so onTextLayout reports their natural width.
  measureBox: { position: "absolute", top: 0, left: 0, width: 100_000, opacity: 0 },
  measureText: { alignSelf: "flex-start", includeFontPadding: false },
  row: { position: "absolute", left: 0, right: 0, alignItems: "center", justifyContent: "center" },
  rule: { position: "absolute", left: "4%", right: "4%", height: StyleSheet.hairlineWidth, backgroundColor: MUSHAF_COLORS.rule },
  // Spanning the row keeps the overhang of a line's first and last glyphs inside the text box (Android clips it).
  wordLine: { color: MUSHAF_COLORS.ink, includeFontPadding: false, textAlign: "center", alignSelf: "stretch", paddingHorizontal: LINE_PADDING },
  // The page-1 basmala glyphs overhang their advance; padding keeps the first stroke in view.
  basmalaLine: { alignSelf: "stretch", paddingHorizontal: 12 },
  surahBand: { alignItems: "center", justifyContent: "center", overflow: "hidden" },
  titleBox: { position: "absolute", alignItems: "center", justifyContent: "center" },
  surahGlyph: { fontFamily: SURAH_NAME_FONT_FAMILY, color: MUSHAF_COLORS.ink, includeFontPadding: false, textAlign: "center", alignSelf: "stretch" },
  surahTitle: { fontFamily: "Amiri_400Regular", color: MUSHAF_COLORS.ink, includeFontPadding: false, textAlign: "center", textAlignVertical: "center" },
  basmalah: { fontFamily: "Amiri_400Regular", color: MUSHAF_COLORS.ink, includeFontPadding: false },
  mistake: { color: MUSHAF_COLORS.mistake, textDecorationLine: "underline" },
  skipped: { color: MUSHAF_COLORS.skipped, textDecorationLine: "underline" },
  corrected: { color: MUSHAF_COLORS.corrected, textDecorationLine: "underline" },
  peeked: { color: MUSHAF_COLORS.peeked, textDecorationLine: "underline" },
  // No shadow on a highlighted word: Android paints the shadow behind its background as a dark box.
  highlighted: { color: MUSHAF_COLORS.highlight, backgroundColor: MUSHAF_COLORS.highlightBackground, textShadowColor: "transparent", textShadowRadius: 0 },
  // A same-colour halo thickens the thin QCF strokes toward the printed page; reading mode only,
  // since recitation draws hidden words in the paper colour and a black halo would reveal them.
  boldInk: { textShadowColor: MUSHAF_COLORS.ink, textShadowRadius: 0.4, textShadowOffset: { width: 0, height: 0 } },
});
