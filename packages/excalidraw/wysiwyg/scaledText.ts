import { mapShownTextToOriginal } from "@excalidraw/element";

import type { ScaledTextLayout } from "@excalidraw/element";
import type { ExcalidrawTextElement } from "@excalidraw/element/types";

/**
 * Where the characters of a text with parts of other sizes are, for the text
 * editor: its textarea only has one size, so it can neither show such a text
 * nor tell where in it the caret is, or was put.
 *
 * Offsets are of the original (edited) text, positions relative to the text's
 * top left corner.
 */
export type ScaledTextPositions = ReturnType<typeof getScaledTextPositions>;

export const getScaledTextPositions = ({
  layout,
  text,
  originalText,
  textAlign,
  width,
}: {
  layout: ScaledTextLayout;
  /** as it shows: wrapped */
  text: string;
  originalText: string;
  textAlign: ExcalidrawTextElement["textAlign"];
  /** of the text's box, which its lines are aligned in */
  width: number;
}) => {
  const { map } = mapShownTextToOriginal(text, originalText);
  const { lines } = layout;

  const getLineLeft = (lineIndex: number) =>
    textAlign === "left"
      ? 0
      : (width - lines[lineIndex].width) / (textAlign === "center" ? 2 : 1);

  /** offset in the shown text of one in the original text */
  const toShown = (offset: number) => {
    let last = -1;
    for (let i = 0; i < map.length; i++) {
      if (map[i] === -1) {
        continue;
      }
      if (map[i] === offset) {
        return i;
      }
      if (map[i] > offset) {
        break;
      }
      last = i;
    }
    // (whitespace that wrapping dropped at the end of a line)
    return last + 1;
  };

  /** the original offset of a caret at `shown` on a line of the shown text */
  const toOriginal = (shown: number, lineIndex: number) => {
    const { start, end } = lines[lineIndex];
    for (let i = shown; i <= end && i < map.length; i++) {
      if (map[i] !== -1) {
        return map[i];
      }
    }
    for (let i = shown - 1; i >= start; i--) {
      if (map[i] !== -1) {
        return map[i] + 1;
      }
    }
    return originalText.length;
  };

  const getLineIndex = (shown: number) =>
    Math.max(
      0,
      lines.findIndex(({ end }) => shown <= end),
    );

  /** the caret at an offset */
  const getCaret = (offset: number) => {
    const shown = toShown(offset);
    const lineIndex = getLineIndex(shown);
    const { start, top, height } = lines[lineIndex];
    return {
      lineIndex,
      x: getLineLeft(lineIndex) + layout.getWidth(start, shown),
      top,
      height,
    };
  };

  /** the offset closest to `x` on a line */
  const getOffsetOnLine = (lineIndex: number, x: number) => {
    const { start, end } = lines[lineIndex];
    const left = getLineLeft(lineIndex);
    let closest = start;
    let closestDistance = Infinity;
    let shown = start;
    for (const char of ["", ...Array.from(text.slice(start, end))]) {
      shown += char.length;
      const distance = Math.abs(left + layout.getWidth(start, shown) - x);
      if (distance < closestDistance) {
        closestDistance = distance;
        closest = shown;
      }
    }
    return toOriginal(closest, lineIndex);
  };

  const getOffsetAt = (x: number, y: number) => {
    const below = lines.findIndex(({ top, height }) => y < top + height);
    return getOffsetOnLine(below === -1 ? lines.length - 1 : below, x);
  };

  /** boxes that cover [start, end), one a line */
  const getSelectionBoxes = (start: number, end: number) => {
    const from = toShown(start);
    const to = toShown(end);
    const boxes: { x: number; top: number; width: number; height: number }[] =
      [];
    lines.forEach((line, lineIndex) => {
      if (from > line.end || to <= line.start) {
        return;
      }
      const boxStart = Math.max(from, line.start);
      const x = layout.getWidth(line.start, boxStart);
      const right = layout.getWidth(line.start, Math.min(to, line.end));
      boxes.push({
        x: getLineLeft(lineIndex) + x,
        top: line.top,
        // (a selected empty line shows as well)
        width: Math.max(right - x, line.start === line.end ? 4 : 0),
        height: line.height,
      });
    });
    return boxes;
  };

  /**
   * Where the arrow up / down, Home and End keys take a caret. `x` is where
   * it was when it started going up or down.
   */
  const moveCaret = (
    offset: number,
    to: "up" | "down" | "lineStart" | "lineEnd",
    x: number,
  ) => {
    const { lineIndex } = getCaret(offset);
    switch (to) {
      case "up":
        return lineIndex ? getOffsetOnLine(lineIndex - 1, x) : 0;
      case "down":
        return lineIndex < lines.length - 1
          ? getOffsetOnLine(lineIndex + 1, x)
          : originalText.length;
      case "lineStart":
        return toOriginal(lines[lineIndex].start, lineIndex);
      case "lineEnd":
        return toOriginal(lines[lineIndex].end, lineIndex);
    }
  };

  return { getCaret, getOffsetAt, getSelectionBoxes, moveCaret };
};

/** the word (or run of whitespace or punctuation) around an offset */
export const getWordAt = (text: string, offset: number) => {
  const segments = text.matchAll(/[\p{L}\p{M}\p{N}_'’]+|[^\S\n]+|\n|[^\s]/gu);
  for (const { 0: segment, index } of segments) {
    if (offset < index! + segment.length) {
      return segment === "\n"
        ? { start: offset, end: offset }
        : { start: index!, end: index! + segment.length };
    }
  }
  return { start: offset, end: offset };
};
