import React from "react";
import { vi } from "vitest";

import { CURSOR_TYPE } from "@excalidraw/common";

import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { Keyboard, Pointer } from "./helpers/ui";
import { act, GlobalTestState, queryAllByText, render } from "./test-utils";

import type { MockInstance } from "vitest";

import type { ExcalidrawProps } from "../types";

const { h } = window;

const mouse = new Pointer("mouse");

// Web addresses in texts are links (see element/src/textLinks.ts). In tests
// text is measured at 10px per character: "see " is 40px, so the address
// covers x 60–190 of a text at x 20, on its line from y 20 to 45.
describe("links in texts", () => {
  let onLinkOpenSpy: ReturnType<typeof vi.fn>;
  let windowOpenSpy: MockInstance<typeof window.open>;

  const onLinkOpen: NonNullable<ExcalidrawProps["onLinkOpen"]> = (...args) => {
    onLinkOpenSpy(...args);
    args[1].preventDefault();
  };

  beforeEach(() => {
    onLinkOpenSpy = vi.fn();
    windowOpenSpy = vi.spyOn(window, "open").mockReturnValue(null);
    mouse.reset();
  });

  afterEach(() => {
    windowOpenSpy.mockRestore();
  });

  const addText = () => {
    const text = API.createElement({
      type: "text",
      text: "see https://a.com now",
      x: 20,
      y: 20,
    });
    API.setElements([text]);
    return text;
  };

  it("Ctrl/Cmd+click opens a link while editing, a click selects", async () => {
    await render(<Excalidraw onLinkOpen={onLinkOpen} />);
    const text = addText();

    mouse.moveTo(100, 30);
    mouse.clickAt(100, 30);
    expect(onLinkOpenSpy).not.toHaveBeenCalled();
    expect(h.state.selectedElementIds).toEqual({ [text.id]: true });

    act(() => h.setState({ selectedElementIds: {} }));
    Keyboard.withModifierKeys({ ctrl: true }, () => {
      mouse.moveTo(100, 30);
      expect(GlobalTestState.interactiveCanvas.style.cursor).toBe(
        CURSOR_TYPE.POINTER,
      );
      mouse.clickAt(100, 30);
    });
    expect(onLinkOpenSpy).toHaveBeenCalledTimes(1);
    expect(onLinkOpenSpy.mock.calls[0][0]).toMatchObject({
      id: text.id,
      link: "https://a.com",
    });
    expect(windowOpenSpy).not.toHaveBeenCalled();
    expect(h.state.selectedElementIds).toEqual({});

    // beside the address
    Keyboard.withModifierKeys({ ctrl: true }, () => {
      mouse.moveTo(40, 30);
      mouse.clickAt(40, 30);
    });
    expect(onLinkOpenSpy).toHaveBeenCalledTimes(1);
  });

  it("opens in a new tab without onLinkOpen", async () => {
    await render(<Excalidraw />);
    addText();
    Keyboard.withModifierKeys({ ctrl: true }, () => {
      mouse.moveTo(100, 30);
      mouse.clickAt(100, 30);
    });
    expect(windowOpenSpy).toHaveBeenCalledWith(undefined, "_blank");
  });

  it("a drag that starts on a link doesn't open it", async () => {
    await render(<Excalidraw onLinkOpen={onLinkOpen} />);
    addText();
    Keyboard.withModifierKeys({ ctrl: true }, () => {
      mouse.moveTo(100, 30);
      mouse.downAt(100, 30);
      mouse.moveTo(300, 200);
      mouse.upAt(300, 200);
    });
    expect(onLinkOpenSpy).not.toHaveBeenCalled();
  });

  it("a click opens a link in view mode", async () => {
    await render(<Excalidraw viewModeEnabled onLinkOpen={onLinkOpen} />);
    addText();
    mouse.moveTo(100, 30);
    expect(GlobalTestState.interactiveCanvas.style.cursor).toBe(
      CURSOR_TYPE.POINTER,
    );
    mouse.clickAt(100, 30);
    expect(onLinkOpenSpy).toHaveBeenCalledTimes(1);
    expect(onLinkOpenSpy.mock.calls[0][0].link).toBe("https://a.com");
  });

  it("the context menu on a link opens or copies it", async () => {
    await render(<Excalidraw onLinkOpen={onLinkOpen} />);
    addText();

    mouse.rightClickAt(40, 30);
    let menu = document.querySelector(".context-menu")!;
    expect(queryAllByText(menu as HTMLElement, "Open link")).toHaveLength(0);
    act(() => h.setState({ contextMenu: null }));

    mouse.rightClickAt(100, 30);
    menu = document.querySelector(".context-menu")!;
    expect(queryAllByText(menu as HTMLElement, "Copy link")).toHaveLength(1);
    act(() => {
      (queryAllByText(menu as HTMLElement, "Open link")[0] as HTMLElement)
        .closest("button")!
        .click();
    });
    expect(onLinkOpenSpy).toHaveBeenCalledTimes(1);
    expect(onLinkOpenSpy.mock.calls[0][0].link).toBe("https://a.com");
  });
});
