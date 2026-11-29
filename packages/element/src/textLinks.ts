import { getFontString, isRTL } from "@excalidraw/common";
import { pointFrom, pointRotateRads } from "@excalidraw/math";

import type { GlobalPoint, Radians } from "@excalidraw/math";

import { getLineHeightInPx, getLineWidth } from "./textMeasurements";
import { getStyledLines } from "./textStyles";

import type { ExcalidrawTextElement } from "./types";

/**
 * Web addresses written in a text, which are drawn and opened as links.
 *
 * Nothing is stored: the links are found in `originalText` whenever it's
 * drawn, so a text gets them as soon as an address is typed, pasted or
 * written by anyone else (e.g. the Claude connector), and loses them when
 * it's deleted.
 */

export type TextLink = {
  /** inclusive `originalText` offset */
  start: number;
  /** exclusive `originalText` offset */
  end: number;
  /** the address to open (`www.` addresses get `https://`) */
  url: string;
};

/** links in drawn text: blue-8 of the color palette, and underlined */
export const TEXT_LINK_COLOR = "#1971c2";

// an address starts with http(s):// or www. and runs to the next whitespace
// or character that can't be in one; trailing punctuation is trimmed below
const URL_RE = /(?:\bhttps?:\/\/|\bwww\.)[^\s<>"`{}|\\^]+/gi;

const TRAILING_PUNCTUATION = /[.,;:!?'*_~]$/;
const BRACKETS: Record<string, string> = { ")": "(", "]": "[" };

const count = (text: string, char: string) => text.split(char).length - 1;

/** trims what more likely ends the sentence than the address */
const trimAddress = (address: string) => {
  for (;;) {
    const last = address[address.length - 1];
    if (TRAILING_PUNCTUATION.test(address)) {
      address = address.slice(0, -1);
    } else if (
      BRACKETS[last] &&
      count(address, last) > count(address, BRACKETS[last])
    ) {
      // "(see https://example.com)", but "https://en.wikipedia.org/wiki/X_(Y)"
      address = address.slice(0, -1);
    } else {
      return address;
    }
  }
};

/** the web addresses in `text`, in order */
export const findTextLinks = (text: string): TextLink[] => {
  const links: TextLink[] = [];
  for (const match of text.matchAll(URL_RE)) {
    const address = trimAddress(match[0]);
    // "https://" or "www." alone
    if (!/^(?:https?:\/\/|www\.)[^./]/i.test(address)) {
      continue;
    }
    links.push({
      start: match.index!,
      end: match.index! + address.length,
      url: /^www\./i.test(address) ? `https://${address}` : address,
    });
  }
  return links;
};

const linksCache = new Map<string, readonly TextLink[]>();
const LINKS_CACHE_SIZE = 500;

/** the links in a text element (cached per text) */
export const getTextLinks = (
  element: Pick<ExcalidrawTextElement, "originalText">,
): readonly TextLink[] => {
  const text = element.originalText;
  // most texts have no address at all
  if (!/https?:\/\/|www\./i.test(text)) {
    return [];
  }
  let links = linksCache.get(text);
  if (!links) {
    links = findTextLinks(text);
    if (linksCache.size >= LINKS_CACHE_SIZE) {
      linksCache.delete(linksCache.keys().next().value!);
    }
    linksCache.set(text, links);
  }
  return links;
};

export const hasTextLinks = (
  element: Pick<ExcalidrawTextElement, "originalText">,
) => getTextLinks(element).length > 0;

/**
 * The address of the link drawn at `point` (scene coordinates) in a text
 * element, if any. Lays the line out the way `renderElement` draws it.
 */
export const getTextLinkAtPoint = (
  element: ExcalidrawTextElement,
  point: GlobalPoint,
): string | null => {
  // into the element's own, unrotated coordinates
  const center = pointFrom<GlobalPoint>(
    element.x + element.width / 2,
    element.y + element.height / 2,
  );
  const [px, py] = pointRotateRads(point, center, -element.angle as Radians);
  const x = px - element.x;
  const y = py - element.y;
  if (x < 0 || y < 0 || x > element.width || y > element.height) {
    return null;
  }
  if (!hasTextLinks(element) || isRTL(element.text)) {
    // bidi text is drawn unformatted, without links
    return null;
  }

  const lineHeightPx = getLineHeightInPx(element.fontSize, element.lineHeight);
  const runs = getStyledLines(element)?.[Math.floor(y / lineHeightPx)];
  if (!runs?.some((run) => run.link)) {
    return null;
  }

  const font = getFontString(element);
  const lineWidth = getLineWidth(runs.map((run) => run.text).join(""), font);
  const startX =
    element.textAlign === "center"
      ? (element.width - lineWidth) / 2
      : element.textAlign === "right"
      ? element.width - lineWidth
      : 0;
  let runX = startX;
  let prefix = "";
  for (const run of runs) {
    prefix += run.text;
    const endX = startX + getLineWidth(prefix, font);
    if (x >= runX && x <= endX) {
      return run.link ?? null;
    }
    runX = endX;
  }
  return null;
};
