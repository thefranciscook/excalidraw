import { hasRTLChars } from "@excalidraw/common";

import { mapShownTextToOriginal } from "./textLinks";
import { TEXT_LINK_ICON } from "./textWrapping";

import type { TextScales } from "./textMeasurements";
import type { ExcalidrawTextElement, TextStyle, TextStyleRange } from "./types";

/**
 * Bold / italic / underline / strikethrough formatting, colors and sizes of
 * parts of a text element.
 *
 * All but the sizes are rendered without changing glyph advances (bold = fill plus a
 * thin same-color outline, italic = synthesized oblique, underline and
 * strikethrough = a rule),
 * so text measurement & wrapping stay single-font and unaffected. Sizes are
 * relative to the text's own (which a sticky note fits to its text); see
 * `textLayout.ts` for how such a text is laid out.
 */

/** bold outline width, relative to the font size */
export const BOLD_STROKE_RATIO = 0.04;

export const TEXT_STYLES: readonly TextStyle[] = [
  "bold",
  "italic",
  "underline",
  "strikethrough",
];

const STYLE_BITS: Record<TextStyle, number> = {
  bold: 1,
  italic: 2,
  underline: 4,
  strikethrough: 8,
};

/**
 * The style bits; above them the scale, in thousandths (0: none); and above
 * that the color's id (see `getColorBits`). 31 bits, so it's never negative.
 */
type StyleMask = number;

const SCALE_SHIFT = TEXT_STYLES.length;
const SCALE_BITS = 13;
const COLOR_SHIFT = SCALE_SHIFT + SCALE_BITS;
const COLOR_BITS = 14;
const STYLE_FIELD = (1 << SCALE_SHIFT) - 1;
const SCALE_FIELD = ((1 << SCALE_BITS) - 1) << SCALE_SHIFT;
const COLOR_FIELD = ((1 << COLOR_BITS) - 1) << COLOR_SHIFT;

/** (what fits the mask) */
export const MIN_TEXT_SCALE = 0.1;
export const MAX_TEXT_SCALE = 8;

/** a valid size of a part of a text; `undefined` for the text's own */
export const normalizeTextScale = (scale: unknown): number | undefined => {
  if (typeof scale !== "number" || !Number.isFinite(scale) || scale <= 0) {
    return undefined;
  }
  const normalized =
    Math.round(
      Math.min(MAX_TEXT_SCALE, Math.max(MIN_TEXT_SCALE, scale)) * 1000,
    ) / 1000;
  return normalized === 1 ? undefined : normalized;
};

const getScaleBits = (scale: number | null | undefined): StyleMask =>
  Math.round((normalizeTextScale(scale) ?? 0) * 1000) << SCALE_SHIFT;

const getMaskScale = (mask: StyleMask) =>
  (mask & SCALE_FIELD) >>> SCALE_SHIFT
    ? ((mask & SCALE_FIELD) >>> SCALE_SHIFT) / 1000
    : undefined;

/** colors by their id; 0 is none (the text's own color) */
const COLORS: (string | undefined)[] = [undefined];
const COLOR_IDS = new Map<string, number>();

const getColorBits = (color: string | null | undefined): StyleMask => {
  if (!color) {
    return 0;
  }
  let id = COLOR_IDS.get(color);
  if (id === undefined) {
    if (COLORS.length > COLOR_FIELD >>> COLOR_SHIFT) {
      // (more colors than any board has)
      return 0;
    }
    id = COLORS.push(color) - 1;
    COLOR_IDS.set(color, id);
  }
  return id << COLOR_SHIFT;
};

const getMaskColor = (mask: StyleMask) => COLORS[mask >>> COLOR_SHIFT];

/** hex, named and rgb() / hsl() colors */
const COLOR_REGEX =
  /^(?:#[\da-f]{3,8}|[a-z]{3,30}|(?:rgb|hsl)a?\([\d\s.,%/]{5,40}\))$/i;

export const isTextColor = (color: unknown): color is string =>
  typeof color === "string" && COLOR_REGEX.test(color);

export type TextStyleFlags = {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strikethrough: boolean;
  /** absent if it's the text's own */
  color?: string;
  /** relative to the text's own; absent if it's that */
  scale?: number;
};

const getMaskValues = (mask: StyleMask) => {
  const color = getMaskColor(mask);
  const scale = getMaskScale(mask);
  return { ...(color ? { color } : null), ...(scale ? { scale } : null) };
};

const maskToFlags = (mask: StyleMask): TextStyleFlags => ({
  bold: !!(mask & STYLE_BITS.bold),
  italic: !!(mask & STYLE_BITS.italic),
  underline: !!(mask & STYLE_BITS.underline),
  strikethrough: !!(mask & STYLE_BITS.strikethrough),
  ...getMaskValues(mask),
});

export const textStyleFlagsToMask = (
  flags: Partial<TextStyleFlags> | null | undefined,
): StyleMask =>
  (flags?.bold ? STYLE_BITS.bold : 0) |
  (flags?.italic ? STYLE_BITS.italic : 0) |
  (flags?.underline ? STYLE_BITS.underline : 0) |
  (flags?.strikethrough ? STYLE_BITS.strikethrough : 0) |
  getScaleBits(flags?.scale) |
  getColorBits(flags?.color);

const rangeToMask = (range: TextStyleRange): StyleMask =>
  textStyleFlagsToMask(range);

const toMask = (
  ranges: readonly TextStyleRange[] | null | undefined,
  length: number,
): Uint32Array => {
  const mask = new Uint32Array(length);
  for (const range of ranges ?? []) {
    const bits = rangeToMask(range);
    const end = Math.min(range.end, length);
    for (let i = Math.max(0, range.start); i < end; i++) {
      // (ranges only overlap in untrusted data: the last color and size win)
      mask[i] =
        (mask[i] & STYLE_FIELD) |
        (bits & SCALE_FIELD ? 0 : mask[i] & SCALE_FIELD) |
        (bits & COLOR_FIELD ? 0 : mask[i] & COLOR_FIELD) |
        bits;
    }
  }
  return mask;
};

const fromMask = (mask: ArrayLike<number>): TextStyleRange[] => {
  const ranges: TextStyleRange[] = [];
  let start = 0;

  for (let i = 1; i <= mask.length; i++) {
    if (i === mask.length || mask[i] !== mask[start]) {
      const bits = mask[start];
      if (bits) {
        ranges.push({
          start,
          end: i,
          ...(bits & STYLE_BITS.bold ? { bold: true } : null),
          ...(bits & STYLE_BITS.italic ? { italic: true } : null),
          ...(bits & STYLE_BITS.underline ? { underline: true } : null),
          ...(bits & STYLE_BITS.strikethrough ? { strikethrough: true } : null),
          ...getMaskValues(bits),
        });
      }
      start = i;
    }
  }

  return ranges;
};

/** returns `undefined` when there's no formatting, so the field is omitted */
const toField = (ranges: TextStyleRange[]) =>
  ranges.length ? ranges : undefined;

/**
 * Sanitizes (possibly untrusted) style ranges against a text length.
 */
export const normalizeTextStyles = (
  value: unknown,
  length: number,
): TextStyleRange[] | undefined => {
  if (!Array.isArray(value) || !length) {
    return undefined;
  }

  const valid = value
    .filter(
      (range): range is TextStyleRange =>
        !!range &&
        typeof range === "object" &&
        Number.isInteger(range.start) &&
        Number.isInteger(range.end) &&
        range.end > range.start &&
        range.end > 0 &&
        range.start < length,
    )
    .map((range) =>
      range.color === undefined || isTextColor(range.color)
        ? range
        : { ...range, color: undefined },
    );

  return toField(fromMask(toMask(valid, length)));
};

export const hasTextStyles = (
  element: Pick<ExcalidrawTextElement, "textStyles">,
) => !!element.textStyles?.length;

/** style flags of the character at `index` */
export const getTextStyleAt = (
  ranges: readonly TextStyleRange[] | null | undefined,
  index: number,
): TextStyleFlags => {
  // (normalized ranges don't overlap)
  const range = ranges?.find(({ start, end }) => start <= index && index < end);
  return maskToFlags(range ? rangeToMask(range) : 0);
};

/** whether every character within [start, end) has the style */
export const isRangeStyled = (
  ranges: readonly TextStyleRange[] | null | undefined,
  start: number,
  end: number,
  style: TextStyle,
): boolean => {
  if (end <= start) {
    return false;
  }
  const mask = toMask(ranges, end);
  for (let i = start; i < end; i++) {
    if (!(mask[i] & STYLE_BITS[style])) {
      return false;
    }
  }
  return true;
};

/** sets or clears a style for [start, end) */
export const setTextStyle = (
  ranges: readonly TextStyleRange[] | null | undefined,
  start: number,
  end: number,
  style: TextStyle,
  enabled: boolean,
  length: number,
): TextStyleRange[] | undefined => {
  const mask = toMask(ranges, length);
  const bit = STYLE_BITS[style];
  for (let i = Math.max(0, start); i < Math.min(end, length); i++) {
    mask[i] = enabled ? mask[i] | bit : mask[i] & ~bit;
  }
  return toField(fromMask(mask));
};

/**
 * Removes the style from [start, end) when the whole range has it already,
 * applies it to the whole range otherwise.
 */
export const toggleTextStyle = (
  ranges: readonly TextStyleRange[] | null | undefined,
  start: number,
  end: number,
  style: TextStyle,
  length: number,
): TextStyleRange[] | undefined =>
  setTextStyle(
    ranges,
    start,
    end,
    style,
    !isRangeStyled(ranges, start, end, style),
    length,
  );

/** sets the bits of a field for [start, end) */
const setMaskField = (
  ranges: readonly TextStyleRange[] | null | undefined,
  start: number,
  end: number,
  field: StyleMask,
  bits: StyleMask,
  length: number,
): TextStyleRange[] | undefined => {
  const mask = toMask(ranges, length);
  for (let i = Math.max(0, start); i < Math.min(end, length); i++) {
    mask[i] = (mask[i] & ~field) | bits;
  }
  return toField(fromMask(mask));
};

/** the bits of a field that [start, end) has, `null` if it has several */
const getMaskField = (
  ranges: readonly TextStyleRange[] | null | undefined,
  start: number,
  end: number,
  field: StyleMask,
): StyleMask | null => {
  const mask = toMask(ranges, end);
  const bits = (mask[start] ?? 0) & field;
  for (let i = start + 1; i < end; i++) {
    if ((mask[i] & field) !== bits) {
      return null;
    }
  }
  return bits;
};

/**
 * Colors [start, end), or gives it the text's own color back (`null`).
 */
export const setTextColor = (
  ranges: readonly TextStyleRange[] | null | undefined,
  start: number,
  end: number,
  color: string | null,
  length: number,
): TextStyleRange[] | undefined =>
  setMaskField(ranges, start, end, COLOR_FIELD, getColorBits(color), length);

/**
 * The color [start, end) has: `undefined` if it's the text's own, `null` if
 * there are several.
 */
export const getTextColor = (
  ranges: readonly TextStyleRange[] | null | undefined,
  start: number,
  end: number,
): string | null | undefined => {
  const bits = getMaskField(ranges, start, end, COLOR_FIELD);
  return bits === null ? null : getMaskColor(bits);
};

/** sizes [start, end), relative to the text's own size (1) */
export const setTextScale = (
  ranges: readonly TextStyleRange[] | null | undefined,
  start: number,
  end: number,
  scale: number,
  length: number,
): TextStyleRange[] | undefined =>
  setMaskField(ranges, start, end, SCALE_FIELD, getScaleBits(scale), length);

/**
 * The size of [start, end), relative to the text's own, `null` if there are
 * several.
 */
export const getTextScale = (
  ranges: readonly TextStyleRange[] | null | undefined,
  start: number,
  end: number,
): number | null => {
  const bits = getMaskField(ranges, start, end, SCALE_FIELD);
  return bits === null ? null : getMaskScale(bits) ?? 1;
};

/**
 * The sizes of a text's characters, `null` if they're all of its own.
 * (Bidirectional text only comes in one size: it's laid out as a whole.)
 */
export const getTextScales = (
  ranges: readonly TextStyleRange[] | null | undefined,
  originalText: string,
): TextScales | null => {
  if (!ranges?.some(({ scale }) => scale) || hasRTLChars(originalText)) {
    return null;
  }
  return Float64Array.from(
    toMask(ranges, originalText.length),
    (mask) => getMaskScale(mask) ?? 1,
  );
};

/**
 * The update that has a text use its own color throughout (to go with one of
 * that color), if parts of it have others.
 */
export const getTextColorsReset = (
  element: Pick<ExcalidrawTextElement, "textStyles" | "originalText">,
): Pick<ExcalidrawTextElement, "textStyles"> | null => {
  const { textStyles, originalText } = element;
  const { length } = originalText;
  return textStyles?.some(({ color }) => color)
    ? // an empty array clears it (`undefined` is no update)
      { textStyles: setTextColor(textStyles, 0, length, null, length) ?? [] }
    : null;
};

export type TextEdit = {
  start: number;
  deleteCount: number;
  insertCount: number;
};

/**
 * Finds the single changed span between two texts.
 *
 * @param caretAfter caret position after the edit, used to disambiguate
 *  repeated characters (i.e. typing "a" after "aa")
 */
export const diffTextEdit = (
  prev: string,
  next: string,
  caretAfter?: number,
): TextEdit | null => {
  if (prev === next) {
    return null;
  }

  const minLength = Math.min(prev.length, next.length);

  let prefix = 0;
  while (prefix < minLength && prev[prefix] === next[prefix]) {
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < minLength &&
    prev[prev.length - 1 - suffix] === next[next.length - 1 - suffix]
  ) {
    suffix++;
  }

  if (
    caretAfter !== undefined &&
    caretAfter >= 0 &&
    caretAfter <= next.length
  ) {
    // the edit ends at the caret: the text after it is untouched, and
    // the common suffix takes precedence over the prefix
    suffix = Math.min(suffix, next.length - caretAfter, minLength);
    prefix = Math.min(prefix, minLength - suffix);
  } else {
    // prefer an edit as late as possible (i.e. typing at the end)
    prefix = Math.min(prefix, minLength);
    suffix = Math.min(suffix, minLength - prefix);
  }

  return {
    start: prefix,
    deleteCount: prev.length - prefix - suffix,
    insertCount: next.length - prefix - suffix,
  };
};

/**
 * Remaps style ranges after a text edit. Inserted text takes the style of the
 * first replaced character, or the preceding one (i.e. typing after a bold
 * word continues bold), unless `insertStyle` is passed.
 */
export const spliceTextStyles = (
  ranges: readonly TextStyleRange[] | null | undefined,
  prevLength: number,
  edit: TextEdit,
  insertStyle?: Partial<TextStyleFlags> | null,
): TextStyleRange[] | undefined => {
  if (!ranges?.length && !insertStyle) {
    return undefined;
  }

  const { start, deleteCount, insertCount } = edit;
  const mask = toMask(ranges, prevLength);

  let insertMask: StyleMask;
  if (insertStyle) {
    insertMask = textStyleFlagsToMask(insertStyle);
  } else if (deleteCount > 0) {
    insertMask = mask[start] ?? 0;
  } else if (start > 0) {
    insertMask = mask[start - 1];
  } else {
    insertMask = mask[0] ?? 0;
  }

  const next = new Uint32Array(prevLength - deleteCount + insertCount);
  next.set(mask.subarray(0, start), 0);
  next.fill(insertMask, start, start + insertCount);
  next.set(mask.subarray(start + deleteCount), start + insertCount);

  return toField(fromMask(next));
};

/** max cells of the LCS table, above which a plain splice is used */
const MAX_ALIGNMENT_CELLS = 250_000;

/**
 * Aligns `deleted` with `inserted` (longest common subsequence), returning
 * for each inserted character the index of its matching deleted character,
 * or -1 for new characters.
 */
const alignReplacedText = (deleted: string, inserted: string): Int32Array => {
  const rows = deleted.length + 1;
  const cols = inserted.length + 1;
  const table = new Uint32Array(rows * cols);

  for (let i = deleted.length - 1; i >= 0; i--) {
    for (let j = inserted.length - 1; j >= 0; j--) {
      table[i * cols + j] =
        deleted[i] === inserted[j]
          ? table[(i + 1) * cols + j + 1] + 1
          : Math.max(table[(i + 1) * cols + j], table[i * cols + j + 1]);
    }
  }

  const matches = new Int32Array(inserted.length).fill(-1);
  let i = 0;
  let j = 0;
  while (i < deleted.length && j < inserted.length) {
    if (deleted[i] === inserted[j]) {
      matches[j++] = i++;
    } else if (table[(i + 1) * cols + j] >= table[i * cols + j + 1]) {
      i++;
    } else {
      j++;
    }
  }

  return matches;
};

/**
 * Remaps styles from `prevText` to `nextText`, keeping the formatting of
 * characters that survived the edit, even within the changed span (i.e.
 * indenting or bulleting several lines at once).
 *
 * @param caretAfter caret position after the edit (disambiguates repeated
 *  characters)
 * @param insertStyle style for newly typed characters (i.e. after toggling
 *  bold with a collapsed caret), inherited from the neighbours otherwise
 */
export const remapTextStyles = (
  ranges: readonly TextStyleRange[] | null | undefined,
  prevText: string,
  nextText: string,
  caretAfter?: number,
  insertStyle?: Partial<TextStyleFlags> | null,
): TextStyleRange[] | undefined => {
  if (!ranges?.length && !insertStyle) {
    return undefined;
  }

  const edit = diffTextEdit(prevText, nextText, caretAfter);
  if (!edit) {
    return ranges?.length ? [...ranges] : undefined;
  }

  const { start, deleteCount, insertCount } = edit;

  // a line started after one of another size (a heading) isn't of that size,
  // nor is an empty one between them
  if (
    !insertStyle &&
    !deleteCount &&
    start > 0 &&
    ranges?.some(({ scale }) => scale)
  ) {
    const isLineEnd = start === prevText.length || prevText[start] === "\n";
    if (prevText[start - 1] === "\n") {
      insertStyle = {
        ...getTextStyleAt(ranges, start - 1),
        scale: isLineEnd ? undefined : getTextStyleAt(ranges, start).scale,
      };
    } else if (
      isLineEnd &&
      /^\n\s+$/.test(nextText.slice(start, start + insertCount))
    ) {
      return setTextScale(
        spliceTextStyles(ranges, prevText.length, edit),
        start + 1,
        start + insertCount,
        1,
        nextText.length,
      );
    }
  }

  if (
    !deleteCount ||
    !insertCount ||
    (deleteCount + 1) * (insertCount + 1) > MAX_ALIGNMENT_CELLS
  ) {
    return spliceTextStyles(
      ranges,
      prevText.length,
      edit,
      insertCount ? insertStyle : null,
    );
  }

  const prevMask = toMask(ranges, prevText.length);
  const matches = alignReplacedText(
    prevText.slice(start, start + deleteCount),
    nextText.slice(start, start + insertCount),
  );
  const insertMask = insertStyle ? textStyleFlagsToMask(insertStyle) : null;

  const next = new Uint32Array(nextText.length);
  next.set(prevMask.subarray(0, start), 0);
  next.set(prevMask.subarray(start + deleteCount), start + insertCount);

  for (let k = 0; k < insertCount; k++) {
    const match = matches[k];
    if (match !== -1) {
      next[start + k] = prevMask[start + match];
    } else if (insertMask !== null) {
      next[start + k] = insertMask;
    } else if (k === 0) {
      // typing over a selection takes the style of its first character
      next[start] = prevMask[start];
    } else {
      next[start + k] = next[start + k - 1];
    }
  }

  return toField(fromMask(next));
};

// -----------------------------------------------------------------------------
// layout
// -----------------------------------------------------------------------------

export type StyledRun = TextStyleFlags & {
  text: string;
  /** the address this run (an icon, see `textLinkIcons.ts`) opens */
  href?: string;
};

/** runs of each line of `element.text` (the wrapped text) */
export type StyledLines = StyledRun[][];

const styledLinesCache = new WeakMap<
  ExcalidrawTextElement,
  Pick<ExcalidrawTextElement, "text" | "originalText" | "textStyles"> & {
    lines: StyledLines;
  }
>();

/**
 * Splits `element.text` into lines of styled runs, the icons after addresses
 * being runs of their own. Returns `null` when the element has neither
 * formatting nor such icons (render as plain text).
 */
export const getStyledLines = (
  element: ExcalidrawTextElement,
): StyledLines | null => {
  const { text, originalText, textStyles } = element;

  if (!textStyles?.length && !text.includes(TEXT_LINK_ICON)) {
    return null;
  }

  const cached = styledLinesCache.get(element);
  if (
    cached?.text === text &&
    cached.originalText === originalText &&
    cached.textStyles === textStyles
  ) {
    return cached.lines;
  }

  const mask = toMask(textStyles, originalText.length);
  if (hasRTLChars(originalText)) {
    // (see `getTextScales`)
    mask.forEach((bits, index) => (mask[index] = bits & ~SCALE_FIELD));
  }
  const { map, icons } = mapShownTextToOriginal(text, originalText);
  const iconLinks = new Map(icons.map(({ index, link }) => [index, link]));

  const lines: StyledLines = [];
  let runs: StyledRun[] = [];
  let runText = "";
  let runMask = -1;

  const flush = () => {
    if (runText) {
      runs.push({ text: runText, ...maskToFlags(runMask) });
    }
    runText = "";
  };

  for (let i = 0; i < text.length; i++) {
    const char = text[i];

    if (char === "\n") {
      flush();
      lines.push(runs);
      runs = [];
      runMask = -1;
      continue;
    }

    const link = iconLinks.get(i);
    if (link) {
      flush();
      // (of the color and size of the address)
      const iconMask = runMask === -1 ? 0 : runMask & ~STYLE_FIELD;
      runs.push({ text: char, ...maskToFlags(iconMask), href: link.href });
      runMask = -1;
      continue;
    }

    const charMask = map[i] === -1 ? 0 : mask[map[i]];

    if (charMask !== runMask) {
      flush();
      runMask = charMask;
    }

    runText += char;
  }

  flush();
  lines.push(runs);

  styledLinesCache.set(element, { text, originalText, textStyles, lines });

  return lines;
};

/** splits (unwrapped) text, or a part of it, into runs of the same style */
export const getStyledRuns = (
  text: string,
  ranges: readonly TextStyleRange[] | null | undefined,
  part: { start: number; end: number } = { start: 0, end: text.length },
): StyledRun[] => {
  const mask = toMask(ranges, text.length);
  const runs: StyledRun[] = [];
  let { start } = part;

  for (let i = start + 1; i <= part.end; i++) {
    if (i === part.end || mask[i] !== mask[start]) {
      runs.push({ text: text.slice(start, i), ...maskToFlags(mask[start]) });
      start = i;
    }
  }

  return runs;
};

/**
 * whether a line has any formatting, or icons after addresses (otherwise
 * render it as plain text)
 */
export const isStyledLine = (runs: readonly StyledRun[]) =>
  runs.some(
    (run) =>
      run.bold ||
      run.italic ||
      run.underline ||
      run.strikethrough ||
      run.color !== undefined ||
      run.scale !== undefined ||
      run.href !== undefined,
  );

/** underline position (below the alphabetic baseline) & thickness */
export const getUnderlineMetrics = (fontSize: number) => ({
  offset: fontSize * 0.12,
  thickness: Math.max(1, fontSize / 16),
});

/** strikethrough position (above the alphabetic baseline) & thickness */
export const getStrikethroughMetrics = (fontSize: number) => ({
  offset: fontSize * 0.28,
  thickness: Math.max(1, fontSize / 16),
});

// -----------------------------------------------------------------------------
// markdown
// -----------------------------------------------------------------------------

/**
 * `~~text~~` (GitHub Flavored Markdown strikethrough): on one line, the text
 * not starting or ending with whitespace or a tilde, nor holding a `~~`
 */
const MARKDOWN_STRIKETHROUGH_REGEX =
  /~~([^\s~](?:(?:[^~\n]|~(?!~))*[^\s~])?)~~/g;

/**
 * Turns markdown strikethrough (`~~text~~`) into formatting: returns the text
 * without the markers, and the ranges (offsets in the returned text) that
 * were between them. A longer run of tildes (`~~~`) isn't a marker.
 */
export const parseMarkdownStrikethrough = (
  text: string,
): { text: string; ranges: { start: number; end: number }[] } => {
  if (!text.includes("~~")) {
    return { text, ranges: [] };
  }

  const ranges: { start: number; end: number }[] = [];
  let out = "";
  let last = 0;

  for (const match of text.matchAll(MARKDOWN_STRIKETHROUGH_REGEX)) {
    const index = match.index!;
    const end = index + match[0].length;
    if (text[index - 1] === "~" || text[end] === "~") {
      continue;
    }
    out += text.slice(last, index);
    ranges.push({ start: out.length, end: out.length + match[1].length });
    out += match[1];
    last = end;
  }

  return ranges.length
    ? { text: out + text.slice(last), ranges }
    : { text, ranges };
};

/**
 * Applies markdown strikethrough (`~~text~~`) of a text: the text without the
 * markers, and its formatting, kept on the same characters and struck through
 * between the markers.
 */
export const applyMarkdownStrikethrough = (
  text: string,
  ranges: readonly TextStyleRange[] | null | undefined,
): { text: string; textStyles: TextStyleRange[] | undefined } => {
  const parsed = parseMarkdownStrikethrough(text);
  let textStyles = parsed.ranges.length
    ? remapTextStyles(ranges, text, parsed.text)
    : ranges?.length
    ? [...ranges]
    : undefined;
  for (const { start, end } of parsed.ranges) {
    textStyles = setTextStyle(
      textStyles,
      start,
      end,
      "strikethrough",
      true,
      parsed.text.length,
    );
  }
  return { text: parsed.text, textStyles };
};
