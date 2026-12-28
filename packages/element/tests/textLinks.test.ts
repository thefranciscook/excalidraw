import { arrayToMap, STICKY_NOTE_TEXT_ALIGN } from "@excalidraw/common";

import type { FontString } from "@excalidraw/element/types";

import {
  newElementWith,
  newStickyNoteElement,
  newTextElement,
  refreshTextDimensions,
} from "../src";
import { getStickyNoteLayout } from "../src/stickyNote";
import { getTextFromElements } from "../src/textElement";
import { getTextLinkAtPoint, getTextLinkIcons } from "../src/textLinkIcons";
import {
  findTextLinks,
  getShownText,
  mapShownTextToOriginal,
  setTextLinksExpanded,
  shortenTextLinks,
} from "../src/textLinks";
import { layoutTextLinks } from "../src/textLinksLayout";
import { getStyledLines } from "../src/textStyles";
import { wrapText } from "../src/textWrapping";

// text is measured at 10px a character in tests
const FONT = "10px Test" as FontString;
const LONG =
  "https://www.example.com/some/long/path/to-a-page.html?utm_source=a&utm_medium=b";
const SHORT = "https://example.com/a";

const hrefs = (text: string) => findTextLinks(text).map(({ href }) => href);
const addresses = (text: string) =>
  findTextLinks(text).map(({ start, end }) => text.slice(start, end));

describe("findTextLinks()", () => {
  it("finds web addresses, without the punctuation around them", () => {
    expect(addresses(`See ${SHORT}, or (${LONG}).`)).toEqual([SHORT, LONG]);
    expect(addresses("https://en.wikipedia.org/wiki/A_(b)")).toEqual([
      "https://en.wikipedia.org/wiki/A_(b)",
    ]);
    expect(addresses("a\nhttps://a.com\nhttp://b.com!")).toEqual([
      "https://a.com",
      "http://b.com",
    ]);
  });

  it("opens www. addresses with https", () => {
    expect(hrefs("www.example.com/x")).toEqual(["https://www.example.com/x"]);
  });

  it("leaves anything else alone", () => {
    expect(
      findTextLinks(
        "example.com me@www.example.com https:// ftp://a.b javascript:x",
      ),
    ).toEqual([]);
  });
});

describe("shortenTextLinks()", () => {
  it("shortens long addresses, and puts an icon after every one", () => {
    expect(shortenTextLinks(`See ${LONG} now`, FONT)).toBe(
      "See example.com/some/long/p…↗ now",
    );
    expect(shortenTextLinks(SHORT, FONT)).toBe(`${SHORT}↗`);
    expect(shortenTextLinks("no links", FONT)).toBe("no links");
  });

  it("doesn't add a second icon", () => {
    expect(shortenTextLinks(`${SHORT}↗`, FONT)).toBe(`${SHORT}↗`);
  });

  it("fits an address on a line, in a list too", () => {
    for (const text of [LONG, SHORT, `• ${LONG}`, `    1. ${LONG}`]) {
      const shown = getShownText({ id: "a" }, text, FONT, 200);
      const line = shown.split("\n").find((value) => value.includes("↗"))!;
      expect(line).toMatch(/example\.com.*↗$/);
      expect(line.length * 10).toBeLessThanOrEqual(200);
    }
  });

  it("keeps an address and its icon together when wrapping", () => {
    expect(
      wrapText("some words a-b.com/c-d…↗ more", FONT, 160).split("\n"),
    ).toEqual(["some words", "a-b.com/c-d…↗", "more"]);
    // even if it can't fit
    for (const line of wrapText("abcdefghij↗", FONT, 50).split("\n")) {
      expect(line).not.toBe("↗");
    }
  });

  it("shows addresses in full while the text is edited", () => {
    setTextLinksExpanded("a", true);
    expect(getShownText({ id: "a" }, LONG, FONT)).toBe(LONG);
    setTextLinksExpanded("a", false);
    expect(getShownText({ id: "a" }, LONG, FONT)).not.toBe(LONG);
  });
});

describe("mapShownTextToOriginal()", () => {
  it("maps the parts around and within shortened addresses", () => {
    const original = `See ${LONG} now, or ${SHORT}.`;
    const shown = shortenTextLinks(original, FONT);
    const { map, icons } = mapShownTextToOriginal(shown, original);
    expect(map[shown.indexOf("example")]).toBe(original.indexOf("example"));
    expect(map[shown.indexOf("…")]).toBe(
      original.indexOf("example") + shown.indexOf("…") - 4,
    );
    expect(map[shown.indexOf("now")]).toBe(original.indexOf("now"));
    expect(map[shown.length - 1]).toBe(original.length - 1);
    expect(icons.map(({ index }) => shown[index])).toEqual(["↗", "↗"]);
    expect(icons.map(({ link }) => link.href)).toEqual(hrefs(original));
  });

  it("maps a wrapped text, and one that shows its addresses in full", () => {
    const original = `one two ${LONG}\n${SHORT} x`;
    const shown = getShownText({ id: "a" }, original, FONT, 200);
    const mapped = mapShownTextToOriginal(shown, original);
    expect(mapped.icons).toHaveLength(2);
    expect(mapped.map[shown.length - 1]).toBe(original.length - 1);

    const full = wrapText(original, FONT, 200);
    const { map, icons } = mapShownTextToOriginal(full, original);
    expect(icons).toEqual([]);
    expect(map[full.length - 1]).toBe(original.length - 1);
  });
});

describe("texts with links", () => {
  const text = (originalText: string, props = {}) =>
    newTextElement({
      x: 100,
      y: 100,
      text: originalText,
      fontSize: 20,
      ...props,
    });
  const laidOut = (originalText: string, props = {}) => {
    const element = text(originalText, props);
    return newElementWith(
      element,
      refreshTextDimensions(element, null, new Map()) ?? {},
    );
  };

  it("finds the icon at a point, whatever the alignment and angle", () => {
    for (const textAlign of ["left", "center", "right"] as const) {
      const element = laidOut(`a longer first line\n${LONG}`, { textAlign });
      const [icon] = getTextLinkIcons(element);
      expect(icon.href).toBe(LONG);
      expect(icon.y).toBe(element.height / 2);
      const center = {
        x: element.x + icon.x + icon.width / 2,
        y: element.y + icon.y + icon.height / 2,
      };
      expect(getTextLinkAtPoint(element, center, 0)?.href).toBe(LONG);
      expect(
        getTextLinkAtPoint(element, { x: center.x - 60, y: center.y }, 0),
      ).toBeNull();

      // upside down, it's mirrored through the text's center
      const rotated = newElementWith(element, { angle: Math.PI as any });
      const hit = getTextLinkAtPoint(
        rotated,
        {
          x: 2 * element.x + element.width - center.x,
          y: 2 * element.y + element.height - center.y,
        },
        0,
      );
      expect(hit?.href).toBe(LONG);
    }
  });

  it("draws the icon as a run of its own, and keeps the formatting", () => {
    const element = newElementWith(laidOut(`${LONG} bold`), {
      textStyles: [
        { start: LONG.length + 1, end: LONG.length + 5, bold: true },
      ],
    });
    const [runs] = getStyledLines(element)!;
    expect(runs.find((run) => run.href)).toMatchObject({
      text: "↗",
      href: LONG,
    });
    expect(runs.filter((run) => run.bold).map((run) => run.text)).toEqual([
      "bold",
    ]);
  });

  it("copies the whole address", () => {
    expect(getTextFromElements([laidOut(LONG)])).toBe(LONG);
  });

  it("lays out older texts and notes, without a new version of them", () => {
    const free = text(LONG);
    const note = newStickyNoteElement({
      type: "stickynote",
      x: 0,
      y: 0,
      width: 250,
      height: 900,
      baseHeight: 250,
    });
    const label = text(LONG, {
      containerId: note.id,
      textAlign: STICKY_NOTE_TEXT_ALIGN,
    });
    const elements = [
      free,
      newElementWith(note, { boundElements: [{ type: "text", id: label.id }] }),
      label,
      text("no links"),
    ];
    const next = arrayToMap(layoutTextLinks(elements)!);
    for (const element of elements) {
      expect(next.get(element.id)!.version).toBe(element.version);
    }
    expect(next.get(free.id)!.width).toBeLessThan(free.width);
    expect(next.get(note.id)!.height).toBe(250);
    expect(next.get(label.id)).toMatchObject({
      originalText: LONG,
      text: getStickyNoteLayout(note, label).text!.text,
    });
    expect(next.get(elements[3].id)).toBe(elements[3]);
    expect(layoutTextLinks([...next.values()])).toBeNull();
  });
});
