import { FONT_FAMILY, getFontString } from "@excalidraw/common";

import { layoutScaledText, measureShownText } from "../src/textLayout";
import { getShownText } from "../src/textLinks";
import {
  measureText,
  setCustomTextMetricsProvider,
} from "../src/textMeasurements";

import type { ExcalidrawTextElement, TextStyleRange } from "../src/types";

const ELEMENT = {
  id: "text",
  fontSize: 20,
  fontFamily: FONT_FAMILY.Excalifont,
  lineHeight: 1.25 as ExcalidrawTextElement["lineHeight"],
};
const FONT = getFontString(ELEMENT);

describe("a text with parts of other sizes", () => {
  beforeAll(() => {
    // each character is half as wide as it's high
    setCustomTextMetricsProvider({
      getLineWidth: (text, font) => (text.length * parseFloat(font)) / 2,
    });
  });
  afterAll(() => setCustomTextMetricsProvider(undefined));

  const layOut = (
    originalText: string,
    textStyles: TextStyleRange[],
    maxWidth?: number,
  ) => {
    const element = { ...ELEMENT, textStyles };
    const text = getShownText(element, originalText, FONT, maxWidth);
    return { text, layout: layoutScaledText(element, text, originalText) };
  };

  it("has lines as high as their largest characters", () => {
    const { layout } = layOut("Title\n\nab cd", [
      { start: 0, end: 5, scale: 2 },
      { start: 7, end: 9, scale: 0.5 },
    ]);
    expect(layout!.lines).toEqual([
      { start: 0, end: 5, scale: 2, top: 0, height: 50, width: 100 },
      { start: 6, end: 6, scale: 1, top: 50, height: 25, width: 0 },
      { start: 7, end: 12, scale: 1, top: 75, height: 25, width: 40 },
    ]);
    expect(layout).toMatchObject({ width: 100, height: 100 });
    expect(layout!.getWidth(7, 9)).toBe(10);
  });

  it("wraps where its characters reach the width", () => {
    const text = "aaa bbb ccc";
    expect(layOut(text, [], 70).text).toBe("aaa bbb\nccc");
    expect(layOut(text, [{ start: 0, end: 3, scale: 2 }], 70).text).toBe(
      "aaa\nbbb ccc",
    );
    expect(layOut(text, [{ start: 0, end: 11, scale: 0.5 }], 70).text).toBe(
      text,
    );
    // a word too long for a line
    expect(layOut("aaaaaa", [{ start: 2, end: 6, scale: 2 }], 60).text).toBe(
      "aaaa\naa",
    );
    // later lines, and those of a list, go by their own characters
    expect(
      layOut("aaa\n- bb cc", [{ start: 6, end: 8, scale: 2 }], 70).text,
    ).toBe("aaa\n- bb\n  cc");
  });

  it("isn't of a line's size for the indent of its wrapped lines", () => {
    const { text, layout } = layOut(
      "- aa bb",
      [{ start: 0, end: 7, scale: 0.5 }],
      25,
    );
    expect(text).toBe("- aa\n bb");
    expect(layout!.lines.map(({ scale }) => scale)).toEqual([0.5, 0.5]);
  });

  it("shortens addresses to what fits at their size", () => {
    const link = "https://example.com/abcdef";
    const shown = (scale: number) =>
      layOut(link, [{ start: 0, end: link.length, scale }], 300).text;
    expect(shown(1)).toBe(`${link}\u2197`);
    expect(shown(1.5).length).toBeLessThan(shown(1).length);
  });

  it("is measured as before without them", () => {
    const measure = (textStyles?: TextStyleRange[]) =>
      measureShownText({ ...ELEMENT, textStyles }, "ab\nc", "ab\nc");
    const size = measureText("ab\nc", FONT, ELEMENT.lineHeight);
    expect(measure()).toEqual(size);
    expect(measure([{ start: 0, end: 1, bold: true }])).toEqual(size);
    // (bidirectional text is laid out as a whole)
    expect(
      layOut("\u05d0\u05d1", [{ start: 0, end: 1, scale: 2 }]).layout,
    ).toBeNull();
  });
});
