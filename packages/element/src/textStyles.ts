import { mapShownTextToOriginal } from "./textLinks";
import { TEXT_LINK_ICON } from "./textWrapping";

import type { ExcalidrawTextElement, TextStyle, TextStyleRange } from "./types";

/**
 * Bold / italic / underline / strikethrough formatting, and colors, of parts
 * of a text element.
 *
 * All styles are rendered without changing glyph advances (bold = fill plus a
 * thin same-color outline, italic = synthesized oblique, underline and
 * strikethrough = a rule),
 * so text measurement & wrapping stay single-font and unaffected.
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

/** the style bits, and above them the color's id (see `getColorId`) */
type StyleMask = number;

const COLOR_SHIFT = TEXT_STYLES.length;
const STYLE_BITS_MASK = (1 << COLOR_SHIFT) - 1;

/** colors by their id; 0 is none (the text's own color) */
const COLORS: (string | undefined)[] = [undefined];
const COLOR_IDS = new Map<string, number>();

const getColorId = (color: string | null | undefined): number => {
  if (!color) {
    return 0;
  }
  let id = COLOR_IDS.get(color);
  if (id === undefined) {
    id = COLORS.push(color) - 1;
    COLOR_IDS.set(color, id);
  }
  return id;
};

const setMaskColor = (mask: StyleMask, colorId: number): StyleMask =>
  (mask & STYLE_BITS_MASK) | (colorId << COLOR_SHIFT);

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
};

const maskToFlags = (mask: StyleMask): TextStyleFlags => ({
  bold: !!(mask & STYLE_BITS.bold),
  italic: !!(mask & STYLE_BITS.italic),
  underline: !!(mask & STYLE_BITS.underline),
  strikethrough: !!(mask & STYLE_BITS.strikethrough),
  ...(getMaskColor(mask) ? { color: getMaskColor(mask) } : null),
});

export const textStyleFlagsToMask = (
  flags: Partial<TextStyleFlags> | null | undefined,
): StyleMask =>
  (flags?.bold ? STYLE_BITS.bold : 0) |
  (flags?.italic ? STYLE_BITS.italic : 0) |
  (flags?.underline ? STYLE_BITS.underline : 0) |
  (flags?.strikethrough ? STYLE_BITS.strikethrough : 0) |
  (getColorId(flags?.color) << COLOR_SHIFT);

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
      // (ranges only overlap in untrusted data: the last color wins)
      mask[i] =
        bits >>> COLOR_SHIFT
          ? (mask[i] & STYLE_BITS_MASK) | bits
          : mask[i] | bits;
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
          ...(getMaskColor(bits) ? { color: getMaskColor(bits) } : null),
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

/**
 * Colors [start, end), or gives it the text's own color back (`null`).
 */
export const setTextColor = (
  ranges: readonly TextStyleRange[] | null | undefined,
  start: number,
  end: number,
  color: string | null,
  length: number,
): TextStyleRange[] | undefined => {
  const mask = toMask(ranges, length);
  const colorId = getColorId(color);
  for (let i = Math.max(0, start); i < Math.min(end, length); i++) {
    mask[i] = setMaskColor(mask[i], colorId);
  }
  return toField(fromMask(mask));
};

/**
 * The color [start, end) has: `undefined` if it's the text's own, `null` if
 * there are several.
 */
export const getTextColor = (
  ranges: readonly TextStyleRange[] | null | undefined,
  start: number,
  end: number,
): string | null | undefined => {
  const mask = toMask(ranges, end);
  const color = getMaskColor(mask[start] ?? 0);
  for (let i = start + 1; i < end; i++) {
    if (getMaskColor(mask[i]) !== color) {
      return null;
    }
  }
  return color;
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
      // (in the color of the address)
      const colorMask =
        runMask === -1 ? 0 : setMaskColor(0, runMask >>> COLOR_SHIFT);
      runs.push({ text: char, ...maskToFlags(colorMask), href: link.href });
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

/** splits (unwrapped) text into runs of the same style */
export const getStyledRuns = (
  text: string,
  ranges: readonly TextStyleRange[] | null | undefined,
): StyledRun[] => {
  const mask = toMask(ranges, text.length);
  const runs: StyledRun[] = [];
  let start = 0;

  for (let i = 1; i <= text.length; i++) {
    if (i === text.length || mask[i] !== mask[start]) {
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
