import { mapShownTextToOriginal } from "../src/textLinks";
import {
  applyMarkdownStrikethrough,
  diffTextEdit,
  getStyledLines,
  getStyledRuns,
  getTextColor,
  getTextColorsReset,
  getTextScale,
  getTextStyleAt,
  isRangeStyled,
  normalizeTextStyles,
  parseMarkdownStrikethrough,
  remapTextStyles,
  setTextColor,
  setTextScale,
  setTextStyle,
  spliceTextStyles,
  toggleTextStyle,
} from "../src/textStyles";

import type { ExcalidrawTextElement, TextStyleRange } from "../src/types";

const describeRuns = (runs: ReturnType<typeof getStyledRuns>) =>
  runs
    .map(
      (run) =>
        `${run.text}${run.bold ? "[b]" : ""}${run.italic ? "[i]" : ""}${
          run.underline ? "[u]" : ""
        }${run.strikethrough ? "[s]" : ""}`,
    )
    .join("|");

describe("textStyles", () => {
  describe("normalizeTextStyles", () => {
    it("drops invalid ranges, clamps, sorts and merges", () => {
      expect(
        normalizeTextStyles(
          [
            { start: 4, end: 20, bold: true },
            { start: 0, end: 2, bold: true },
            { start: 2, end: 4, bold: true },
            { start: 3, end: 3, italic: true },
            { start: 5, end: 2, italic: true },
            { start: "1", end: 2, italic: true },
            null,
            { start: 8, end: 9 },
            { start: 6, end: 8, underline: true },
          ],
          10,
        ),
      ).toEqual([
        { start: 0, end: 6, bold: true },
        { start: 6, end: 8, bold: true, underline: true },
        { start: 8, end: 10, bold: true },
      ]);
    });

    it("returns undefined for no formatting", () => {
      expect(normalizeTextStyles(undefined, 10)).toBe(undefined);
      expect(normalizeTextStyles([], 10)).toBe(undefined);
      expect(normalizeTextStyles([{ start: 0, end: 4 }], 10)).toBe(undefined);
      expect(normalizeTextStyles([{ start: 0, end: 4, bold: true }], 0)).toBe(
        undefined,
      );
    });
  });

  describe("toggling", () => {
    const ranges: TextStyleRange[] = [{ start: 2, end: 6, bold: true }];

    it("applies a style to a partially styled range", () => {
      expect(toggleTextStyle(ranges, 0, 4, "bold", 10)).toEqual([
        { start: 0, end: 6, bold: true },
      ]);
    });

    it("removes a style from a fully styled range", () => {
      expect(toggleTextStyle(ranges, 3, 5, "bold", 10)).toEqual([
        { start: 2, end: 3, bold: true },
        { start: 5, end: 6, bold: true },
      ]);
      expect(toggleTextStyle(ranges, 2, 6, "bold", 10)).toBe(undefined);
    });

    it("combines styles", () => {
      expect(toggleTextStyle(ranges, 4, 8, "italic", 10)).toEqual([
        { start: 2, end: 4, bold: true },
        { start: 4, end: 6, bold: true, italic: true },
        { start: 6, end: 8, italic: true },
      ]);
    });

    it("queries styles", () => {
      expect(isRangeStyled(ranges, 2, 6, "bold")).toBe(true);
      expect(isRangeStyled(ranges, 1, 6, "bold")).toBe(false);
      expect(isRangeStyled(ranges, 3, 3, "bold")).toBe(false);
      expect(getTextStyleAt(ranges, 2)).toEqual({
        bold: true,
        italic: false,
        underline: false,
        strikethrough: false,
      });
      expect(getTextStyleAt(ranges, 6).bold).toBe(false);
      expect(setTextStyle(ranges, 0, 10, "underline", true, 10)).toEqual([
        { start: 0, end: 2, underline: true },
        { start: 2, end: 6, bold: true, underline: true },
        { start: 6, end: 10, underline: true },
      ]);
    });
  });

  describe("editing", () => {
    const ranges: TextStyleRange[] = [{ start: 6, end: 10, bold: true }];
    // "Hello bold world"

    it("finds the edited span, using the caret for repeated characters", () => {
      expect(diffTextEdit("aa", "aaa")).toEqual({
        start: 2,
        deleteCount: 0,
        insertCount: 1,
      });
      expect(diffTextEdit("aa", "aaa", 1)).toEqual({
        start: 0,
        deleteCount: 0,
        insertCount: 1,
      });
      expect(diffTextEdit("abc", "abc")).toBe(null);
      expect(diffTextEdit("hello world", "hello")).toEqual({
        start: 5,
        deleteCount: 6,
        insertCount: 0,
      });
    });

    it("shifts ranges after an edit before them", () => {
      expect(
        remapTextStyles(ranges, "Hello bold world", "Oh, Hello bold world"),
      ).toEqual([{ start: 10, end: 14, bold: true }]);
    });

    it("continues the style when typing at the end of a styled run", () => {
      expect(
        remapTextStyles(ranges, "Hello bold world", "Hello bolder world", 12),
      ).toEqual([{ start: 6, end: 12, bold: true }]);
    });

    it("doesn't style text typed before a styled run", () => {
      expect(
        remapTextStyles(ranges, "Hello bold world", "Hello xbold world", 7),
      ).toEqual([{ start: 7, end: 11, bold: true }]);
    });

    it("applies a pending style to typed text", () => {
      expect(
        remapTextStyles(undefined, "Hello world", "Hello big world", 10, {
          italic: true,
        }),
      ).toEqual([{ start: 6, end: 10, italic: true }]);
    });

    it("trims ranges on delete", () => {
      expect(
        remapTextStyles(ranges, "Hello bold world", "Hello bd world", 7),
      ).toEqual([{ start: 6, end: 8, bold: true }]);
      expect(
        remapTextStyles(ranges, "Hello bold world", "Hello  world", 6),
      ).toBe(undefined);
    });

    it("typing over a selection takes the style of its first character", () => {
      expect(
        spliceTextStyles(ranges, 16, {
          start: 6,
          deleteCount: 4,
          insertCount: 2,
        }),
      ).toEqual([{ start: 6, end: 8, bold: true }]);
    });

    it("keeps the formatting within multi-line edits (indent)", () => {
      const prev = "one\ntwo\nthree";
      const next = "    one\n    two\n    three";
      // "two" bold
      expect(
        remapTextStyles([{ start: 4, end: 7, bold: true }], prev, next, 25),
      ).toEqual([{ start: 12, end: 15, bold: true }]);
    });
  });

  describe("layout", () => {
    it("splits text into styled runs", () => {
      expect(
        describeRuns(
          getStyledRuns("Hello bold world", [
            { start: 6, end: 10, bold: true },
          ]),
        ),
      ).toBe("Hello |bold[b]| world");
    });

    it("maps wrapped text to the original text", () => {
      // soft break replaces a (trimmed) space, and a hanging indent is added
      expect(
        Array.from(
          mapShownTextToOriginal("- one two\n  three", "- one two three").map,
        ),
      ).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, -1, -1, -1, 10, 11, 12, 13, 14]);
      // soft break within a word (nothing trimmed)
      expect(
        Array.from(mapShownTextToOriginal("abc\ndef", "abcdef").map),
      ).toEqual([0, 1, 2, -1, 3, 4, 5]);
    });

    it("gets styled lines of wrapped text", () => {
      const element = {
        text: "The quick brown fox\njumps over",
        originalText: "The quick brown fox jumps over",
        textStyles: [{ start: 16, end: 25, bold: true, underline: true }],
      } as unknown as ExcalidrawTextElement;

      expect(getStyledLines(element)?.map(describeRuns)).toEqual([
        "The quick brown |fox[b][u]",
        "jumps[b][u]| over",
      ]);
      // cached per element
      expect(getStyledLines(element)).toBe(getStyledLines(element));
      expect(getStyledLines({ ...element, textStyles: undefined })).toBe(null);
    });
  });

  describe("markdown strikethrough", () => {
    it("parses ~~text~~", () => {
      expect(
        parseMarkdownStrikethrough("• ~~How do we preserve local terms?~~"),
      ).toEqual({
        text: "• How do we preserve local terms?",
        ranges: [{ start: 2, end: 33 }],
      });
      expect(parseMarkdownStrikethrough("~~a~~ b ~~c d~~")).toEqual({
        text: "a b c d",
        ranges: [
          { start: 0, end: 1 },
          { start: 4, end: 7 },
        ],
      });
    });

    it("leaves what isn't markdown strikethrough", () => {
      for (const text of [
        "no tildes",
        "~~ a~~",
        "~~a ~~",
        "~~~~",
        "~~~a~~~",
        "~~a\nb~~",
        "~a~",
      ]) {
        expect(parseMarkdownStrikethrough(text)).toEqual({ text, ranges: [] });
      }
    });

    it("strikes through, keeping the other formatting", () => {
      const { text, textStyles } = applyMarkdownStrikethrough("x ~~bold~~", [
        { start: 0, end: 10, bold: true },
      ]);
      expect(text).toBe("x bold");
      expect(describeRuns(getStyledRuns(text, textStyles))).toBe(
        "x [b]|bold[b][s]",
      );
    });

    it("toggles strikethrough like the other styles", () => {
      const ranges = toggleTextStyle(undefined, 0, 3, "strikethrough", 5);
      expect(ranges).toEqual([{ start: 0, end: 3, strikethrough: true }]);
      expect(isRangeStyled(ranges, 1, 2, "strikethrough")).toBe(true);
      expect(getTextStyleAt(ranges, 0).strikethrough).toBe(true);
      expect(normalizeTextStyles(ranges, 5)).toEqual(ranges);
    });
  });
});

describe("colors of parts of a text", () => {
  const RED = "#e03131";
  const BLUE = "#1971c2";

  it("go with the other formatting, and give way to the latest", () => {
    let ranges = setTextColor([{ start: 0, end: 5, bold: true }], 3, 8, RED, 9);
    expect(ranges).toEqual([
      { start: 0, end: 3, bold: true },
      { start: 3, end: 5, bold: true, color: RED },
      { start: 5, end: 8, color: RED },
    ]);
    ranges = setTextStyle(ranges, 0, 9, "bold", false, 9);
    expect(ranges).toEqual([{ start: 3, end: 8, color: RED }]);
    ranges = setTextColor(ranges, 6, 9, BLUE, 9);
    expect(ranges).toEqual([
      { start: 3, end: 6, color: RED },
      { start: 6, end: 9, color: BLUE },
    ]);
    expect(getTextColor(ranges, 3, 6)).toBe(RED);
    expect(getTextColor(ranges, 0, 3)).toBeUndefined();
    expect(getTextColor(ranges, 0, 4)).toBeNull();
    expect(getTextStyleAt(ranges, 7).color).toBe(BLUE);
    expect(setTextColor(ranges, 0, 9, null, 9)).toBeUndefined();
  });

  it("stay on their characters when the text changes", () => {
    expect(
      remapTextStyles(
        [{ start: 4, end: 7, color: RED }],
        "one two",
        "- one two!",
      ),
    ).toEqual([{ start: 6, end: 10, color: RED }]);
  });

  it("are checked in data from elsewhere", () => {
    const normalize = (color: unknown) =>
      normalizeTextStyles([{ start: 0, end: 2, color }], 5);
    for (const color of [RED, "red", "rgba(1, 2, 3, 0.5)"]) {
      expect(normalize(color)).toEqual([{ start: 0, end: 2, color }]);
    }
    for (const color of [1, "", null, "url(#a)", "url(https://a.b/c)", {}]) {
      expect(normalize(color)).toBeUndefined();
    }
  });

  it("are reset without the other formatting", () => {
    const reset = (textStyles: TextStyleRange[]) =>
      getTextColorsReset({ originalText: "one two", textStyles });
    expect(reset([{ start: 0, end: 3, bold: true }])).toBeNull();
    expect(reset([{ start: 0, end: 3, color: RED }])).toEqual({
      textStyles: [],
    });
    expect(reset([{ start: 0, end: 3, bold: true, color: RED }])).toEqual({
      textStyles: [{ start: 0, end: 3, bold: true }],
    });
  });
});

describe("sizes of parts of a text", () => {
  it("go with the other formatting", () => {
    let ranges = setTextScale(
      [{ start: 0, end: 5, bold: true, color: "red" }],
      3,
      8,
      1.8,
      9,
    );
    expect(ranges).toEqual([
      { start: 0, end: 3, bold: true, color: "red" },
      { start: 3, end: 5, bold: true, color: "red", scale: 1.8 },
      { start: 5, end: 8, scale: 1.8 },
    ]);
    expect(getTextScale(ranges, 3, 8)).toBe(1.8);
    expect(getTextScale(ranges, 0, 3)).toBe(1);
    expect(getTextScale(ranges, 0, 4)).toBeNull();
    ranges = setTextColor(ranges, 0, 9, null, 9);
    ranges = setTextStyle(ranges, 0, 9, "bold", false, 9);
    expect(ranges).toEqual([{ start: 3, end: 8, scale: 1.8 }]);
    expect(setTextScale(ranges, 0, 9, 1, 9)).toBeUndefined();
  });

  it("are checked in data from elsewhere", () => {
    const normalize = (scale: unknown) =>
      normalizeTextStyles([{ start: 0, end: 2, scale }], 5);
    expect(normalize(1.5)).toEqual([{ start: 0, end: 2, scale: 1.5 }]);
    expect(normalize(1000)).toEqual([{ start: 0, end: 2, scale: 8 }]);
    for (const scale of [1, 0, -1, NaN, Infinity, "2", null]) {
      expect(normalize(scale)).toBeUndefined();
    }
  });

  it("end with the line, for a line added after it", () => {
    const heading = [{ start: 0, end: 5, scale: 2 }];
    const entered = remapTextStyles(heading, "Title", "Title\n", 6);
    const typed = remapTextStyles(entered, "Title\n", "Title\na", 7);
    expect(typed).toEqual([{ start: 0, end: 6, scale: 2 }]);
    // (a paragraph)
    expect(remapTextStyles(heading, "Title", "Title\n\n", 7)).toEqual([
      { start: 0, end: 6, scale: 2 },
    ]);
    // but not when typed in the line
    expect(remapTextStyles(heading, "Title", "Titles", 6)).toEqual([
      { start: 0, end: 6, scale: 2 },
    ]);
  });
});
