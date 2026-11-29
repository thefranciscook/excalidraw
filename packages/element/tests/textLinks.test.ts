import { FONT_FAMILY } from "@excalidraw/common";
import { pointFrom } from "@excalidraw/math";

import type { GlobalPoint, Radians } from "@excalidraw/math";

import { findTextLinks, getTextLinkAtPoint } from "../src/textLinks";
import { getStyledLines } from "../src/textStyles";

import type { ExcalidrawTextElement } from "../src/types";

const addresses = (text: string) => findTextLinks(text).map((l) => l.url);

// in tests, text is measured at 10px per character
const textElement = (
  text: string,
  props: Partial<ExcalidrawTextElement> = {},
): ExcalidrawTextElement => {
  const lines = text.split("\n");
  return {
    type: "text",
    x: 100,
    y: 100,
    width: Math.max(...lines.map((line) => line.length)) * 10,
    height: lines.length * 25,
    angle: 0,
    fontSize: 20,
    fontFamily: FONT_FAMILY.Excalifont,
    lineHeight: 1.25,
    textAlign: "left",
    text,
    originalText: text,
    ...props,
  } as unknown as ExcalidrawTextElement;
};

const at = (x: number, y: number) => pointFrom<GlobalPoint>(x, y);

describe("textLinks", () => {
  it("finds web addresses", () => {
    expect(findTextLinks("see https://example.com/a?b=1#c now")).toEqual([
      { start: 4, end: 31, url: "https://example.com/a?b=1#c" },
    ]);
    expect(addresses("http://a.org and www.b.com")).toEqual([
      "http://a.org",
      "https://www.b.com",
    ]);
    expect(addresses("HTTPS://EXAMPLE.COM")).toEqual(["HTTPS://EXAMPLE.COM"]);
  });

  it("leaves out what isn't an address", () => {
    expect(addresses("notes.md, example.com, https:// and www.")).toEqual([]);
    // eslint-disable-next-line no-script-url
    expect(addresses("javascript:alert(1) mailto:me")).toEqual([]);
    // not in the middle of a word
    expect(addresses("xhttps://a.com")).toEqual([]);
  });

  it("trims the punctuation around an address", () => {
    expect(addresses("Go to https://a.com.")).toEqual(["https://a.com"]);
    expect(addresses("(see https://a.com/x)")).toEqual(["https://a.com/x"]);
    expect(addresses('"https://a.com", https://b.com!')).toEqual([
      "https://a.com",
      "https://b.com",
    ]);
    expect(addresses("https://en.wikipedia.org/wiki/X_(Y)")).toEqual([
      "https://en.wikipedia.org/wiki/X_(Y)",
    ]);
    expect(addresses("<https://a.com>")).toEqual(["https://a.com"]);
  });

  it("makes link runs, also across a soft line break", () => {
    const element = textElement("see https://\na.com now", {
      originalText: "see https://a.com now",
    });
    expect(getStyledLines(element)).toEqual([
      [
        { text: "see ", bold: false, italic: false, underline: false },
        {
          text: "https://",
          bold: false,
          italic: false,
          underline: false,
          link: "https://a.com",
        },
      ],
      [
        {
          text: "a.com",
          bold: false,
          italic: false,
          underline: false,
          link: "https://a.com",
        },
        { text: " now", bold: false, italic: false, underline: false },
      ],
    ]);
    // a text without addresses or formatting is drawn as plain text
    expect(getStyledLines(textElement("just text"))).toBe(null);
  });

  it("splits formatting runs at a link's edges", () => {
    const element = textElement("ab https://a.com", {
      textStyles: [{ start: 0, end: 16, bold: true }],
    });
    expect(
      getStyledLines(element)![0].map((run) => [run.text, run.bold, run.link]),
    ).toEqual([
      ["ab ", true, undefined],
      ["https://a.com", true, "https://a.com"],
    ]);
  });

  it("finds the link under a point", () => {
    // "see " is 40px, the address the next 130px, on the line from y 100 to 125
    const element = textElement("see https://a.com now\nnext line");
    expect(getTextLinkAtPoint(element, at(150, 110))).toBe("https://a.com");
    expect(getTextLinkAtPoint(element, at(145, 124))).toBe("https://a.com");
    expect(getTextLinkAtPoint(element, at(120, 110))).toBe(null);
    expect(getTextLinkAtPoint(element, at(290, 110))).toBe(null);
    // the next line
    expect(getTextLinkAtPoint(element, at(150, 130))).toBe(null);
    // outside the element
    expect(getTextLinkAtPoint(element, at(150, 90))).toBe(null);
  });

  it("follows the alignment and rotation", () => {
    // 130px of address in the middle of a 330px wide text
    const centered = textElement(`https://a.com\n${"x".repeat(33)}`, {
      textAlign: "center",
    });
    expect(getTextLinkAtPoint(centered, at(150, 110))).toBe(null);
    expect(getTextLinkAtPoint(centered, at(250, 110))).toBe("https://a.com");

    // upside down: the first line is at the bottom, mirrored
    const rotated = textElement(`https://a.com\n${"x".repeat(33)}`, {
      angle: Math.PI as Radians,
    });
    expect(getTextLinkAtPoint(rotated, at(150, 110))).toBe(null);
    expect(getTextLinkAtPoint(rotated, at(400, 140))).toBe("https://a.com");
  });
});
