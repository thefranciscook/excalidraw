import { COLOR_PALETTE, KEYS } from "@excalidraw/common";

import type {
  ExcalidrawTextElement,
  NonDeleted,
} from "@excalidraw/element/types";

import { Excalidraw, exportScene } from "../index";
import { restoreElements } from "../data/restore";

import { API } from "./helpers/api";
import { Keyboard, Pointer, UI } from "./helpers/ui";
import { getTextEditor, updateTextEditor } from "./queries/dom";
import { fireEvent, render, unmountComponent, waitFor } from "./test-utils";

const { h } = window;
const mouse = new Pointer("mouse");

unmountComponent();

const getText = () =>
  h.elements.find(
    (element): element is NonDeleted<ExcalidrawTextElement> =>
      element.type === "text",
  )!;

const pressInEditor = (
  editor: HTMLTextAreaElement,
  key: string,
  modifiers: { shift?: boolean } = {},
) =>
  fireEvent.keyDown(editor, {
    key,
    ctrlKey: true,
    shiftKey: !!modifiers.shift,
  });

describe("text formatting", () => {
  beforeEach(async () => {
    await render(<Excalidraw handleKeyboardGlobally={true} />);
  });

  describe("in the text editor", () => {
    const openEditor = async (text: string) => {
      UI.clickTool("text");
      mouse.clickAt(100, 100);
      const editor = await getTextEditor();
      updateTextEditor(editor, text);
      return editor;
    };

    it("formats the selected part of the text", async () => {
      const editor = await openEditor("Hello bold world");

      editor.setSelectionRange(6, 10);
      pressInEditor(editor, KEYS.B);
      editor.setSelectionRange(11, 16);
      pressInEditor(editor, KEYS.U);

      expect(getText().textStyles).toEqual([
        { start: 6, end: 10, bold: true },
        { start: 11, end: 16, underline: true },
      ]);

      // the textarea's glyphs are hidden, the mirror shows the formatting
      const mirror = document.querySelector(".excalidraw-wysiwyg-mirror")!;
      expect((mirror as HTMLElement).style.display).toBe("block");
      expect(
        Array.from(mirror.querySelectorAll("span")).map((span) => [
          span.textContent,
          span.dataset.textStyle,
        ]),
      ).toEqual([
        ["Hello ", ""],
        ["bold", "bold"],
        [" ", ""],
        ["world", "underline"],
      ]);

      // toggles off when all of the selection has the style
      editor.setSelectionRange(7, 9);
      pressInEditor(editor, KEYS.B);
      expect(getText().textStyles?.filter((range) => range.bold)).toEqual([
        { start: 6, end: 7, bold: true },
        { start: 9, end: 10, bold: true },
      ]);

      Keyboard.exitTextEditor(editor);
      expect(getText().textStyles).toEqual([
        { start: 6, end: 7, bold: true },
        { start: 9, end: 10, bold: true },
        { start: 11, end: 16, underline: true },
      ]);
      expect(document.querySelector(".excalidraw-wysiwyg-mirror")).toBe(null);
    });

    it("keeps the formatting on the same characters while typing", async () => {
      const editor = await openEditor("Hello bold world");
      editor.setSelectionRange(6, 10);
      pressInEditor(editor, KEYS.I);

      // typed before
      updateTextEditor(editor, "Oh, Hello bold world");
      expect(getText().textStyles).toEqual([
        { start: 10, end: 14, italic: true },
      ]);

      // typed at the end of the italic run continues it
      editor.setSelectionRange(14, 14);
      fireEvent.change(editor, { target: { value: "Oh, Hello bolder world" } });
      editor.setSelectionRange(16, 16);
      fireEvent.input(editor);
      expect(getText().textStyles).toEqual([
        { start: 10, end: 16, italic: true },
      ]);
    });

    it("applies a style toggled at a collapsed caret to typed text", async () => {
      const editor = await openEditor("Hello");
      editor.setSelectionRange(5, 5);
      pressInEditor(editor, KEYS.B);
      expect(getText().textStyles).toBe(undefined);

      fireEvent(editor, new InputEvent("beforeinput"));
      updateTextEditor(editor, "Hello you");
      expect(getText().textStyles).toEqual([{ start: 5, end: 9, bold: true }]);
    });

    it("undoes & redoes formatting toggles", async () => {
      const editor = await openEditor("Hello bold world");
      editor.setSelectionRange(6, 10);
      pressInEditor(editor, KEYS.B);
      expect(getText().textStyles).toEqual([{ start: 6, end: 10, bold: true }]);

      pressInEditor(editor, KEYS.Z);
      expect(getText().textStyles).toEqual([]);

      pressInEditor(editor, KEYS.Z, { shift: true });
      expect(getText().textStyles).toEqual([{ start: 6, end: 10, bold: true }]);
    });

    it("prevents the browser's own shortcuts", async () => {
      const editor = await openEditor("Hello");
      editor.setSelectionRange(0, 5);
      const event = new KeyboardEvent("keydown", {
        key: KEYS.U,
        ctrlKey: true,
        cancelable: true,
        bubbles: true,
      });
      editor.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    });
  });

  describe("with text selected on the canvas", () => {
    it("toggles the style of the whole text of the selected texts", () => {
      const text1 = API.createElement({ type: "text", text: "Hello" });
      const text2 = {
        ...API.createElement({ type: "text", text: "World" }),
        textStyles: [{ start: 0, end: 2, bold: true as const }],
      };
      API.setElements([text1, text2]);
      API.setSelectedElements([text1, text2]);

      Keyboard.withModifierKeys({ ctrl: true }, () => {
        Keyboard.keyPress(KEYS.B);
      });
      expect(
        h.elements.map(
          (element) => (element as ExcalidrawTextElement).textStyles,
        ),
      ).toEqual([
        [{ start: 0, end: 5, bold: true }],
        [{ start: 0, end: 5, bold: true }],
      ]);

      // all bold → removes it
      Keyboard.withModifierKeys({ ctrl: true }, () => {
        Keyboard.keyPress(KEYS.B);
      });
      expect(
        h.elements.map(
          (element) => (element as ExcalidrawTextElement).textStyles,
        ),
      ).toEqual([[], []]);

      Keyboard.undo();
      expect(
        h.elements.map(
          (element) => (element as ExcalidrawTextElement).textStyles,
        ),
      ).toEqual([
        [{ start: 0, end: 5, bold: true }],
        [{ start: 0, end: 5, bold: true }],
      ]);
    });

    it("formats the label of a selected container", () => {
      const container = API.createElement({ type: "rectangle" });
      const label = API.createElement({
        type: "text",
        text: "Label",
        containerId: container.id,
      });
      const boundContainer = {
        ...container,
        boundElements: [{ type: "text" as const, id: label.id }],
      };
      API.setElements([boundContainer, label]);
      API.setSelectedElements([boundContainer]);

      Keyboard.withModifierKeys({ ctrl: true }, () => {
        Keyboard.keyPress(KEYS.I);
      });
      expect(getText().textStyles).toEqual([
        { start: 0, end: 5, italic: true },
      ]);
    });

    it("leaves the plain tool shortcuts alone", () => {
      const text = API.createElement({ type: "text", text: "Hello" });
      API.setElements([text]);
      API.setSelectedElements([text]);

      Keyboard.keyPress(KEYS.B);
      expect(getText().textStyles).toBe(undefined);
    });
  });

  it("sanitizes formatting on restore", () => {
    const [text] = restoreElements(
      [
        {
          ...API.createElement({ type: "text", text: "Hello" }),
          textStyles: [
            { start: 3, end: 99, bold: true },
            { start: 1, end: 1, italic: true },
            { start: 0, end: 3, bold: true },
          ],
        },
        {
          ...API.createElement({ type: "text", text: "Plain" }),
          textStyles: [{ start: 0, end: 5 }],
        },
      ],
      null,
    ) as ExcalidrawTextElement[];

    expect(text.textStyles).toEqual([{ start: 0, end: 5, bold: true }]);
    expect(
      "textStyles" in
        restoreElements(
          [API.createElement({ type: "text", text: "Plain" })],
          null,
        )[0],
    ).toBe(false);
  });

  it("exports formatted runs to SVG", async () => {
    const text = {
      ...API.createElement({ type: "text", text: "Hello bold italic" }),
      textStyles: [
        { start: 6, end: 10, bold: true as const, underline: true as const },
        { start: 11, end: 17, italic: true as const },
      ],
    };

    const svg = await exportScene({
      type: "svg",
      data: { elements: [text], files: null },
      config: { canvasBackgroundColor: false, skipInliningFonts: true },
    });

    expect(
      Array.from(svg.querySelectorAll("tspan")).map((tspan) => [
        tspan.textContent,
        tspan.getAttribute("stroke") ? "bold" : "",
        tspan.getAttribute("font-style") ?? "",
        tspan.getAttribute("text-decoration") ?? "",
      ]),
    ).toEqual([
      ["Hello ", "", "", ""],
      ["bold", "bold", "", "underline"],
      [" ", "", "", ""],
      ["italic", "", "italic", ""],
    ]);
  });

  describe("colors", () => {
    const RED = COLOR_PALETTE.red[4];
    const GREEN = COLOR_PALETTE.green[4];

    const pick = (color: string) => UI.clickOnTestId(`color-top-pick-${color}`);
    const activePick = () =>
      document
        .querySelector(".color-picker__top-picks .active")
        ?.getAttribute("title");

    const editText = async (value: string) => {
      const text = API.createElement({ type: "text", text: value, id: "text" });
      API.setElements([text]);
      mouse.doubleClickAt(text.x + 5, text.y + 5);
      return getTextEditor();
    };

    it("color just the selected part, as shown in the picker", async () => {
      const editor = await editText("Hello red world");
      const { strokeColor } = getText();
      const defaultColor = h.state.currentItemStrokeColor;

      editor.setSelectionRange(6, 9);
      pick(RED);
      expect(getText()).toMatchObject({
        strokeColor,
        textStyles: [{ start: 6, end: 9, color: RED }],
      });
      expect(h.state.currentItemStrokeColor).toBe(defaultColor);
      expect([editor.selectionStart, editor.selectionEnd]).toEqual([6, 9]);
      expect(activePick()).toBe(RED);
      const mirror = document.querySelector(".excalidraw-wysiwyg-mirror")!;
      expect(
        Array.from(mirror.querySelectorAll("span")).map(
          (span) => !!span.style.color,
        ),
      ).toEqual([false, true, false]);

      // elsewhere, it's the text's own
      editor.setSelectionRange(0, 5);
      await waitFor(() => expect(activePick()).toBe(strokeColor));

      // undone like other formatting
      pressInEditor(editor, KEYS.Z);
      expect(getText().textStyles).toEqual([]);
      pressInEditor(editor, KEYS.Z, { shift: true });
      expect(getText().textStyles).toHaveLength(1);

      // its own color again
      editor.setSelectionRange(6, 9);
      pick(strokeColor);
      expect(getText().textStyles).toEqual([]);
    });

    it("are kept when the text's own color changes at the caret", async () => {
      const editor = await editText("Hello red world");
      editor.setSelectionRange(6, 9);
      pick(RED);
      editor.setSelectionRange(2, 2);
      pick(GREEN);
      expect(getText()).toMatchObject({
        strokeColor: GREEN,
        textStyles: [{ start: 6, end: 9, color: RED }],
      });
    });

    it("are replaced by a color for all of the text", async () => {
      const editor = await editText("Hello red world");
      editor.setSelectionRange(6, 9);
      pressInEditor(editor, KEYS.B);
      pick(RED);
      editor.setSelectionRange(0, editor.value.length);
      pick(GREEN);
      const bold = [{ start: 6, end: 9, bold: true }];
      expect(getText()).toMatchObject({ strokeColor: GREEN, textStyles: bold });

      // the same with the text selected
      editor.setSelectionRange(0, 5);
      pick(RED);
      Keyboard.keyPress(KEYS.ESCAPE, editor);
      expect(getText().textStyles).toHaveLength(2);
      API.setSelectedElements([getText()]);
      pick(RED);
      expect(getText()).toMatchObject({ strokeColor: RED, textStyles: bold });
    });

    it("are exported to SVG, the icon of a link in the color of the link", async () => {
      const link = "https://example.com/a";
      const text = {
        ...API.createElement({ type: "text", text: `${link}\u2197 red` }),
        originalText: `${link} red`,
        textStyles: [
          { start: 0, end: link.length, color: GREEN },
          { start: link.length + 1, end: link.length + 4, color: RED },
        ],
      };
      const data = { elements: [text], files: null };
      const svg = await exportScene({
        type: "svg",
        data,
        config: { canvasBackgroundColor: false, skipInliningFonts: true },
      });
      expect(
        Array.from(svg.querySelectorAll("tspan")).map((tspan) => [
          tspan.textContent,
          tspan.getAttribute("fill"),
        ]),
      ).toEqual([
        [link, GREEN],
        ["\u2197", "none"],
        [" ", null],
        ["red", RED],
      ]);
      expect(svg.querySelector("a path")?.getAttribute("stroke")).toBe(GREEN);
    });
  });
});
