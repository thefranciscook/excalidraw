import { getFontString, isRTL } from "@excalidraw/common";
import { pointFrom, pointRotateRads, type Radians } from "@excalidraw/math";

import { getScaledTextLayout } from "./textLayout";
import { mapShownTextToOriginal } from "./textLinks";
import { charWidth, getLineHeightInPx, getLineWidth } from "./textMeasurements";
import { getTextStyleAt } from "./textStyles";
import { TEXT_LINK_ICON } from "./textWrapping";

import type { RenderEnvironment } from "./renderEnvironment";
import type { ExcalidrawTextElement } from "./types";

/** an icon after an address in a text, and the box it's drawn (and hit) in */
export type TextLinkIconBox = {
  href: string;
  /** relative to the text's (unrotated) top left corner */
  x: number;
  y: number;
  width: number;
  /** the line's */
  height: number;
  /** relative to the text's own; the line's (its largest characters') too */
  scale: number;
  lineScale: number;
};

export const getTextLinkIcons = (
  element: ExcalidrawTextElement,
  env?: RenderEnvironment,
): TextLinkIconBox[] => {
  const { text, originalText } = element;
  // (bidi text is drawn as a whole, its icons as plain characters)
  if (!text.includes(TEXT_LINK_ICON) || isRTL(text)) {
    return [];
  }

  const font = getFontString(element);
  const height = getLineHeightInPx(element.fontSize, element.lineHeight);

  const layout = getScaledTextLayout(element, env);

  return mapShownTextToOriginal(text, originalText).icons.map(
    ({ index, link }) => {
      const scaledLine = layout?.lines.find(({ end }) => index < end);
      if (layout && scaledLine) {
        const { start, top, height, width, scale } = scaledLine;
        const lineStart =
          element.textAlign === "left"
            ? 0
            : (element.width - width) /
              (element.textAlign === "center" ? 2 : 1);
        return {
          href: link.href,
          x: lineStart + layout.getWidth(start, index),
          y: top,
          width: layout.getWidth(index, index + 1),
          height,
          scale: getTextStyleAt(element.textStyles, link.end - 1).scale ?? 1,
          lineScale: scale,
        };
      }
      const before = text.slice(0, index).split("\n");
      const linePrefix = before[before.length - 1];
      const lineEnd = text.indexOf("\n", index);
      const line =
        linePrefix + text.slice(index, lineEnd === -1 ? undefined : lineEnd);
      const lineStart =
        element.textAlign === "left"
          ? 0
          : (element.width - getLineWidth(line, font, env)) /
            (element.textAlign === "center" ? 2 : 1);
      return {
        href: link.href,
        x: lineStart + getLineWidth(linePrefix, font, env),
        y: (before.length - 1) * height,
        width: charWidth.calculate(TEXT_LINK_ICON, font, env),
        height,
        scale: 1,
        lineScale: 1,
      };
    },
  );
};

/** an icon after an address, and where it is in the scene */
export type TextLinkHit = {
  href: string;
  /** of the (rotated with the text) icon */
  center: { x: number; y: number };
  width: number;
  height: number;
};

/** the icon after an address at a scene point (within `padding` of it) */
export const getTextLinkAtPoint = (
  element: ExcalidrawTextElement,
  point: { x: number; y: number },
  padding: number,
  env?: RenderEnvironment,
): TextLinkHit | null => {
  const icons = getTextLinkIcons(element, env);
  if (!icons.length) {
    return null;
  }
  const textCenter = pointFrom(
    element.x + element.width / 2,
    element.y + element.height / 2,
  );
  const [sceneX, sceneY] = pointRotateRads(
    pointFrom(point.x, point.y),
    textCenter,
    -element.angle as Radians,
  );
  const x = sceneX - element.x;
  const y = sceneY - element.y;
  const icon = icons.find(
    (icon) =>
      x >= icon.x - padding &&
      x <= icon.x + icon.width + padding &&
      y >= icon.y - padding &&
      y <= icon.y + icon.height + padding,
  );
  if (!icon) {
    return null;
  }
  const { href, width, height } = icon;
  const [centerX, centerY] = pointRotateRads(
    pointFrom(element.x + icon.x + width / 2, element.y + icon.y + height / 2),
    textCenter,
    element.angle,
  );
  return { href, center: { x: centerX, y: centerY }, width, height };
};

/**
 * The icon, an arrow pointing up and right: its lines, in the place of the
 * `TEXT_LINK_ICON` character at `x`, on the line of text with that baseline.
 */
export const getTextLinkIconLines = (
  x: number,
  baselineY: number,
  width: number,
  fontSize: number,
): { lines: [number, number][][]; lineWidth: number } => {
  const size = Math.min(fontSize * 0.42, width * 0.7);
  const head = size * 0.7;
  const left = x + (width - size) / 2;
  const right = left + size;
  const bottom = baselineY - fontSize * 0.06;
  const top = bottom - size;
  return {
    lines: [
      [
        [left, bottom],
        [right, top],
      ],
      [
        [right - head, top],
        [right, top],
        [right, top + head],
      ],
    ],
    lineWidth: Math.max(1, fontSize * 0.08),
  };
};
