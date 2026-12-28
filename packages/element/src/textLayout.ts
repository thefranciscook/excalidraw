import { getFontString } from "@excalidraw/common";

import { mapTextScales } from "./textLinks";
import {
  getLineHeightInPx,
  getScaledLineWidth,
  measureText,
} from "./textMeasurements";
import { getTextScales } from "./textStyles";

import type { RenderEnvironment } from "./renderEnvironment";
import type { ExcalidrawTextElement } from "./types";

/** a line of a text with parts of other sizes */
export type ScaledTextLine = {
  /** offsets in the shown text, without the line break */
  start: number;
  end: number;
  /** size of its largest characters, relative to the text's own */
  scale: number;
  /** px from the text's top */
  top: number;
  height: number;
  width: number;
};

export type ScaledTextLayout = {
  lines: ScaledTextLine[];
  width: number;
  height: number;
  /** width of a part of a line (offsets in the shown text) */
  getWidth: (start: number, end: number) => number;
};

type TextProps = Pick<
  ExcalidrawTextElement,
  "textStyles" | "fontFamily" | "fontSize" | "lineHeight"
>;

/**
 * Lays out a text with parts of other sizes: each line is as high as its
 * largest characters need, and they all share its baseline. `null` for a text
 * of a single size, whose lines are all as high.
 */
export const layoutScaledText = (
  element: TextProps,
  /** as it shows (see `getShownText`) */
  text: string,
  originalText: string,
  env?: RenderEnvironment,
): ScaledTextLayout | null => {
  const originalScales = getTextScales(element.textStyles, originalText);
  if (!originalScales) {
    return null;
  }
  const scales = mapTextScales(originalScales, text, originalText);
  const font = getFontString(element);
  const lineHeight = getLineHeightInPx(element.fontSize, element.lineHeight);
  const getWidth = (start: number, end: number) =>
    getScaledLineWidth(text.slice(start, end), font, env, scales, start);

  const lines: ScaledTextLine[] = [];
  let start = 0;
  let top = 0;
  let width = 0;
  for (const line of text.split("\n")) {
    const end = start + line.length;
    // (an indent added by wrapping, of scale 0, has no say in it)
    let scale = Math.max(0, ...scales.subarray(start, end));
    // an empty line is as high as its line break is large
    scale = scale || scales[end] || 1;
    const height = lineHeight * scale;
    const lineWidth = getWidth(start, end);
    lines.push({ start, end, scale, top, height, width: lineWidth });
    top += height;
    width = Math.max(width, lineWidth);
    start = end + 1;
  }

  return { lines, width, height: top, getWidth };
};

/** see `layoutScaledText` */
export const getScaledTextLayout = (
  element: ExcalidrawTextElement,
  env?: RenderEnvironment,
) => layoutScaledText(element, element.text, element.originalText, env);

/** the size of a text as it shows, with parts of other sizes, if any */
export const measureShownText = (
  element: TextProps,
  text: string,
  originalText: string,
  env?: RenderEnvironment,
): { width: number; height: number } => {
  const layout = layoutScaledText(element, text, originalText, env);
  return layout
    ? { width: layout.width, height: layout.height }
    : measureText(text, getFontString(element), element.lineHeight, env);
};
