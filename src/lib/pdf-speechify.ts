export interface PdfTextItemLike {
  str: string;
  transform: number[];
  width?: number;
  height?: number;
  fontName?: string;
}

export interface PdfFontStyleLike {
  ascent?: number;
  descent?: number;
  vertical?: boolean;
  fontFamily?: string;
}

export interface PdfViewportLike {
  width: number;
  height: number;
  scale: number;
  transform: number[];
}

export interface WordBox {
  id: string;
  word: string;
  pageNumber?: number;
  pageWordIndex: number;
  sentenceIndex: number;
  sentenceWordIndex: number;
  charStart: number;
  charEnd: number;
  left: number;
  top: number;
  width: number;
  height: number;
  hitLeft?: number;
  hitWidth?: number;
}

export type PdfTextWidthMeasurer = (text: string, fontCss: string) => number;

export interface SentenceLineRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface SpeechSentence {
  index: number;
  pageNumber?: number;
  pageSentenceIndex?: number;
  text: string;
  words: WordBox[];
  lines: SentenceLineRect[];
  blockBreakBefore?: boolean;
}

/** Multiply two 6-element 2D affine transform matrices (same as pdf.js Util.transform). */
export function multiplyTransform(m1: number[], m2: number[]): number[] {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

export interface RawWordToken {
  word: string;
  left: number;
  top: number;
  width: number;
  height: number;
  baselineY?: number;
  fontHeight?: number;
  leadingSpace?: boolean;
  trailingSpace?: boolean;
  blockBreakBefore?: boolean;
}

const MONO_FONT_RE = /mono|courier|consolas|menlo|inconsolata|fira\s*code|source\s*code|jetbrains/i;
const CJK_FULLWIDTH_CHAR_RE = /[\u3000-\u9fff\uf900-\ufaff\uff00-\uffef]/;
const NARROW_TINY_CHARS = new Set([
  " ",
  "i",
  "l",
  "j",
  "I",
  "!",
  "|",
  ".",
  ",",
  ":",
  ";",
  "'",
  "’",
  "‘",
  "`",
  "[",
  "]",
  "(",
  ")",
  "{",
  "}",
]);
const NARROW_CHARS = new Set(["f", "r", "t", "J", "1", "-", "–", "/", "\\"]);
const WIDE_LOWER_CHARS = new Set(["m", "w", "œ", "æ"]);
const EXTRA_WIDE_UPPER_CHARS = new Set(["M", "W", "Œ", "Æ"]);
const WIDE_UPPER_CHARS = new Set(["D", "G", "H", "N", "O", "Q", "U", "—", "@", "%", "&"]);

/**
 * Proportional glyph advance weight used to subdivide multi-word PDF text runs
 * accurately along their exact PDF `geom.width * viewport.scale` span.
 */
function charAdvanceWeight(ch: string, isMonospace: boolean): number {
  if (CJK_FULLWIDTH_CHAR_RE.test(ch)) return 1.0;
  if (isMonospace) return 0.6;
  if (NARROW_TINY_CHARS.has(ch)) return 0.27;
  if (NARROW_CHARS.has(ch)) return 0.35;
  if (WIDE_LOWER_CHARS.has(ch)) return 0.78;
  if (EXTRA_WIDE_UPPER_CHARS.has(ch)) return 0.89;
  if (WIDE_UPPER_CHARS.has(ch)) return 0.73;
  if (ch >= "A" && ch <= "Z") return 0.64;
  return 0.51;
}

/**
 * Stitch inline tokens that PDF split across adjacent runs on the same baseline
 * (such as italic `malicious` + roman `.`, or kerned `W` + `ARNING` / `Don’` + `t`).
 */
function stitchInlinePdfTokens(tokens: RawWordToken[]): RawWordToken[] {
  if (tokens.length <= 1) return tokens;
  const stitched: RawWordToken[] = [];

  for (const curr of tokens) {
    const prev = stitched[stitched.length - 1];
    if (!prev) {
      stitched.push({ ...curr });
      continue;
    }

    const prevEm = prev.fontHeight || prev.height || 12;
    const currEm = curr.fontHeight || curr.height || 12;
    const refEm = Math.max(prevEm, currEm);
    const sameBaseline =
      prev.baselineY !== undefined &&
      curr.baselineY !== undefined &&
      Math.abs(curr.baselineY - prev.baselineY) <= refEm * 0.28;

    if (sameBaseline) {
      const prevRight = prev.left + prev.width;
      const gap = curr.left - prevRight;

      // 1. Trailing punctuation run (e.g. italic "malicious" followed immediately by roman ".")
      const isTrailingPunct = /^[.,;:!?)"'”’\]}%]+$/.test(curr.word);
      if (isTrailingPunct && gap >= -refEm * 0.25 && gap <= refEm * 0.36) {
        const mergedTop = Math.min(prev.top, curr.top);
        const mergedBottom = Math.max(prev.top + prev.height, curr.top + curr.height);
        const mergedRight = Math.max(prevRight, curr.left + curr.width);
        prev.word += curr.word;
        prev.top = Number(mergedTop.toFixed(2));
        prev.height = Number((mergedBottom - mergedTop).toFixed(2));
        prev.width = Number(Math.max(4, mergedRight - prev.left).toFixed(2));
        prev.trailingSpace = curr.trailingSpace;
        continue;
      }

      // 2. Leading opening quote/paren run (e.g. "(" or "“" followed immediately by word)
      const isLeadingPunct = /^[("“‘\[{$]+$/.test(prev.word);
      if (isLeadingPunct && !prev.trailingSpace && gap >= -refEm * 0.2 && gap <= refEm * 0.28) {
        const mergedTop = Math.min(prev.top, curr.top);
        const mergedBottom = Math.max(prev.top + prev.height, curr.top + curr.height);
        const mergedLeft = Math.min(prev.left, curr.left);
        const mergedRight = Math.max(prevRight, curr.left + curr.width);
        prev.word += curr.word;
        prev.left = Number(mergedLeft.toFixed(2));
        prev.top = Number(mergedTop.toFixed(2));
        prev.height = Number((mergedBottom - mergedTop).toFixed(2));
        prev.width = Number(Math.max(4, mergedRight - mergedLeft).toFixed(2));
        prev.trailingSpace = curr.trailingSpace;
        continue;
      }

      // 3. Kerned mid-word or small-caps split across adjacent runs with zero whitespace
      //    (e.g. "W"+"ARNING", "Don’"+"t", or small-caps "I" [10pt] + "NDEPENDENT" [8pt])
      if (
        !prev.trailingSpace &&
        !curr.leadingSpace &&
        Math.abs(prevEm - currEm) <= refEm * 0.34 &&
        gap >= -refEm * 0.18 &&
        gap <= refEm * 0.12
      ) {
        const mergedTop = Math.min(prev.top, curr.top);
        const mergedBottom = Math.max(prev.top + prev.height, curr.top + curr.height);
        const mergedRight = Math.max(prevRight, curr.left + curr.width);
        prev.word += curr.word;
        prev.top = Number(mergedTop.toFixed(2));
        prev.height = Number((mergedBottom - mergedTop).toFixed(2));
        prev.width = Number(Math.max(4, mergedRight - prev.left).toFixed(2));
        prev.fontHeight = refEm;
        prev.trailingSpace = curr.trailingSpace;
        continue;
      }
    }

    stitched.push({ ...curr });
  }

  return stitched;
}

/**
 * Compute smooth, continuous per-line highlight ribbons for a sentence so active/hovered
 * sections render as clean textbook highlighter strips rather than overlapping word bubbles.
 */
export function buildSentenceLineRects(words: WordBox[]): SentenceLineRect[] {
  const valid = words.filter((w) => w.width > 0 && w.height > 0);
  if (valid.length === 0) return [];

  const lines: SentenceLineRect[] = [];
  let group: WordBox[] = [valid[0]];

  const flushGroup = (items: WordBox[]) => {
    let minLeft = items[0].left;
    let maxRight = items[0].left + items[0].width;
    let minTop = items[0].top;
    let maxBottom = items[0].top + items[0].height;
    for (let i = 1; i < items.length; i++) {
      const w = items[i];
      if (w.left < minLeft) minLeft = w.left;
      if (w.left + w.width > maxRight) maxRight = w.left + w.width;
      if (w.top < minTop) minTop = w.top;
      if (w.top + w.height > maxBottom) maxBottom = w.top + w.height;
    }
    lines.push({
      left: Number(minLeft.toFixed(2)),
      top: Number(minTop.toFixed(2)),
      width: Number(Math.max(4, maxRight - minLeft).toFixed(2)),
      height: Number(Math.max(6, maxBottom - minTop).toFixed(2)),
    });
  };

  for (let i = 1; i < valid.length; i++) {
    const prev = group[group.length - 1];
    const curr = valid[i];
    const prevMidY = prev.top + prev.height * 0.5;
    const currMidY = curr.top + curr.height * 0.5;
    const refH = Math.max(prev.height, curr.height);
    const sameLine =
      Math.abs(currMidY - prevMidY) <= refH * 0.45 && curr.left >= prev.left - refH * 1.2;

    if (sameLine) {
      group.push(curr);
    } else {
      flushGroup(group);
      group = [curr];
    }
  }
  flushGroup(group);
  return lines;
}

interface PositionedPdfRun {
  geom: PdfTextItemLike;
  rawStr: string;
  fontHeight: number;
  baselineY: number;
  runLeft: number;
  style?: PdfFontStyleLike;
}

/**
 * Sort PDF text runs into natural top-to-bottom, left-to-right visual reading order
 * so out-of-order callout headers (e.g. "WARNING" emitted at the end of a PDF box stream)
 * always appear at the top of their section and get accurate hover & speech order.
 */
function sortPdfRunsVisually(runs: PositionedPdfRun[]): PositionedPdfRun[] {
  if (runs.length <= 1) return runs;

  const byBaseline = [...runs].sort((a, b) => a.baselineY - b.baselineY || a.runLeft - b.runLeft);
  const visualLines: Array<{
    anchorY: number;
    maxFontHeight: number;
    items: PositionedPdfRun[];
  }> = [];

  for (const run of byBaseline) {
    const prevLine = visualLines[visualLines.length - 1];
    if (prevLine) {
      const refEm = Math.max(prevLine.maxFontHeight, run.fontHeight);
      if (Math.abs(run.baselineY - prevLine.anchorY) <= refEm * 0.42) {
        prevLine.items.push(run);
        if (run.fontHeight > prevLine.maxFontHeight) {
          prevLine.maxFontHeight = run.fontHeight;
        }
        continue;
      }
    }
    visualLines.push({
      anchorY: run.baselineY,
      maxFontHeight: run.fontHeight,
      items: [run],
    });
  }

  const ordered: PositionedPdfRun[] = [];
  for (const line of visualLines) {
    line.items.sort((a, b) => a.runLeft - b.runLeft);
    for (const item of line.items) {
      ordered.push(item);
    }
  }
  return ordered;
}

/**
 * Clamp vertical boxes across consecutive visual lines so tight-leading PDFs
 * never bleed or collide vertically between adjacent lines.
 */
function clampVerticalLineOverlap(tokens: RawWordToken[], minGapPx = 1.6): void {
  if (tokens.length <= 1) return;

  const lineGroups: RawWordToken[][] = [];
  let currentLine: RawWordToken[] = [tokens[0]];

  for (let i = 1; i < tokens.length; i++) {
    const prev = currentLine[currentLine.length - 1];
    const curr = tokens[i];
    const prevMid = prev.top + prev.height * 0.5;
    const currMid = curr.top + curr.height * 0.5;
    const refH = Math.max(prev.height, curr.height);
    if (Math.abs(currMid - prevMid) <= refH * 0.45 && curr.left >= prev.left - refH * 1.2) {
      currentLine.push(curr);
    } else {
      lineGroups.push(currentLine);
      currentLine = [curr];
    }
  }
  lineGroups.push(currentLine);

  for (let i = 0; i < lineGroups.length - 1; i++) {
    const upper = lineGroups[i];
    const lower = lineGroups[i + 1];
    let upperBottom = -Infinity;
    let upperMinTop = Infinity;
    for (const t of upper) {
      if (t.top < upperMinTop) upperMinTop = t.top;
      if (t.top + t.height > upperBottom) upperBottom = t.top + t.height;
    }
    let lowerTop = Infinity;
    let lowerMaxBottom = -Infinity;
    for (const t of lower) {
      if (t.top < lowerTop) lowerTop = t.top;
      if (t.top + t.height > lowerMaxBottom) lowerMaxBottom = t.top + t.height;
    }

    // Only clamp when lower line is visually below upper line and closer than minGapPx
    if (lowerTop > upperMinTop + 2 && upperBottom > lowerTop - minGapPx) {
      const midY = (upperBottom + lowerTop) * 0.5;
      const clampedUpperBottom = midY - minGapPx * 0.5;
      const clampedLowerTop = midY + minGapPx * 0.5;
      for (const t of upper) {
        if (t.top + t.height > clampedUpperBottom) {
          t.height = Number(Math.max(5, clampedUpperBottom - t.top).toFixed(2));
        }
      }
      for (const t of lower) {
        if (t.top < clampedLowerTop) {
          const origBottom = Math.max(clampedLowerTop + 5, t.top + t.height);
          t.top = Number(clampedLowerTop.toFixed(2));
          t.height = Number(Math.max(5, origBottom - clampedLowerTop).toFixed(2));
        }
      }
    }
  }
}

/**
 * Convert pdf.js getTextContent() items + viewport into pixel-aligned WordBoxes
 * and natural spoken sentences for Speechify-style word & section tracking.
 */
export function buildPdfPageSpeechMap(
  items: PdfTextItemLike[],
  styles: Record<string, PdfFontStyleLike> | undefined,
  viewport: PdfViewportLike,
  measureTextWidth?: PdfTextWidthMeasurer,
  pageNumber?: number
): {
  words: WordBox[];
  sentences: SpeechSentence[];
  plainText: string;
} {
  const extractedTokens: RawWordToken[] = [];

  if (!Array.isArray(items) || !viewport || !Array.isArray(viewport.transform) || viewport.transform.length < 6) {
    return { words: [], sentences: [], plainText: "" };
  }

  const rawRuns: PositionedPdfRun[] = [];
  for (const geom of items) {
    if (!geom || typeof geom.str !== "string" || !Array.isArray(geom.transform) || geom.transform.length < 6) {
      continue;
    }
    const rawStr = geom.str
      .replace(/ﬁ/g, "fi")
      .replace(/ﬂ/g, "fl")
      .replace(/ﬀ/g, "ff")
      .replace(/ﬃ/g, "ffi")
      .replace(/ﬄ/g, "ffl")
      .replace(/\u00ad/g, "");
    if (!rawStr.trim()) continue;

    const tx = multiplyTransform(viewport.transform, geom.transform);
    if (!tx.every((n) => Number.isFinite(n))) continue;
    const fontHeight = Math.max(6, Math.hypot(tx[2], tx[3]));
    const style = geom.fontName && styles ? styles[geom.fontName] : undefined;

    rawRuns.push({
      geom,
      rawStr,
      fontHeight,
      baselineY: tx[5],
      runLeft: tx[4],
      style,
    });
  }

  const orderedRuns = sortPdfRunsVisually(rawRuns);

  for (const run of orderedRuns) {
    const { geom, rawStr, fontHeight, baselineY, runLeft, style } = run;
    const fontMeta = `${geom.fontName || ""} ${style?.fontFamily || ""}`;
    const isMonospace = MONO_FONT_RE.test(fontMeta);
    const isSans = !isMonospace && /sans|helvetica|arial|gill|futura|calibri|verdana|inter|system/i.test(fontMeta);
    const isItalic = /italic|oblique/i.test(fontMeta);
    const isBold = /bold|black|heavy|demi|semibold/i.test(fontMeta);
    const familyCss = isMonospace
      ? "ui-monospace, Menlo, Courier, monospace"
      : isSans
      ? "system-ui, -apple-system, Helvetica, Arial, sans-serif"
      : "Georgia, 'Times New Roman', Times, serif";
    const fontCss = `${isItalic ? "italic " : ""}${isBold ? "700 " : "400 "}100px ${familyCss}`;

    // Tight typographic ink band anchored to the exact PDF baseline (tx[5]) and font ascent metrics:
    const ascentRatio =
      typeof style?.ascent === "number" && Number.isFinite(style.ascent) && style.ascent > 0
        ? Math.min(0.78, Math.max(0.68, style.ascent * 1.02))
        : 0.74;
    const descentRatio = 0.18;
    const runTop = baselineY - fontHeight * ascentRatio;
    const runHeight = fontHeight * (ascentRatio + descentRatio);

    // Cumulative proportional character weights (used when offscreen canvas measurement is unavailable)
    const cumWeights = new Float64Array(rawStr.length + 1);
    for (let i = 0; i < rawStr.length; i++) {
      cumWeights[i + 1] = cumWeights[i] + charAdvanceWeight(rawStr[i], isMonospace);
    }
    const totalWeight = Math.max(0.25, cumWeights[rawStr.length]);
    const totalMeasured = measureTextWidth ? measureTextWidth(rawStr, fontCss) : 0;

    const exactPdfWidth =
      typeof geom.width === "number" && Number.isFinite(geom.width) && geom.width > 0
        ? geom.width * viewport.scale
        : 0;
    const runWidth = exactPdfWidth > 0 ? exactPdfWidth : totalWeight * fontHeight * 0.88;

    const prefixFraction = (charIdx: number): number => {
      if (charIdx <= 0) return 0;
      if (charIdx >= rawStr.length) return 1;
      if (measureTextWidth && totalMeasured > 0) {
        const sub = measureTextWidth(rawStr.slice(0, charIdx), fontCss);
        if (sub >= 0 && sub <= totalMeasured) {
          return sub / totalMeasured;
        }
      }
      return cumWeights[charIdx] / totalWeight;
    };

    const wordRegex = /\S+/g;
    let match: RegExpExecArray | null;
    while ((match = wordRegex.exec(rawStr)) !== null) {
      const startIdx = match.index;
      const wordText = match[0];
      const endIdx = startIdx + wordText.length;

      // Skip decorative multi-dot TOC leaders or isolated bullet glyphs, but keep single periods for stitching!
      if (/^[.·•…_=~-]{3,}$/.test(wordText) || wordText === "·" || wordText === "•") {
        continue;
      }

      const wStart = prefixFraction(startIdx);
      const wEnd = prefixFraction(endIdx);
      const wSpan = Math.max(0.01, wEnd - wStart);

      extractedTokens.push({
        word: wordText,
        left: Number((runLeft + wStart * runWidth).toFixed(2)),
        top: Number(runTop.toFixed(2)),
        width: Number(Math.max(3, wSpan * runWidth).toFixed(2)),
        height: Number(runHeight.toFixed(2)),
        baselineY,
        fontHeight,
        leadingSpace: startIdx > 0 && /\s/.test(rawStr[startIdx - 1]),
        trailingSpace: endIdx < rawStr.length && /\s/.test(rawStr[endIdx]),
      });
    }
  }

  const stitchedTokens = stitchInlinePdfTokens(extractedTokens).filter(
    (t) => !/^[.·•…_=~-]+$/.test(t.word)
  );
  clampVerticalLineOverlap(stitchedTokens, 1.6);

  return groupWordTokensIntoSentences(stitchedTokens, pageNumber);
}

const NON_TERMINAL_ABBREV_RE =
  /^(?:mr|mrs|ms|dr|prof|sr|jr|st|vs|etc|fig|figs|ch|chap|sec|no|vol|pp|approx|est|dept|inc|ltd|co|corp|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|e\.g|i\.e|u\.s|u\.k|[a-z])\.$/i;

/**
 * Group ordered word tokens into natural sentences (splitting on terminal punctuation,
 * headings, and paragraph vertical gaps, or <= 230 chars) with exact character offsets
 * and continuous per-line highlight rects.
 */
export function groupWordTokensIntoSentences(
  rawTokens: RawWordToken[],
  pageNumber?: number
): {
  words: WordBox[];
  sentences: SpeechSentence[];
  plainText: string;
} {
  const allWords: WordBox[] = [];
  const sentences: SpeechSentence[] = [];
  const idPrefix = pageNumber !== undefined ? `p${pageNumber}_w` : "w";

  let currentTokens: RawWordToken[] = [];
  let currentLen = 0;
  let pendingBlockBreak = false;

  const flushSentence = () => {
    if (currentTokens.length === 0) return;
    const sentenceIdx = sentences.length;
    const sentenceWords: WordBox[] = [];
    let cursor = 0;
    const pieces: string[] = [];

    currentTokens.forEach((tok, wIdx) => {
      if (wIdx > 0) {
        pieces.push(" ");
        cursor += 1;
      }
      const charStart = cursor;
      pieces.push(tok.word);
      cursor += tok.word.length;
      const charEnd = cursor;

      const box: WordBox = {
        id: `${idPrefix}_${sentenceIdx}_${wIdx}`,
        word: tok.word,
        ...(pageNumber !== undefined ? { pageNumber } : {}),
        pageWordIndex: allWords.length,
        sentenceIndex: sentenceIdx,
        sentenceWordIndex: wIdx,
        charStart,
        charEnd,
        left: tok.left,
        top: tok.top,
        width: tok.width,
        height: tok.height,
      };
      allWords.push(box);
      sentenceWords.push(box);
    });

    sentences.push({
      index: sentenceIdx,
      ...(pageNumber !== undefined
        ? { pageNumber, pageSentenceIndex: sentenceIdx }
        : {}),
      text: pieces.join(""),
      words: sentenceWords,
      lines: buildSentenceLineRects(sentenceWords),
      ...(sentenceIdx > 0 && pendingBlockBreak ? { blockBreakBefore: true } : {}),
    });
    pendingBlockBreak = false;
    currentTokens = [];
    currentLen = 0;
  };

  for (const tok of rawTokens) {
    if (tok.blockBreakBefore) {
      if (currentTokens.length > 0) {
        flushSentence();
      }
      pendingBlockBreak = true;
    } else {
      const prev = currentTokens[currentTokens.length - 1];
      if (prev) {
        // Flush before starting a new paragraph or transitioning out of a standalone heading
        const prevEm = prev.fontHeight || prev.height || 0;
        const currEm = tok.fontHeight || tok.height || 0;
        if (prevEm > 0 && currEm > 0 && prev.baselineY !== undefined && tok.baselineY !== undefined) {
          const dy = tok.baselineY - prev.baselineY;
          const maxEm = Math.max(prevEm, currEm);
          const minEm = Math.min(prevEm, currEm);
          const isFontJump = Math.abs(currEm - prevEm) > minEm * 0.22 && Math.abs(dy) > minEm * 0.4;
          const isParagraphGap = dy > maxEm * 1.85 || dy < -maxEm * 1.2;
          if (isFontJump || isParagraphGap) {
            flushSentence();
            pendingBlockBreak = true;
          }
        }
      }
    }

    const addedLen = (currentTokens.length > 0 ? 1 : 0) + tok.word.length;
    if (currentTokens.length > 0 && currentLen + addedLen > 260) {
      // Prefer splitting cleanly right after the last clause boundary in the back half
      // rather than breaking mid-phrase.
      let clauseSplitIdx = -1;
      for (let k = currentTokens.length - 1; k >= Math.floor(currentTokens.length * 0.45); k--) {
        if (/[,;:—–]["'”’)\]]*$/.test(currentTokens[k].word)) {
          clauseSplitIdx = k + 1;
          break;
        }
      }
      if (clauseSplitIdx > 0 && clauseSplitIdx < currentTokens.length) {
        const carry = currentTokens.slice(clauseSplitIdx);
        currentTokens = currentTokens.slice(0, clauseSplitIdx);
        flushSentence();
        currentTokens = carry;
        currentLen = carry.reduce((acc, t, idx) => acc + (idx > 0 ? 1 : 0) + t.word.length, 0);
      } else {
        flushSentence();
      }
    }
    currentTokens.push(tok);
    currentLen += (currentTokens.length > 1 ? 1 : 0) + tok.word.length;

    const cleanTail = tok.word.replace(/["'”’)\]]+$/g, "");
    const endsSentence =
      /[.!?。！？]$/.test(cleanTail) && !NON_TERMINAL_ABBREV_RE.test(cleanTail);
    if (endsSentence && (currentTokens.length >= 2 || currentLen >= 12)) {
      flushSentence();
    }
  }
  flushSentence();

  // Compute gap-bridged pointer hitboxes across words on the same visual line
  // so hovering across spaces never flickers while visible word ink stays glyph-tight.
  for (let i = 0; i < allWords.length; i++) {
    const w = allWords[i];
    if (w.width <= 0 || w.height <= 0) continue;

    let hLeft = w.left - 2;
    let hRight = w.left + w.width + 2;
    const wMidY = w.top + w.height * 0.5;

    const prev = i > 0 ? allWords[i - 1] : null;
    if (prev && prev.width > 0 && prev.height > 0) {
      const prevMidY = prev.top + prev.height * 0.5;
      const refH = Math.max(w.height, prev.height);
      if (Math.abs(wMidY - prevMidY) <= refH * 0.45) {
        const gap = w.left - (prev.left + prev.width);
        if (gap >= -2 && gap <= refH * 0.95) {
          hLeft = (prev.left + prev.width + w.left) * 0.5;
        }
      }
    }

    const next = i + 1 < allWords.length ? allWords[i + 1] : null;
    if (next && next.width > 0 && next.height > 0) {
      const nextMidY = next.top + next.height * 0.5;
      const refH = Math.max(w.height, next.height);
      if (Math.abs(nextMidY - wMidY) <= refH * 0.45) {
        const gap = next.left - (w.left + w.width);
        if (gap >= -2 && gap <= refH * 0.95) {
          hRight = (w.left + w.width + next.left) * 0.5;
        }
      }
    }

    w.hitLeft = Number(hLeft.toFixed(2));
    w.hitWidth = Number(Math.max(4, hRight - hLeft).toFixed(2));
  }

  return {
    words: allWords,
    sentences,
    plainText: sentences.map((s) => s.text).join(" "),
  };
}

/**
 * Given a SpeechSynthesis boundary charIndex inside a sentence, return the active word index.
 */
export function findWordIndexAtChar(sentence: SpeechSentence, charIndex: number): number {
  if (!sentence.words.length) return 0;
  for (let i = 0; i < sentence.words.length; i++) {
    const w = sentence.words[i];
    if (charIndex >= w.charStart && charIndex <= w.charEnd) {
      return i;
    }
    if (charIndex < w.charStart) {
      return Math.max(0, i - 1);
    }
  }
  return sentence.words.length - 1;
}

/**
 * Split plain text or Markdown into virtual readable pages (~1,600 chars each)
 * for non-PDF sources so they also get Speechify word-by-word follow-along.
 */
export function paginateTextForReader(rawText: string, maxPageChars = 1650): string[] {
  const paragraphs = rawText
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (paragraphs.length === 0) return [];
  const pages: string[] = [];
  let buffer: string[] = [];
  let len = 0;

  for (const para of paragraphs) {
    if (buffer.length > 0 && len + para.length > maxPageChars) {
      pages.push(buffer.join("\n\n"));
      buffer = [];
      len = 0;
    }
    buffer.push(para);
    len += para.length + 2;
  }
  if (buffer.length > 0) {
    pages.push(buffer.join("\n\n"));
  }
  return pages;
}

const WRAPPED_CONTINUATION_TAIL_RE =
  /(?:[,;:\-–—]|\b(?:a|an|the|and|or|but|nor|of|in|on|at|to|for|with|by|from|as|into|onto|upon|that|which|who|whom|whose|is|are|was|were|be|been|being|have|has|had|do|does|did|can|could|will|would|should|may|might|must|not))$/i;

/**
 * Build word-mapped sentences for a plain-text, Markdown, or OCR virtual page,
 * preserving paragraph breaks, headings, and list items while keeping hard-wrapped
 * OCR prose lines smoothly joined.
 */
export function buildTextPageSpeechMap(
  pageText: string,
  pageNumber?: number
): {
  words: WordBox[];
  sentences: SpeechSentence[];
  plainText: string;
} {
  const rawTokens: RawWordToken[] = [];
  const lines = pageText.replace(/\r\n?/g, "\n").split("\n");
  let sawBlankLine = false;
  let prevLineStandalone = false;
  let hasAnyTokens = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      sawBlankLine = true;
      continue;
    }
    // Skip horizontal divider rules (---, ===, ***)
    if (/^[-=_*]{3,}$/.test(trimmed)) {
      sawBlankLine = true;
      continue;
    }

    let line = trimmed;
    let isHeading = false;
    let isListItem = false;

    const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      isHeading = true;
      line = headingMatch[2].trim();
    } else if (/^(?:[-*•▪►✓✔◦‣]\s+(?:\[[ xX]\]\s+)?|\[[ xX]\]\s+)/.test(line)) {
      isListItem = true;
      line = line.replace(/^(?:[-*•▪►✓✔◦‣]\s+(?:\[[ xX]\]\s+)?|\[[ xX]\]\s+)/, "");
    } else if (/^\d{1,3}[.)]\s+/.test(line)) {
      isListItem = true;
    }

    // Lightly strip inline Markdown emphasis/backticks so reader words look & sound clean
    line = line
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/__([^_]+)__/g, "$1")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\[([^\]]+)\]\((?:https?:\/\/|\/)[^)]+\)/g, "$1")
      .trim();

    if (!line) continue;

    const startsUpperOrBullet = /^[•A-Z0-9"“'(\[]/.test(line);
    const startsNewBlock =
      hasAnyTokens &&
      (sawBlankLine ||
        isHeading ||
        isListItem ||
        (prevLineStandalone && startsUpperOrBullet));

    const wordRegex = /\S+/g;
    let m: RegExpExecArray | null;
    let firstOnLine = true;
    while ((m = wordRegex.exec(line)) !== null) {
      rawTokens.push({
        word: m[0],
        left: 0,
        top: 0,
        width: 0,
        height: 0,
        ...(firstOnLine && startsNewBlock ? { blockBreakBefore: true } : {}),
      });
      firstOnLine = false;
      hasAnyTokens = true;
    }

    const endsSentencePunct = /[.!?。！？]["'”’)\]]*$/.test(line);
    const isShortStandaloneTitle =
      !endsSentencePunct &&
      line.length <= 55 &&
      !WRAPPED_CONTINUATION_TAIL_RE.test(line);

    prevLineStandalone = isHeading || isListItem || isShortStandaloneTitle;
    sawBlankLine = false;
  }

  return groupWordTokensIntoSentences(rawTokens, pageNumber);
}

/**
 * Flatten consecutive scrollable pages into a unified SpeechSentence[] window
 * so neural TTS (especially Gemini 3.8 TTS) can pack ~800 words across multiple
 * pages in a single API call while retaining exact per-page word coordinates.
 */
export function flattenPageSentencesWindow(
  pages: ReadonlyArray<{ pageNumber: number; sentences: readonly SpeechSentence[] }>
): SpeechSentence[] {
  const combined: SpeechSentence[] = [];
  for (const page of pages) {
    let firstNonEmptyOnPage = true;
    for (let i = 0; i < page.sentences.length; i++) {
      const s = page.sentences[i];
      if (s.words.length === 0) continue;
      const globalIdx = combined.length;
      combined.push({
        ...s,
        index: globalIdx,
        pageNumber: s.pageNumber ?? page.pageNumber,
        pageSentenceIndex: s.pageSentenceIndex ?? s.index,
        blockBreakBefore:
          globalIdx > 0 ? Boolean(s.blockBreakBefore || firstNonEmptyOnPage) : false,
      });
      firstNonEmptyOnPage = false;
    }
  }
  return combined;
}

export interface WeightedWordSlot {
  wordIndex: number;
  startFrac: number;
  endFrac: number;
}

export interface WeightedWordTimeline {
  slots: WeightedWordSlot[];
  totalWeight: number;
}

const CJK_CHAR_RE = /[\u3400-\u9fff\uf900-\ufaff]/g;

/**
 * Estimate spoken duration weight for a single word token, accounting for
 * English syllable/character length, CJK characters, and punctuation pauses.
 */
export function estimateWordSpeechWeight(word: string): number {
  const trimmed = word.trim();
  if (!trimmed) return 1;

  const cjkMatches = trimmed.match(CJK_CHAR_RE);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  const nonCjk = trimmed.replace(CJK_CHAR_RE, "").replace(/[^\w'-]/g, "");

  // Each CJK character is a full spoken syllable (~2.4 weight units).
  // For alphabetic words, approximate spoken weight from character length + vowel clusters.
  let weight = cjkCount * 2.4;
  if (nonCjk.length > 0) {
    const vowelClusters = (nonCjk.toLowerCase().match(/[aeiouy]+/g) || []).length;
    weight += Math.max(1.6, nonCjk.length * 0.65 + vowelClusters * 0.9);
  }
  if (weight <= 0) {
    weight = Math.max(1.2, trimmed.length * 0.7);
  }

  // Punctuation pauses at the end of a token
  if (/[.!?。！？]["')\]]*$/.test(trimmed)) {
    weight += 4.2;
  } else if (/[,;:、，；：—–]["')\]]*$/.test(trimmed)) {
    weight += 2.6;
  }

  return weight;
}

/**
 * Build a normalized [0..1] cumulative spoken timeline for a sentence slice
 * starting at `startWordIdx`.
 */
/**
 * Pick an exclusive end word index for a short spoken chunk starting at `startWordIdx`,
 * preferring to break right after clause punctuation once at least ~45% of maxChars is used.
 * Short chunks make neural TTS start speaking much sooner.
 */
export function getSpeechChunkEnd(
  sentence: SpeechSentence,
  startWordIdx: number,
  maxChars: number
): number {
  const words = sentence.words;
  if (words.length === 0) return 0;
  const start = Math.min(Math.max(0, startWordIdx), words.length - 1);
  let len = 0;
  let lastClauseBreak = -1;
  for (let i = start; i < words.length; i++) {
    len += (i > start ? 1 : 0) + words[i].word.length;
    const hasClausePunct = /[,;:.!?。！？，；：、—–]["')\]]*$/.test(words[i].word);
    if (hasClausePunct && len >= maxChars * 0.42) {
      lastClauseBreak = i + 1;
      if (len >= maxChars * 0.78) {
        return lastClauseBreak;
      }
    }
    if (len > maxChars && i > start) {
      if (lastClauseBreak > start) return lastClauseBreak;
      // Look ahead slightly (up to +45 chars) for a natural clause break before hard-splitting
      if (len <= maxChars + 45) continue;
      return i;
    }
  }
  return words.length;
}

export function buildWeightedWordTimeline(
  sentence: SpeechSentence,
  startWordIdx = 0,
  endWordIdxExclusive?: number
): WeightedWordTimeline {
  const safeStart = Math.min(Math.max(0, startWordIdx), Math.max(0, sentence.words.length - 1));
  const safeEnd =
    endWordIdxExclusive === undefined
      ? sentence.words.length
      : Math.min(sentence.words.length, Math.max(safeStart + 1, endWordIdxExclusive));
  const slice = sentence.words.slice(safeStart, safeEnd);
  if (slice.length === 0) {
    return { slots: [], totalWeight: 0 };
  }

  const weights = slice.map((w) => estimateWordSpeechWeight(w.word));
  const totalWeight = weights.reduce((acc, v) => acc + v, 0) || 1;

  const slots: WeightedWordSlot[] = [];
  let acc = 0;
  for (let i = 0; i < slice.length; i++) {
    const startFrac = acc / totalWeight;
    acc += weights[i];
    const endFrac = acc / totalWeight;
    slots.push({
      wordIndex: safeStart + i,
      startFrac,
      endFrac,
    });
  }

  return { slots, totalWeight };
}

/**
 * Binary-search a WeightedWordTimeline to find the active sentenceWordIndex
 * for a normalized playback fraction in [0..1].
 */
export function findWordIndexAtProgress(
  timeline: WeightedWordTimeline,
  frac: number
): number {
  const { slots } = timeline;
  if (slots.length === 0) return 0;
  if (frac <= 0) return slots[0].wordIndex;
  if (frac >= 1) return slots[slots.length - 1].wordIndex;

  let lo = 0;
  let hi = slots.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const slot = slots[mid];
    if (frac < slot.startFrac) {
      hi = mid - 1;
    } else if (frac >= slot.endFrac) {
      lo = mid + 1;
    } else {
      return slot.wordIndex;
    }
  }
  return slots[Math.min(slots.length - 1, Math.max(0, lo))].wordIndex;
}

export interface WavSpeechPause {
  startSec: number;
  endSec: number;
  durationSec: number;
}

export interface WavSpeechBounds {
  startSec: number;
  endSec: number;
  durationSec: number;
  pauses: WavSpeechPause[];
}

function scanPcmSamplesBounds(
  view: DataView,
  dataOffset: number,
  dataSize: number,
  audioFormat: number,
  numChannels: number,
  sampleRate: number,
  bytesPerSample: number
): WavSpeechBounds | null {
  const frameStride = bytesPerSample * numChannels;
  const totalFrames = Math.floor(dataSize / frameStride);
  if (totalFrames <= 0) return null;

  const durationSec = totalFrames / sampleRate;
  const windowFrames = Math.max(1, Math.floor(sampleRate * 0.015)); // 15ms windows
  const numWindows = Math.floor(totalFrames / windowFrames);
  if (numWindows <= 2) {
    return { startSec: 0, endSec: durationSec, durationSec, pauses: [] };
  }

  const rmsValues = new Float32Array(numWindows);
  let maxRms = 0;

  for (let w = 0; w < numWindows; w++) {
    let sumSq = 0;
    const baseFrame = w * windowFrames;
    // Sample every 4th frame inside the 15ms window for <1ms scan speed
    const step = 4;
    let count = 0;
    for (let f = 0; f < windowFrames; f += step) {
      const bytePos = dataOffset + (baseFrame + f) * frameStride;
      let sample = 0;
      if (audioFormat === 1 && bytesPerSample === 2) {
        sample = view.getInt16(bytePos, true) / 32768;
      } else if (audioFormat === 3 && bytesPerSample === 4) {
        sample = view.getFloat32(bytePos, true);
      } else if (audioFormat === 1 && bytesPerSample === 4) {
        sample = view.getInt32(bytePos, true) / 2147483648;
      }
      sumSq += sample * sample;
      count++;
    }
    const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
    rmsValues[w] = rms;
    if (rms > maxRms) maxRms = rms;
  }

  if (maxRms < 0.005) {
    return { startSec: 0, endSec: durationSec, durationSec, pauses: [] };
  }

  const threshold = Math.max(0.012, maxRms * 0.075);
  let firstActive = 0;
  let lastActive = numWindows - 1;

  for (let w = 0; w < numWindows; w++) {
    if (rmsValues[w] >= threshold) {
      firstActive = w;
      break;
    }
  }
  for (let w = numWindows - 1; w >= firstActive; w--) {
    if (rmsValues[w] >= threshold) {
      lastActive = w;
      break;
    }
  }

  const startSec = Math.max(0, (firstActive * windowFrames) / sampleRate);
  const endSec = Math.min(durationSec, ((lastActive + 1) * windowFrames) / sampleRate);
  if (endSec - startSec < 0.08) {
    return { startSec: 0, endSec: durationSec, durationSec, pauses: [] };
  }

  // Detect internal silence pauses (>= 160ms) between firstActive and lastActive
  const pauseThreshold = Math.max(0.01, maxRms * 0.065);
  const minPauseWindows = Math.max(2, Math.round((0.16 * sampleRate) / windowFrames));
  const pauses: WavSpeechPause[] = [];
  let quietStart = -1;

  for (let w = firstActive + 1; w < lastActive; w++) {
    if (rmsValues[w] < pauseThreshold) {
      if (quietStart < 0) quietStart = w;
    } else if (quietStart >= 0) {
      const runLen = w - quietStart;
      if (runLen >= minPauseWindows) {
        const pStart = (quietStart * windowFrames) / sampleRate;
        const pEnd = (w * windowFrames) / sampleRate;
        pauses.push({
          startSec: pStart,
          endSec: pEnd,
          durationSec: pEnd - pStart,
        });
      }
      quietStart = -1;
    }
  }

  return { startSec, endSec, durationSec, pauses };
}

/**
 * Scan headerless 16-bit signed LE mono PCM bytes for leading/trailing silence
 * and internal pauses so live-streamed audio can lock word highlights to real pauses.
 */
export function detectPcmSpeechBounds(
  pcmBytes: Uint8Array,
  sampleRate = 24000
): WavSpeechBounds | null {
  const usable = pcmBytes.byteLength - (pcmBytes.byteLength % 2);
  if (usable < 4) return null;
  const view = new DataView(pcmBytes.buffer, pcmBytes.byteOffset, usable);
  return scanPcmSamplesBounds(view, 0, usable, 1, 1, Math.max(8000, sampleRate), 2);
}

/**
 * Assemble streamed s16le PCM chunks into a browser-playable RIFF/WAVE ArrayBuffer
 * and compute its exact speech bounds in one pass so streamed Gemini spans can be
 * cached locally for instant seeking or speed changes without extra API calls.
 */
export function encodePcm16ChunksToWavBuffer(
  chunks: readonly Uint8Array[],
  sampleRate = 24000
): { wavBuffer: ArrayBuffer; bounds: WavSpeechBounds | null } {
  let totalPcmBytes = 0;
  for (const ch of chunks) totalPcmBytes += ch.byteLength;
  totalPcmBytes -= totalPcmBytes % 2;

  const rate = Math.max(8000, Math.floor(sampleRate));
  const wavBuffer = new ArrayBuffer(44 + totalPcmBytes);
  const view = new DataView(wavBuffer);
  const outBytes = new Uint8Array(wavBuffer);

  // RIFF/WAVE header
  view.setUint32(0, 0x52494646, false); // "RIFF"
  view.setUint32(4, 36 + totalPcmBytes, true);
  view.setUint32(8, 0x57415645, false); // "WAVE"
  view.setUint32(12, 0x666d7420, false); // "fmt "
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  view.setUint32(36, 0x64617461, false); // "data"
  view.setUint32(40, totalPcmBytes, true);

  let writeOffset = 44;
  for (const ch of chunks) {
    const allowed = Math.min(ch.byteLength, 44 + totalPcmBytes - writeOffset);
    if (allowed <= 0) break;
    outBytes.set(ch.subarray(0, allowed), writeOffset);
    writeOffset += allowed;
  }

  const bounds = scanPcmSamplesBounds(view, 44, totalPcmBytes, 1, 1, rate, 2);
  return { wavBuffer, bounds };
}

/**
 * Fast, zero-dependency RIFF/WAVE PCM scanner that detects leading/trailing
 * silence AND internal spoken pauses (>= 160ms) so multi-sentence TTS playback
 * locks word highlighting onto the speaker's actual sentence & paragraph pauses.
 */
export function detectWavSpeechBounds(
  buffer: ArrayBuffer
): WavSpeechBounds | null {
  if (!buffer || buffer.byteLength < 44) return null;
  const view = new DataView(buffer);

  // Check "RIFF" and "WAVE"
  if (view.getUint32(0, false) !== 0x52494646 || view.getUint32(8, false) !== 0x57415645) {
    return null;
  }

  let offset = 12;
  let audioFormat = 1;
  let numChannels = 1;
  let sampleRate = 24000;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataSize = 0;

  while (offset + 8 <= buffer.byteLength) {
    const chunkId = view.getUint32(offset, false);
    const chunkSize = view.getUint32(offset + 4, true);
    const bodyStart = offset + 8;

    if (chunkId === 0x666d7420 && bodyStart + 16 <= buffer.byteLength) {
      // "fmt "
      audioFormat = view.getUint16(bodyStart, true);
      numChannels = Math.max(1, view.getUint16(bodyStart + 2, true));
      sampleRate = Math.max(8000, view.getUint32(bodyStart + 4, true));
      bitsPerSample = view.getUint16(bodyStart + 14, true);
    } else if (chunkId === 0x64617461) {
      // "data"
      dataOffset = bodyStart;
      dataSize = Math.min(chunkSize, buffer.byteLength - bodyStart);
      break;
    }
    offset = bodyStart + chunkSize + (chunkSize % 2);
  }

  if (dataOffset < 0 || dataSize <= 0) return null;
  const bytesPerSample = bitsPerSample / 8;
  if ((audioFormat !== 1 && audioFormat !== 3) || (bytesPerSample !== 2 && bytesPerSample !== 4)) {
    return null;
  }

  return scanPcmSamplesBounds(
    view,
    dataOffset,
    dataSize,
    audioFormat,
    numChannels,
    sampleRate,
    bytesPerSample
  );
}

/**
 * Gemini 3.8 TTS reader batch sizing:
 * Grabs ~4,600 chars (~760–820 words across 2–3 scrollable pages, ~4.5–5 min of audio,
 * safely inside the 8,192 input / 16,384 audio output token limits) per API request,
 * cutting per-paragraph API calls by ~6x–8x while streaming first audio in <1s.
 */
export const GEMINI_READER_BATCH_CHARS = 4600;
export const GEMINI_READER_SOFT_MIN_CHARS = 3400;
export const GEMINI_FAST_START_CHARS = 1150;

export interface NeuralUtteranceBreak {
  stepIndex: number;
  estFrac: number;
  isParagraph: boolean;
}

export interface NeuralUtteranceStep {
  sIdx: number;
  wIdx: number;
  pageNumber: number;
  pageSentenceIdx: number;
  startFrac: number;
  endFrac: number;
}

export interface NeuralUtteranceSpan {
  endSentenceIdx: number;
  endWordExclusive: number;
  endPageNumber: number;
  endPageSentenceIdx: number;
  totalWeight: number;
  text: string;
  steps: NeuralUtteranceStep[];
  sentenceBreaks?: NeuralUtteranceBreak[];
}

/**
 * Builds an utterance span + unified weighted word timeline across one or many sentences.
 * - "sentence" mode (local QwenTTS): fast single-sentence chunks with short-heading coalescing.
 * - "paragraph_page" mode (Google AI Studio Gemini TTS): groups whole paragraphs or an entire
 *   page (up to maxChars, ~2,400 chars ≈ 2.5–3 min of speech) into a single API request to stay
 *   comfortably under Google AI Studio's 10 RPM limit while preserving word-level highlight sync.
 */
export function buildNeuralUtteranceSpan(
  sentenceList: SpeechSentence[],
  startSIdx: number,
  startWIdx: number,
  maxChars: number,
  mode: "sentence" | "paragraph_page" = "sentence",
  paragraphSoftMin = 1100
): NeuralUtteranceSpan | null {
  let s = startSIdx;
  let w = startWIdx;
  while (s < sentenceList.length && w >= sentenceList[s].words.length) {
    s += 1;
    w = 0;
  }
  const firstSentence = sentenceList[s];
  if (!firstSentence || firstSentence.words.length === 0) return null;

  const safeW = Math.min(Math.max(0, w), firstSentence.words.length - 1);
  const firstEnd = getSpeechChunkEnd(firstSentence, safeW, maxChars);
  const firstText = firstSentence.text.slice(
    firstSentence.words[safeW].charStart,
    firstSentence.words[firstEnd - 1].charEnd
  );

  const rawEntries: Array<{ sIdx: number; wIdx: number; weight: number }> = [];
  for (let i = safeW; i < firstEnd; i++) {
    rawEntries.push({
      sIdx: s,
      wIdx: i,
      weight: estimateWordSpeechWeight(firstSentence.words[i].word),
    });
  }

  let endSentenceIdx = s;
  let endWordExclusive = firstEnd;
  let combinedText = firstText;
  const breakSpecs: Array<{ stepIndex: number; isParagraph: boolean }> = [];

  if (mode === "paragraph_page") {
    // Estimate total remaining text on this page so a <= maxChars page fits in 1 call
    let remainingPageChars = firstText.length;
    for (let k = s + 1; k < sentenceList.length; k++) {
      if (sentenceList[k].words.length > 0) {
        remainingPageChars += sentenceList[k].text.length + 2;
      }
    }
    const wholePageFits = remainingPageChars <= maxChars;

    while (
      endWordExclusive === sentenceList[endSentenceIdx].words.length &&
      endSentenceIdx + 1 < sentenceList.length
    ) {
      const nextIdx = endSentenceIdx + 1;
      const nextSentence = sentenceList[nextIdx];
      if (nextSentence.words.length === 0) {
        endSentenceIdx = nextIdx;
        endWordExclusive = 0;
        continue;
      }

      // If the page is denser than maxChars, break cleanly at a paragraph boundary once >= softMin
      if (
        !wholePageFits &&
        nextSentence.blockBreakBefore &&
        combinedText.length >= paragraphSoftMin
      ) {
        break;
      }

      const nextText = nextSentence.text.trim();
      const separator = nextSentence.blockBreakBefore ? "\n\n" : " ";
      if (combinedText.length + separator.length + nextText.length > maxChars) {
        break;
      }

      const prevTrimmed = combinedText.trim();
      const prevHasPunct = /[.!?。！？]["')\]]*$/.test(prevTrimmed);
      const prevFormatted =
        prevHasPunct || !nextSentence.blockBreakBefore
          ? prevTrimmed
          : `${prevTrimmed.replace(/[,;:—–-]+$/, "")}.`;
      combinedText = `${prevFormatted}${separator}${nextText}`;

      if (rawEntries.length > 0) {
        breakSpecs.push({
          stepIndex: rawEntries.length,
          isParagraph: Boolean(nextSentence.blockBreakBefore),
        });
        if (nextSentence.blockBreakBefore) {
          rawEntries[rawEntries.length - 1].weight += prevHasPunct ? 3.2 : 4.6;
        } else if (!prevHasPunct) {
          rawEntries[rawEntries.length - 1].weight += 2.2;
        }
      }

      for (let j = 0; j < nextSentence.words.length; j++) {
        rawEntries.push({
          sIdx: nextIdx,
          wIdx: j,
          weight: estimateWordSpeechWeight(nextSentence.words[j].word),
        });
      }
      endSentenceIdx = nextIdx;
      endWordExclusive = nextSentence.words.length;
    }
  } else {
    // Local QwenTTS: coalesce up to 2 consecutive short heading lines (< 38 chars)
    let merges = 0;
    while (
      merges < 2 &&
      combinedText.length < 38 &&
      endWordExclusive === sentenceList[endSentenceIdx].words.length &&
      endSentenceIdx + 1 < sentenceList.length &&
      sentenceList[endSentenceIdx + 1].words.length > 0
    ) {
      const nextIdx = endSentenceIdx + 1;
      const nextSentence = sentenceList[nextIdx];
      const remainingBudget = Math.max(95, maxChars - combinedText.length);
      const nextEnd = getSpeechChunkEnd(nextSentence, 0, remainingBudget);
      const nextText = nextSentence.text.slice(
        nextSentence.words[0].charStart,
        nextSentence.words[nextEnd - 1].charEnd
      );
      const prevPunctuated = /[.!?。！？]["')\]]*$/.test(combinedText.trim())
        ? combinedText.trim()
        : `${combinedText.trim().replace(/[,;:—–-]+$/, "")}.`;
      combinedText = `${prevPunctuated} ${nextText}`;

      const lastWord = sentenceList[endSentenceIdx].words[endWordExclusive - 1]?.word || "";
      if (rawEntries.length > 0) {
        breakSpecs.push({
          stepIndex: rawEntries.length,
          isParagraph: Boolean(nextSentence.blockBreakBefore),
        });
        if (!/[.!?。！？]["')\]]*$/.test(lastWord)) {
          rawEntries[rawEntries.length - 1].weight += 3.8;
        }
      }
      for (let j = 0; j < nextEnd; j++) {
        rawEntries.push({
          sIdx: nextIdx,
          wIdx: j,
          weight: estimateWordSpeechWeight(nextSentence.words[j].word),
        });
      }
      endSentenceIdx = nextIdx;
      endWordExclusive = nextEnd;
      merges += 1;
    }
  }

  const totalWeight = rawEntries.reduce((sum, item) => sum + item.weight, 0) || 1;
  let acc = 0;
  const steps: NeuralUtteranceStep[] = rawEntries.map((item) => {
    const startFrac = acc / totalWeight;
    acc += item.weight;
    const endFrac = acc / totalWeight;
    const sent = sentenceList[item.sIdx];
    return {
      sIdx: item.sIdx,
      wIdx: item.wIdx,
      pageNumber: sent?.pageNumber ?? 1,
      pageSentenceIdx: sent?.pageSentenceIndex ?? item.sIdx,
      startFrac,
      endFrac,
    };
  });

  const sentenceBreaks: NeuralUtteranceBreak[] = breakSpecs
    .filter((b) => b.stepIndex > 0 && b.stepIndex < steps.length)
    .map((b) => ({
      stepIndex: b.stepIndex,
      estFrac: steps[b.stepIndex].startFrac,
      isParagraph: b.isParagraph,
    }));

  const endSentObj = sentenceList[endSentenceIdx];
  return {
    endSentenceIdx,
    endWordExclusive,
    endPageNumber: endSentObj?.pageNumber ?? 1,
    endPageSentenceIdx: endSentObj?.pageSentenceIndex ?? endSentenceIdx,
    totalWeight,
    text: combinedText,
    steps,
    sentenceBreaks,
  };
}

/**
 * Find the exact normalized playback fraction [0..1] for a target (pageNumber, pageSentenceIdx, wordIdx)
 * inside an already-synthesized span so clicking words or skipping sentences seeks audio in 0ms
 * instead of making a duplicate TTS API call.
 */
export function findStepSeekFraction(
  steps: readonly NeuralUtteranceStep[],
  pageNumber: number,
  pageSentenceIdx: number,
  wordIdx = 0
): { stepIndex: number; startFrac: number } | null {
  let firstMatchingSentenceIdx = -1;
  for (let i = 0; i < steps.length; i++) {
    const st = steps[i];
    if (st.pageNumber === pageNumber && st.pageSentenceIdx === pageSentenceIdx) {
      if (firstMatchingSentenceIdx < 0) firstMatchingSentenceIdx = i;
      if (st.wIdx === wordIdx) {
        return { stepIndex: i, startFrac: st.startFrac };
      }
      if (st.wIdx > wordIdx) {
        return { stepIndex: i, startFrac: st.startFrac };
      }
    }
  }
  if (firstMatchingSentenceIdx >= 0 && wordIdx === 0) {
    return {
      stepIndex: firstMatchingSentenceIdx,
      startFrac: steps[firstMatchingSentenceIdx].startFrac,
    };
  }
  return null;
}

/**
 * Warps a multi-sentence utterance span's word timeline onto the ACTUAL silence pauses
 * detected in the synthesized WAV waveform using monotonic dynamic programming.
 * This prevents cumulative highlight drift across multi-sentence / multi-paragraph clips
 * (such as Gemini 3.8 TTS) without adding any extra API requests.
 */
export function alignSpanStepsToWavPauses(
  span: NeuralUtteranceSpan,
  wav: WavSpeechBounds | null
): NeuralUtteranceSpan["steps"] {
  const breaks = span.sentenceBreaks;
  if (!wav || !wav.pauses || wav.pauses.length === 0 || !breaks || breaks.length === 0) {
    return span.steps;
  }

  const speechSpan = wav.endSec - wav.startSec;
  if (!Number.isFinite(speechSpan) || speechSpan < 1.2) {
    return span.steps;
  }

  const normPauses = wav.pauses
    .map((p) => {
      const startFrac = Math.max(0.01, Math.min(0.99, (p.startSec - wav.startSec) / speechSpan));
      const endFrac = Math.max(startFrac, Math.min(0.99, (p.endSec - wav.startSec) / speechSpan));
      return {
        startFrac,
        endFrac,
        midFrac: (startFrac + endFrac) * 0.5,
        durationSec: p.durationSec,
      };
    })
    .filter((p) => p.midFrac > 0.015 && p.midFrac < 0.985);

  if (normPauses.length === 0) return span.steps;

  const K = breaks.length;
  const M = normPauses.length;
  const MAX_DIST = 0.22;
  const SKIP_COST = 0.42;

  // dp[i][j] = min cost aligning breaks[0..i-1] using pauses from [0..j-1]
  const dp: number[][] = Array.from({ length: K + 1 }, () => new Array<number>(M + 1).fill(1e9));
  const choice: Array<Array<0 | 1 | 2>> = Array.from({ length: K + 1 }, () =>
    new Array<0 | 1 | 2>(M + 1).fill(0)
  );
  // 0 = skip pause j-1, 1 = skip break i-1, 2 = match break i-1 with pause j-1

  for (let j = 0; j <= M; j++) dp[0][j] = 0;
  for (let i = 1; i <= K; i++) {
    dp[i][0] = i * SKIP_COST;
    choice[i][0] = 1;
  }

  for (let i = 1; i <= K; i++) {
    const brk = breaks[i - 1];
    for (let j = 1; j <= M; j++) {
      // Option 0: ignore pause j-1
      let best = dp[i][j - 1];
      let bestOp: 0 | 1 | 2 = 0;

      // Option 1: leave break i-1 unanchored
      const skipBrkCost = dp[i - 1][j] + SKIP_COST;
      if (skipBrkCost < best) {
        best = skipBrkCost;
        bestOp = 1;
      }

      // Option 2: anchor break i-1 to pause j-1
      const pause = normPauses[j - 1];
      const dist = Math.abs(pause.midFrac - brk.estFrac);
      if (dist <= MAX_DIST) {
        const durBonus = Math.min(0.65, pause.durationSec) * (brk.isParagraph ? 0.55 : 0.22);
        const matchCost = dp[i - 1][j - 1] + dist * 2.4 - durBonus;
        if (matchCost < best) {
          best = matchCost;
          bestOp = 2;
        }
      }

      dp[i][j] = best;
      choice[i][j] = bestOp;
    }
  }

  // Backtrack matched (breakIndex -> pause) anchors
  const matched: Array<{ stepIndex: number; pauseStart: number; pauseEnd: number }> = [];
  let ci = K;
  let cj = M;
  while (ci > 0 && cj > 0) {
    const op = choice[ci][cj];
    if (op === 2) {
      const p = normPauses[cj - 1];
      matched.push({
        stepIndex: breaks[ci - 1].stepIndex,
        pauseStart: p.startFrac,
        pauseEnd: p.endFrac,
      });
      ci -= 1;
      cj -= 1;
    } else if (op === 1) {
      ci -= 1;
    } else {
      cj -= 1;
    }
  }
  matched.reverse();

  if (matched.length === 0) return span.steps;

  // Rebuild step intervals piecewise between real spoken boundaries, holding cleanly across silence gaps
  const out = span.steps.map((st) => ({ ...st }));
  const segments: Array<{
    stepStart: number;
    stepEnd: number;
    timeStart: number;
    timeEnd: number;
  }> = [];

  let prevStep = 0;
  let prevTime = 0;
  for (const anchor of matched) {
    if (anchor.stepIndex > prevStep && anchor.pauseStart > prevTime + 0.002) {
      segments.push({
        stepStart: prevStep,
        stepEnd: anchor.stepIndex,
        timeStart: prevTime,
        timeEnd: anchor.pauseStart,
      });
      prevStep = anchor.stepIndex;
      prevTime = anchor.pauseEnd;
    }
  }
  if (prevStep < out.length) {
    segments.push({
      stepStart: prevStep,
      stepEnd: out.length,
      timeStart: Math.min(prevTime, 0.995),
      timeEnd: 1,
    });
  }

  for (const seg of segments) {
    let segWeight = 0;
    for (let idx = seg.stepStart; idx < seg.stepEnd; idx++) {
      segWeight += Math.max(1e-6, span.steps[idx].endFrac - span.steps[idx].startFrac);
    }
    const timeSpan = Math.max(0.001, seg.timeEnd - seg.timeStart);
    let acc = 0;
    for (let idx = seg.stepStart; idx < seg.stepEnd; idx++) {
      const w = Math.max(1e-6, span.steps[idx].endFrac - span.steps[idx].startFrac);
      const sFrac = seg.timeStart + (acc / segWeight) * timeSpan;
      acc += w;
      const eFrac = seg.timeStart + (acc / segWeight) * timeSpan;
      out[idx].startFrac = sFrac;
      out[idx].endFrac = eFrac;
    }
  }

  return out;
}
