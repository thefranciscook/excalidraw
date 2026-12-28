import { charWidth, getLineWidth } from "./textMeasurements";
import { INDENT_PREFIX_REGEX, TEXT_LINK_ICON, wrapText } from "./textWrapping";

import { getTextScales } from "./textStyles";

import type { RenderEnvironment } from "./renderEnvironment";
import type { TextScales } from "./textMeasurements";
import type { ExcalidrawTextElement, FontString } from "./types";

/**
 * Web addresses in texts: a long one shows only its start, and each one is
 * followed by an icon that opens it.
 *
 * Only the shown text (`text`) is shortened. `originalText` always holds the
 * whole address: it's what's edited, copied and searched. While a text is
 * being edited, its addresses show in full (see `setTextLinksExpanded`).
 */

/** An address longer than this is shortened... */
const MAX_SHOWN = 36;
/** ...to this many characters (without its `https://www.`), plus the "…" */
const SHOWN = 23;
/** An address isn't cut shorter than this to fit on a narrow line */
const MIN_SHOWN = 10;

export const TEXT_LINK_ELLIPSIS = "…";

const MAYBE_LINK_REGEX = /https?:\/\/|www\./i;
const LINK_REGEX = new RegExp(
  `(?:https?://|www\\.)[^\\s<>"\`${TEXT_LINK_ICON}]+`,
  "gi",
);
/** what an address can't come right after (`me@www.example.com`) */
const NOT_BEFORE_LINK_REGEX = /[\p{L}\p{N}_@./-]$/u;
const LINK_PREFIX_REGEX = /^(?:https?:\/\/)?(?:www\.)?/i;

const CLOSING_BRACKETS: Record<string, string> = {
  ")": "(",
  "]": "[",
  "}": "{",
};

export type TextLink = {
  /** `originalText` offsets of the address */
  start: number;
  /** exclusive */
  end: number;
  href: string;
};

/** The address to open, or null for anything but a web page */
const getHref = (address: string): string | null => {
  try {
    const url = new URL(
      /^www\./i.test(address) ? `https://${address}` : address,
    );
    return /^https?:$/.test(url.protocol) && url.hostname ? url.href : null;
  } catch {
    return null;
  }
};

/** Drops the punctuation after an address that belongs to the sentence */
const trimAddress = (address: string) => {
  let end = address.length;
  while (end > 0) {
    const char = address[end - 1];
    const opening = CLOSING_BRACKETS[char];
    if (opening) {
      const inside = address.slice(0, end);
      if (inside.split(opening).length >= inside.split(char).length) {
        break;
      }
    } else if (!/[.,;:!?'*~…]/.test(char)) {
      break;
    }
    end--;
  }
  return address.slice(0, end);
};

export const findTextLinks = (originalText: string): TextLink[] => {
  if (!MAYBE_LINK_REGEX.test(originalText)) {
    return [];
  }
  const links: TextLink[] = [];
  for (const match of originalText.matchAll(LINK_REGEX)) {
    if (
      NOT_BEFORE_LINK_REGEX.test(
        originalText.slice(Math.max(0, match.index! - 2), match.index),
      )
    ) {
      continue;
    }
    const address = trimAddress(match[0]);
    const href = getHref(address);
    if (href) {
      const start = match.index!;
      links.push({ start, end: start + address.length, href });
    }
  }
  return links;
};

export const hasTextLinks = (originalText: string) =>
  findTextLinks(originalText).length > 0;

/** The part of an address that a shortened one leaves out at its start */
export const getTextLinkPrefix = (address: string) =>
  address.match(LINK_PREFIX_REGEX)![0];

/**
 * The text as it shows: long addresses, and those that don't fit on a line of
 * `maxWidth`, are cut, and each is followed by the icon that opens it.
 */
export const shortenTextLinks = (
  originalText: string,
  font: FontString,
  maxWidth: number = Infinity,
  env?: RenderEnvironment,
  scales?: TextScales | null,
): string => {
  const links = findTextLinks(originalText);
  if (!links.length) {
    return originalText;
  }

  let shown = "";
  let last = 0;
  for (const { start, end } of links) {
    const address = originalText.slice(start, end);
    const lineStart = originalText.lastIndexOf("\n", start - 1) + 1;
    // wrapped lines of a list item or an indented line start below its text
    const indent = originalText
      .slice(lineStart, end)
      .match(INDENT_PREFIX_REGEX)?.[0];
    const lineWidth = maxWidth - (indent ? getLineWidth(indent, font, env) : 0);
    const iconWidth = charWidth.calculate(TEXT_LINK_ICON, font, env);
    const fits = (text: string) =>
      lineWidth === Infinity ||
      (getLineWidth(text, font, env) + iconWidth) * (scales?.[start] || 1) <=
        lineWidth;

    let label = address;
    if (address.length > MAX_SHOWN || !fits(address)) {
      const rest = address.slice(getTextLinkPrefix(address).length) || address;
      label = rest;
      if (rest.length > SHOWN || (rest.length > MIN_SHOWN && !fits(rest))) {
        const cut = (length: number) =>
          // (not within a surrogate pair)
          rest.slice(0, length).replace(/[\uD800-\uDBFF]$/, "") +
          TEXT_LINK_ELLIPSIS;
        let length = Math.min(SHOWN, rest.length - 1);
        while (length > MIN_SHOWN && !fits(cut(length))) {
          length--;
        }
        label = cut(length);
      }
    }

    shown += originalText.slice(last, start) + label;
    if (originalText[end] !== TEXT_LINK_ICON) {
      shown += TEXT_LINK_ICON;
    }
    last = end;
  }

  return shown + originalText.slice(last);
};

/**
 * Maps each character of a shown `text` to its `originalText` offset, or -1
 * for characters inserted by wrapping (soft line breaks, list hanging
 * indents). Whitespace trimmed at soft breaks is skipped, and so are the
 * parts of addresses that don't show: the "…" maps to the first one of them.
 *
 * Also returns where in `text` the icons are that open the addresses (each
 * maps to the last character of its address).
 */
export const mapShownTextToOriginal = (
  text: string,
  originalText: string,
): { map: Int32Array; icons: { index: number; link: TextLink }[] } => {
  const map = new Int32Array(text.length);
  const icons: { index: number; link: TextLink }[] = [];
  const links = findTextLinks(originalText);
  let linkIndex = 0;
  let j = 0;

  const isTrimmableWhitespace = (char: string) => char === " " || char === "\t";

  for (let i = 0; i < text.length; i++) {
    const char = text[i];

    if (char === "\n") {
      // whitespace trimmed before a soft break
      while (
        j < originalText.length &&
        originalText[j] !== "\n" &&
        isTrimmableWhitespace(originalText[j])
      ) {
        j++;
      }
    }

    while (linkIndex < links.length && j > links[linkIndex].end) {
      linkIndex++;
    }
    const link = links[linkIndex];

    if (link && char !== "\n" && !isTrimmableWhitespace(char)) {
      if (j === link.start) {
        const prefix = getTextLinkPrefix(originalText.slice(j, link.end));
        // (may be wrapped within, in a text that shows it in full)
        const shown = text
          .slice(i, i + prefix.length * 2)
          .replace(/\s/g, "")
          .slice(0, prefix.length);
        if (shown !== prefix) {
          j += prefix.length;
        }
      }
      if (
        char === TEXT_LINK_ELLIPSIS &&
        j > link.start &&
        j < link.end &&
        originalText[j] !== char
      ) {
        map[i] = j;
        j = link.end;
        continue;
      }
      if (char === TEXT_LINK_ICON && j === link.end) {
        icons.push({ index: i, link });
        linkIndex++;
        if (originalText[j] !== char) {
          map[i] = j - 1;
          continue;
        }
      }
    }

    if (j < originalText.length && originalText[j] === char) {
      map[i] = j++;
    } else if (char === "\n" || isTrimmableWhitespace(char)) {
      // soft line break or hanging indent inserted by wrapping
      map[i] = -1;
    } else if (j < originalText.length) {
      // differs (i.e. unicode normalization), assume a substitution so that
      // the rest of the text stays aligned
      map[i] = j++;
    } else {
      map[i] = -1;
    }
  }

  return { map, icons };
};

/** the sizes of the characters of a shown `text` */
export const mapTextScales = (
  scales: TextScales,
  text: string,
  originalText: string,
): TextScales =>
  text === originalText
    ? scales
    : Float64Array.from(
        mapShownTextToOriginal(text, originalText).map,
        (index) => (index === -1 ? 0 : scales[index]),
      );

// -----------------------------------------------------------------------------
// layout
// -----------------------------------------------------------------------------

/** texts that are being edited, whose addresses show in full */
const expandedTextIds = new Set<ExcalidrawTextElement["id"]>();

/**
 * Shows the addresses of a text in full (while it's edited), or shortened
 * again. Takes effect the next time the text is laid out.
 */
export const setTextLinksExpanded = (
  id: ExcalidrawTextElement["id"],
  expanded: boolean,
) => {
  if (expanded) {
    expandedTextIds.add(id);
  } else {
    expandedTextIds.delete(id);
  }
};

/**
 * What an element shows (its `text`) for an `originalText`: with its addresses
 * shortened, and wrapped at `maxWidth`, if any. The element's `textStyles` are
 * those of that `originalText`.
 */
export const getShownText = (
  element: Pick<ExcalidrawTextElement, "id" | "textStyles">,
  originalText: string,
  font: FontString,
  maxWidth?: number,
  env?: RenderEnvironment,
): string => {
  const scales = getTextScales(element.textStyles, originalText);
  const text = expandedTextIds.has(element.id)
    ? originalText
    : shortenTextLinks(originalText, font, maxWidth, env, scales);
  return maxWidth === undefined
    ? text
    : wrapText(
        text,
        font,
        maxWidth,
        env,
        scales && mapTextScales(scales, text, originalText),
      );
};
