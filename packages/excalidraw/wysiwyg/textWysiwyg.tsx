import {
  CODES,
  KEYS,
  CLASSES,
  POINTER_BUTTON,
  THEME,
  isWritableElement,
  getFontString,
  getFontFamilyString,
  isDarwin,
  isTestEnv,
  viewportCoordsToSceneCoords,
  MIME_TYPES,
  applyDarkModeFilter,
  isRTL,
  hasRTLChars,
  getTextStyleShortcut,
} from "@excalidraw/common";
import { pointFrom, pointRotateRads, type Radians } from "@excalidraw/math";

import {
  BOLD_STROKE_RATIO,
  getStyledLines,
  getStyledRuns,
  getTextFromElements,
  findTextLinks,
  getTextColor,
  getBaseFontSize,
  getScaledTextLayout,
  getShownText,
  getTextScale,
  getTextStyleAt,
  hasTextLinks,
  layoutScaledText,
  mapShownTextToOriginal,
  setTextLinksExpanded,
  getUnderlineMetrics,
  originalContainerCache,
  parseMarkdownStrikethrough,
  remapTextStyles,
  setTextColor,
  setTextScale,
  setTextStyle,
  TEXT_STYLES,
  toggleTextStyle,
  updateBoundElements,
  updateOriginalContainerCache,
} from "@excalidraw/element";

import { LinearElementEditor } from "@excalidraw/element";
import { bumpVersion } from "@excalidraw/element";
import {
  getBoundTextElementId,
  getContainerElement,
  getTextElementAngle,
  redrawTextBoundingBox,
  getBoundTextMaxHeight,
  getBoundTextMaxWidth,
  computeContainerDimensionForBoundText,
  computeBoundTextPosition,
  getBoundTextElement,
} from "@excalidraw/element";
import { getTextWidth } from "@excalidraw/element";
import { getLineHeightInPx } from "@excalidraw/element";
import { getLineWidth } from "@excalidraw/element";
import { normalizeText } from "@excalidraw/element";
import { wrapText } from "@excalidraw/element";
import { getWrappedTextLines } from "@excalidraw/element";
import {
  isArrowElement,
  isBoundToContainer,
  isStickyNoteElement,
  isTextElement,
} from "@excalidraw/element";

import type {
  ScaledTextLayout,
  StyledRun,
  TextStyleFlags,
} from "@excalidraw/element";

import type {
  ExcalidrawLinearElement,
  ExcalidrawTextElementWithContainer,
  ExcalidrawTextElement,
  NonDeleted,
  ExcalidrawTextContainer,
  TextStyle,
} from "@excalidraw/element/types";

import { actionSaveFileToDisk, actionSaveToActiveFile } from "../actions";

import {
  parseClipboard,
  parseDataTransferEvent,
  parseDataTransferEventMimeTypes,
} from "../clipboard";
import {
  actionDecreaseFontSize,
  actionIncreaseFontSize,
} from "../actions/actionProperties";
import {
  actionResetZoom,
  actionZoomIn,
  actionZoomOut,
} from "../actions/actionCanvas";

import { getScaledTextPositions, getWordAt } from "./scaledText";
import { editorSelectionStyleAtom } from "./selectionStyle";

import {
  getAutoBulletEdit,
  getMarkdownStrikethroughEdit,
  getBackspaceEdit,
  getDeleteEdit,
  getEnterEdit,
  getToggleBulletsEdit,
} from "./textEditing";

import type { ParsedDataTranferList } from "../clipboard";

import type { ScaledTextPositions } from "./scaledText";
import type { EditorSelectionStyle } from "./selectionStyle";
import type { TextEdit } from "./textEditing";

import type App from "../components/App";
import type { AppState } from "../types";

/**
 * How much further than the browser's caret reveal the canvas pans, in
 * screen px: text typed past the viewport's edge comes back with this much
 * room to spare, instead of flush against the edge.
 */
export const CARET_FOLLOW_PADDING = 5;

/**
 * The editor is scaled and rotated about the text's center (its transform
 * origin), as the canvas draws the text. The zoom puts that center at half
 * the *scaled* size from the box's top-left, while the origin sits at half
 * the unscaled size — the translate makes up the difference.
 */
const getTransform = (
  width: number,
  height: number,
  angle: number,
  appState: AppState,
) => {
  const { zoom } = appState;
  const degree = (180 * angle) / Math.PI;
  const translateX = (width * (zoom.value - 1)) / 2;
  const translateY = (height * (zoom.value - 1)) / 2;
  return `translate(${translateX}px, ${translateY}px) scale(${zoom.value}) rotate(${degree}deg)`;
};

const getLineDirection = (text: string, offset: number) => {
  const hardLineStart = text.lastIndexOf("\n", Math.max(0, offset - 1)) + 1;
  const hardLineEnd = text.indexOf("\n", offset);
  const hardLineText = text.slice(
    hardLineStart,
    hardLineEnd === -1 ? text.length : hardLineEnd,
  );

  return isRTL(hardLineText) ? "rtl" : "ltr";
};

/** the lines of a text as it shows, with their offsets in it */
const getTextLines = (text: string) => {
  let start = 0;
  return text.split("\n").map((line) => {
    const end = start + line.length;
    const range = { text: line, start, end };
    start = end + 1;
    return range;
  });
};

const getCaretBoundaryOffsets = (text: string) => {
  const offsets = [0];
  let offset = 0;

  for (const char of Array.from(text)) {
    offset += char.length;
    offsets.push(offset);
  }

  return offsets;
};

type NativeLineLayout = {
  text: string;
  font: ReturnType<typeof getFontString>;
  lineHeightPx: number;
  direction: "ltr" | "rtl";
  ownerDocument: Document;
};

/**
 * Where the caret shows at each of `offsets` into a line of text, as the
 * browser lays the line out, bidirectionally: the x of each (px, from the
 * viewport's left), and of the line's left edge. Null where it can't tell.
 */
const measureNativeLineCaretPositions = ({
  text,
  font,
  lineHeightPx,
  direction,
  ownerDocument,
  offsets,
}: NativeLineLayout & { offsets: readonly number[] }) => {
  if (
    !text ||
    !ownerDocument.body ||
    typeof ownerDocument.createRange !== "function"
  ) {
    return null;
  }

  const mirror = ownerDocument.createElement("div");
  const textNode = ownerDocument.createTextNode(text);
  const range = ownerDocument.createRange();
  const positions: number[] = [];

  mirror.dir = direction;
  Object.assign(mirror.style, {
    position: "fixed",
    top: "0",
    left: "0",
    margin: 0,
    padding: 0,
    border: 0,
    opacity: "0",
    pointerEvents: "none",
    whiteSpace: "pre",
    font,
    lineHeight: `${lineHeightPx}px`,
  });
  mirror.append(textNode);
  ownerDocument.body.append(mirror);

  try {
    range.selectNodeContents(textNode);
    const { left } = range.getBoundingClientRect();
    for (const offset of offsets) {
      range.setStart(textNode, offset);
      range.setEnd(textNode, offset);
      const caretRect = range.getBoundingClientRect();

      if (!Number.isFinite(caretRect.left)) {
        return null;
      }

      positions.push(caretRect.left);
    }
    return { left, positions };
  } catch {
    return null;
  } finally {
    mirror.remove();
  }
};

const getLineCaretOffsetFromNativeLayout = ({
  targetX,
  ...layout
}: NativeLineLayout & { targetX: number }) => {
  const offsets = getCaretBoundaryOffsets(layout.text);
  const positions = measureNativeLineCaretPositions({
    ...layout,
    offsets,
  })?.positions;
  if (!positions) {
    return null;
  }

  const leftEdge = Math.min(...positions);
  let closestOffset = offsets[0];
  let closestDistance = Infinity;

  for (let index = 0; index < offsets.length; index++) {
    const distance = Math.abs(positions[index] - leftEdge - targetX);

    if (distance < closestDistance) {
      closestDistance = distance;
      closestOffset = offsets[index];
    }
  }

  return closestOffset;
};

/**
 * Where the caret shows at `offset` into a line of text, as the browser lays
 * the line out, bidirectionally: px from the line's left edge; null where it
 * can't tell.
 */
const getLineCaretXFromNativeLayout = ({
  offset,
  ...layout
}: NativeLineLayout & { offset: number }) => {
  const measured = measureNativeLineCaretPositions({
    ...layout,
    offsets: [offset],
  });
  return measured ? measured.positions[0] - measured.left : null;
};

type SubmitHandler = () => void;

export const textWysiwyg = ({
  onChange,
  onSubmit,
  getViewportCoords,
  element,
  canvas,
  excalidrawContainer,
  app,
  autoSelect = true,
  initialCaretSceneCoords = null,
  initialSelection = null,
}: {
  /**
   * textWysiwyg only deals with `originalText`
   *
   * Note: `text`, which can be wrapped and therefore different from `originalText`,
   *       is derived from `originalText`
   */
  onChange?: (data: {
    nextOriginalText: string;
    textStyles: ExcalidrawTextElement["textStyles"];
  }) => void;
  onSubmit: (data: {
    viaKeyboard: boolean;
    nextOriginalText: string;
    textStyles: ExcalidrawTextElement["textStyles"];
  }) => void;
  getViewportCoords: (x: number, y: number) => [number, number];
  element: ExcalidrawTextElement;
  canvas: HTMLCanvasElement;
  excalidrawContainer: HTMLDivElement | null;
  app: App;
  autoSelect?: boolean;
  initialCaretSceneCoords?: { x: number; y: number } | null;
  /** range of `originalText` to select (takes precedence over the caret) */
  initialSelection?: { start: number; end: number } | null;
}): SubmitHandler => {
  // the editor shows (and lays out) addresses in full
  const shownText = element.text;
  setTextLinksExpanded(element.id, true);

  const ownerDocument = excalidrawContainer?.ownerDocument ?? document;
  const ownerWindow = ownerDocument.defaultView ?? window;
  // the editor's box: the part of the canvas a caret is revealed into (see
  // onEditorBoxScroll)
  const editorBox =
    excalidrawContainer?.querySelector<HTMLDivElement>(
      ".excalidraw-textEditorContainer",
    ) ?? null;

  /**
   * Keeps the editor's box off the sidebar, so a caret behind the sidebar
   * is outside the box and gets revealed like one past the viewport's edge.
   * Returns the box's left inset, which the editor's position is relative
   * to.
   */
  const updateEditorBoxInsets = () => {
    if (!editorBox) {
      return 0;
    }
    const { left, right } = app.viewport.getSidebarInsets();
    editorBox.style.left = `${left}px`;
    editorBox.style.right = `${right}px`;
    return left;
  };
  let currentTextLayout: {
    angle: Radians;
    font: ReturnType<typeof getFontString>;
    height: number;
    lineHeightPx: number;
    textAlign: ExcalidrawTextElement["textAlign"];
    width: number;
    x: number;
    y: number;
  } | null = null;

  const textPropertiesUpdated = (
    updatedTextElement: ExcalidrawTextElement,
    editable: HTMLTextAreaElement,
  ) => {
    if (!editable.style.fontFamily || !editable.style.fontSize) {
      return false;
    }
    const currentFont = editable.style.fontFamily.replace(/"/g, "");
    if (
      getFontFamilyString({ fontFamily: updatedTextElement.fontFamily }) !==
      currentFont
    ) {
      return true;
    }
    if (`${updatedTextElement.fontSize}px` !== editable.style.fontSize) {
      return true;
    }
    return false;
  };

  let LAST_THEME = app.state.theme;

  const updateWysiwygStyle = () => {
    LAST_THEME = app.state.theme;

    const appState = app.state;
    const updatedTextElement = app.scene.getElement<
      NonDeleted<ExcalidrawTextElement>
    >(element.id);

    if (!updatedTextElement) {
      return;
    }
    const { textAlign, verticalAlign } = updatedTextElement;
    const elementsMap = app.scene.getNonDeletedElementsMap();
    if (updatedTextElement && isTextElement(updatedTextElement)) {
      let coordX = updatedTextElement.x;
      let coordY = updatedTextElement.y;
      const container = getContainerElement<
        NonDeleted<ExcalidrawTextElement>,
        NonDeleted<ExcalidrawTextContainer>
      >(updatedTextElement, app.scene.getNonDeletedElementsMap());

      let width = updatedTextElement.width;

      // set to element height by default since that's
      // what is going to be used for unbounded text
      let height = updatedTextElement.height;

      let maxHeight = updatedTextElement.height;

      if (container && updatedTextElement.containerId) {
        if (isArrowElement(container)) {
          const boundTextCoords =
            LinearElementEditor.getBoundTextElementPosition(
              container,
              updatedTextElement as ExcalidrawTextElementWithContainer,
              elementsMap,
            );
          coordX = boundTextCoords.x;
          coordY = boundTextCoords.y;
        }
        maxHeight = getBoundTextMaxHeight(
          container,
          updatedTextElement as ExcalidrawTextElementWithContainer,
        );

        if (isStickyNoteElement(container)) {
          // the sticky fit (App.updateElement) owns the note's height; the
          // editor only mirrors the fitted label's position
          const { x, y } = computeBoundTextPosition(
            container,
            updatedTextElement as ExcalidrawTextElementWithContainer,
            elementsMap,
          );
          coordX = x;
          coordY = y;
        } else {
          const propertiesUpdated = textPropertiesUpdated(
            updatedTextElement,
            editable,
          );

          let originalContainerData;
          if (propertiesUpdated) {
            originalContainerData = updateOriginalContainerCache(
              container.id,
              container.height,
            );
          } else {
            originalContainerData = originalContainerCache[container.id];
            if (!originalContainerData) {
              originalContainerData = updateOriginalContainerCache(
                container.id,
                container.height,
              );
            }
          }

          // autogrow container height if text exceeds
          if (!isArrowElement(container) && height > maxHeight) {
            const targetContainerHeight = computeContainerDimensionForBoundText(
              height,
              container.type,
            );

            app.scene.mutateElement(container, {
              height: targetContainerHeight,
            });
            updateBoundElements(container, app.scene, {
              renderEnvironment: app.renderEnvironment,
            });
            return;
          } else if (
            // autoshrink container height until original container height
            // is reached when text is removed
            !isArrowElement(container) &&
            container.height > originalContainerData.height &&
            height < maxHeight
          ) {
            const targetContainerHeight = computeContainerDimensionForBoundText(
              height,
              container.type,
            );
            app.scene.mutateElement(container, {
              height: targetContainerHeight,
            });
            updateBoundElements(container, app.scene, {
              renderEnvironment: app.renderEnvironment,
            });
          } else {
            const { x, y } = computeBoundTextPosition(
              container,
              updatedTextElement as ExcalidrawTextElementWithContainer,
              elementsMap,
            );
            coordX = x;
            coordY = y;
          }
        }
      }
      const [viewportX, viewportY] = getViewportCoords(coordX, coordY);
      const angle = getTextElementAngle(updatedTextElement, container);

      // The editor box is the text's, never cut to the viewport: a caret past
      // the viewport's edge is revealed by panning the canvas (see
      // onEditorBoxScroll), and the editor stays on its text.
      if (container) {
        width += 0.5;
      }

      // add 5% buffer otherwise it causes wysiwyg to jump
      height *= 1.05;

      const font = getFontString(updatedTextElement);
      const editorBoxLeft = updateEditorBoxInsets();

      // a free text that stopped growing at the viewport's width (see
      // AppText.getMaxTextWidth) wraps from then on, and so does its editor
      if (
        !updatedTextElement.autoResize &&
        editable.style.whiteSpace !== "pre-wrap"
      ) {
        editable.style.whiteSpace = "pre-wrap";
        editable.style.wordBreak = "break-word";
      }

      Object.assign(editable.style, {
        font,
        // must be defined *after* font ¯\_(ツ)_/¯
        lineHeight: updatedTextElement.lineHeight,
        width: `${width}px`,
        height: `${height}px`,
        left: `${viewportX - editorBoxLeft}px`,
        top: `${viewportY}px`,
        // about the text's center, whatever size the box itself ends up
        // (the 5% buffer) — see getTransform
        transformOrigin: `${updatedTextElement.width / 2}px ${
          updatedTextElement.height / 2
        }px`,
        transform: getTransform(
          updatedTextElement.width,
          updatedTextElement.height,
          angle,
          appState,
        ),
        textAlign,
        verticalAlign,
        color: applyDarkModeFilter(
          updatedTextElement.strokeColor,
          appState.theme === THEME.DARK,
        ),
        opacity: updatedTextElement.opacity / 100,
      });
      const scaledText = layoutEditedScaledText(updatedTextElement, container);
      if (scaledText) {
        // (the textarea's own lines don't show)
        editable.style.height = `${Math.max(
          height,
          scaledText.layout.height,
        )}px`;
      }
      // the browser breaks long addresses elsewhere than the canvas does, which
      // can take it another line: show it, rather than cut it off
      if (
        !scaledText &&
        editable.style.whiteSpace === "pre-wrap" &&
        editable.scrollHeight > editable.clientHeight
      ) {
        editable.style.height = `${editable.scrollHeight}px`;
      }
      currentTextLayout = {
        angle: angle as Radians,
        font,
        height: updatedTextElement.height,
        lineHeightPx: getLineHeightInPx(
          updatedTextElement.fontSize,
          updatedTextElement.lineHeight,
        ),
        textAlign,
        width: updatedTextElement.width,
        x: coordX,
        y: coordY,
      };
      editable.scrollTop = 0;
      // For some reason updating font attribute doesn't set font family
      // hence updating font family explicitly for test environment
      if (isTestEnv()) {
        editable.style.fontFamily = getFontFamilyString(updatedTextElement);
      }

      syncMirror(updatedTextElement.fontSize, scaledText);

      app.scene.mutateElement(updatedTextElement, { x: coordX, y: coordY });
    }
  };

  const editable = ownerDocument.createElement("textarea");

  editable.dir = "auto";
  editable.tabIndex = 0;
  editable.dataset.type = "wysiwyg";
  // prevent line wrapping on Safari
  editable.wrap = "off";
  editable.classList.add("excalidraw-wysiwyg");

  let whiteSpace = "pre";
  let wordBreak = "normal";

  if (isBoundToContainer(element) || !element.autoResize) {
    whiteSpace = "pre-wrap";
    wordBreak = "break-word";
  }
  Object.assign(editable.style, {
    position: "absolute",
    display: "inline-block",
    minHeight: "1em",
    backfaceVisibility: "hidden",
    margin: 0,
    padding: 0,
    border: 0,
    outline: 0,
    resize: "none",
    background: "transparent",
    overflow: "hidden",
    // must be specified because in dark mode canvas creates a stacking context
    zIndex: "var(--zIndex-wysiwyg)",
    wordBreak,
    // prevent line wrapping (`whitespace: nowrap` doesn't work on FF)
    whiteSpace,
    overflowWrap: "break-word",
    boxSizing: "content-box",
  });
  editable.value = element.originalText;

  // ---------------------------------------------------------------------------
  // formatting (bold / italic / underline / strikethrough, colors and sizes of
  // parts of the text)
  // ---------------------------------------------------------------------------

  /** the editor's formatting, the source of truth while editing */
  let textStyles = element.textStyles;
  /** the text `textStyles` currently apply to */
  let styledValue = editable.value;
  /** formatting for the next characters typed at a collapsed caret */
  let pendingStyle: { at: number; flags: TextStyleFlags } | null = null;
  /** selection right before the latest input */
  let selectionBeforeInput: { start: number; end: number } | null = null;

  /**
   * Formatting toggles, undone / redone by Ctrl/Cmd+Z / Shift+Z as long as
   * the text hasn't changed since (text edits use the browser's own undo).
   */
  type StyleHistoryEntry = {
    value: string;
    before: ExcalidrawTextElement["textStyles"];
    after: ExcalidrawTextElement["textStyles"];
  };
  const styleUndoStack: StyleHistoryEntry[] = [];
  const styleRedoStack: StyleHistoryEntry[] = [];

  /**
   * The textarea can't show mixed styles: when the text is formatted, its
   * glyphs are hidden (its caret & selection stay), and this mirror, laid
   * out the same, shows the formatted text underneath. All the formatting but
   * sizes keeps glyph advances (see `textStyles.ts`), so both lay out the
   * same. With parts of other sizes, the mirror shows the text laid out as on
   * the canvas, with its caret and selection (see `scaledText`).
   */
  const mirror = ownerDocument.createElement("div");
  mirror.classList.add("excalidraw-wysiwyg-mirror");
  mirror.setAttribute("aria-hidden", "true");
  mirror.dir = "auto";
  Object.assign(mirror.style, {
    position: "absolute",
    display: "none",
    margin: 0,
    padding: 0,
    border: 0,
    overflow: "hidden",
    pointerEvents: "none",
    userSelect: "none",
    boxSizing: "content-box",
    zIndex: "var(--zIndex-wysiwyg)",
  });

  /** in order: `lineHeight` must come after `font` */
  const MIRRORED_STYLES = [
    "font",
    "fontFamily",
    "lineHeight",
    "width",
    "height",
    "minHeight",
    "left",
    "top",
    "transformOrigin",
    "transform",
    "textAlign",
    "color",
    "opacity",
    "whiteSpace",
    "wordBreak",
    "overflowWrap",
    "backfaceVisibility",
  ] as const;

  let renderedMirror: {
    value: string;
    textStyles: ExcalidrawTextElement["textStyles"];
    fontSize: number;
    theme: AppState["theme"];
  } | null = null;

  /** a run of the text, `fontSize` being the text's own */
  const createMirrorRun = (run: StyledRun, fontSize: number) => {
    const span = ownerDocument.createElement("span");
    span.textContent = run.text;
    span.dataset.textStyle = TEXT_STYLES.filter((style) => run[style]).join(
      " ",
    );
    if (run.color) {
      span.style.color = applyDarkModeFilter(
        run.color,
        app.state.theme === THEME.DARK,
      );
    }
    if (run.bold) {
      span.style.setProperty(
        "-webkit-text-stroke",
        `${fontSize * BOLD_STROKE_RATIO}px currentColor`,
      );
      span.style.setProperty("paint-order", "stroke fill");
    }
    if (run.italic) {
      span.style.fontStyle = "italic";
    }
    if (run.underline || run.strikethrough) {
      const { thickness } = getUnderlineMetrics(fontSize);
      span.style.textDecoration = [
        run.underline && "underline",
        run.strikethrough && "line-through",
      ]
        .filter(Boolean)
        .join(" ");
      span.style.setProperty("text-decoration-thickness", `${thickness}px`);
      span.style.setProperty("text-decoration-skip-ink", "none");
    }
    return span;
  };

  const renderMirrorContent = (fontSize: number) => {
    const value = editable.value;
    const { theme } = app.state;
    if (
      renderedMirror?.value === value &&
      renderedMirror.textStyles === textStyles &&
      renderedMirror.fontSize === fontSize &&
      renderedMirror.theme === theme
    ) {
      return;
    }
    renderedMirror = { value, textStyles, fontSize, theme };

    mirror.replaceChildren(
      ...getStyledRuns(value, textStyles).map((run) =>
        createMirrorRun(run, fontSize),
      ),
      // a trailing line break only takes up a line when followed by something
      ...(value.endsWith("\n") ? [ownerDocument.createTextNode("\u200b")] : []),
    );
  };

  /**
   * The edited text's layout, if it has parts of other sizes. (Nothing the
   * browser lays out goes by it, so neither do its caret and selection.)
   */
  let scaledText: {
    element: ExcalidrawTextElement;
    layout: ScaledTextLayout;
    positions: ScaledTextPositions;
  } | null = null;

  const layoutEditedScaledText = (
    textElement: ExcalidrawTextElement,
    container: ExcalidrawTextContainer | null,
  ) => {
    const originalText = editable.value;
    const text = getShownText(
      { id: textElement.id, textStyles },
      originalText,
      getFontString(textElement),
      container
        ? getBoundTextMaxWidth(container, textElement)
        : textElement.autoResize
        ? undefined
        : textElement.width,
      app.renderEnvironment,
    );
    const edited = { ...textElement, text, originalText, textStyles };
    const layout = layoutScaledText(
      edited,
      text,
      originalText,
      app.renderEnvironment,
    );
    scaledText = layout && {
      element: edited,
      layout,
      positions: getScaledTextPositions({
        layout,
        text,
        originalText,
        textAlign: textElement.textAlign,
        width: textElement.width,
      }),
    };
    return scaledText;
  };

  const renderScaledMirrorContent = () => {
    if (!scaledText) {
      return;
    }
    renderedMirror = null;
    const { element: edited, layout } = scaledText;
    const lines = getStyledLines(edited) ?? [];
    mirror.replaceChildren(
      ...layout.lines.map((line, index) => {
        const lineElement = ownerDocument.createElement("div");
        Object.assign(lineElement.style, {
          position: "absolute",
          top: `${line.top}px`,
          left: `${
            edited.textAlign === "left"
              ? 0
              : (edited.width - line.width) /
                (edited.textAlign === "center" ? 2 : 1)
          }px`,
          whiteSpace: "pre",
          fontSize: `${edited.fontSize * line.scale}px`,
          lineHeight: `${line.height}px`,
        });
        lineElement.append(
          ...(lines[index] ?? []).map((run) => {
            const fontSize = edited.fontSize * (run.scale ?? 1);
            const span = createMirrorRun(run, fontSize);
            span.style.fontSize = `${fontSize}px`;
            // the line's own size is what makes its height and baseline
            span.style.lineHeight = "0";
            return span;
          }),
        );
        return lineElement;
      }),
    );
    renderScaledSelection();
  };

  /** the caret, or the selection, in a text with parts of other sizes */
  const renderScaledSelection = () => {
    mirror
      .querySelectorAll(
        ".excalidraw-wysiwyg-caret, .excalidraw-wysiwyg-selection",
      )
      .forEach((node) => node.remove());
    if (!scaledText || scaledText.element.originalText !== editable.value) {
      return;
    }
    const { positions } = scaledText;
    const { selectionStart, selectionEnd } = editable;
    const addBox = (
      className: string,
      box: { x: number; top: number; height: number; width?: number },
    ) => {
      const node = ownerDocument.createElement("div");
      node.classList.add(className);
      Object.assign(node.style, {
        left: `${box.x}px`,
        top: `${box.top}px`,
        height: `${box.height}px`,
        ...(box.width === undefined ? null : { width: `${box.width}px` }),
      });
      mirror.append(node);
    };
    if (selectionStart !== selectionEnd) {
      for (const box of positions.getSelectionBoxes(
        selectionStart,
        selectionEnd,
      )) {
        addBox("excalidraw-wysiwyg-selection", box);
      }
    } else if (ownerDocument.activeElement === editable) {
      const { x, top, height } = positions.getCaret(selectionStart);
      addBox("excalidraw-wysiwyg-caret", { x, top, height });
    }
  };

  /** shows the mirror (and hides the textarea's glyphs) for formatted text */
  const syncMirror = (
    fontSize: number,
    scaled: typeof scaledText = scaledText,
  ) => {
    editable.classList.toggle("excalidraw-wysiwyg--scaled", !!scaled);
    if (!textStyles?.length) {
      mirror.style.display = "none";
      editable.style.removeProperty("-webkit-text-fill-color");
      renderedMirror = null;
      return;
    }

    for (const property of MIRRORED_STYLES) {
      (mirror.style as any)[property] = editable.style[property];
    }
    mirror.style.display = "block";
    editable.style.setProperty("-webkit-text-fill-color", "transparent");
    // (what's at the edge of the box, as the caret can be, shows in full)
    mirror.style.overflow = scaled ? "visible" : "hidden";
    if (scaled) {
      renderScaledMirrorContent();
    } else {
      renderMirrorContent(fontSize);
    }
  };

  const getEditedElement = () =>
    app.scene.getElement<ExcalidrawTextElement>(element.id) ?? element;

  /** applies new formatting (without a text change) */
  const commitTextStyles = (next: ExcalidrawTextElement["textStyles"]) => {
    textStyles = next;
    updateWysiwygStyle();
    onChange?.({ nextOriginalText: editable.value, textStyles });
    reportSelectionStyle();
  };

  /** keeps the formatting on the same characters after a text edit */
  const remapTextStylesOnInput = () => {
    const value = editable.value;
    if (value === styledValue) {
      return;
    }

    const insertStyle =
      pendingStyle &&
      selectionBeforeInput &&
      selectionBeforeInput.start === pendingStyle.at &&
      selectionBeforeInput.end === pendingStyle.at
        ? pendingStyle.flags
        : null;

    textStyles = remapTextStyles(
      textStyles,
      styledValue,
      value,
      editable.selectionEnd,
      insertStyle,
    );
    styledValue = value;
    pendingStyle = null;
    styleRedoStack.length = 0;
  };

  const toggleSelectionStyle = (style: TextStyle) => {
    const { selectionStart, selectionEnd, value } = editable;

    if (selectionStart === selectionEnd) {
      // applies to what's typed next at the caret
      const base =
        pendingStyle?.at === selectionStart
          ? pendingStyle.flags
          : getTextStyleAt(textStyles, Math.max(0, selectionStart - 1));
      pendingStyle = {
        at: selectionStart,
        flags: { ...base, [style]: !base[style] },
      };
      return;
    }

    const before = textStyles;
    const after = toggleTextStyle(
      textStyles,
      selectionStart,
      selectionEnd,
      style,
      value.length,
    );
    styleUndoStack.push({ value, before, after });
    styleRedoStack.length = 0;
    commitTextStyles(after);
  };

  /** as the panel shows it: what parts of other sizes are relative to */
  const getTextOwnFontSize = () =>
    getBaseFontSize(getEditedElement(), app.scene.getNonDeletedElementsMap());

  /** whether just a part of the text is selected */
  const isPartSelected = () => {
    const { selectionStart, selectionEnd, value } = editable;
    return (
      selectionStart !== selectionEnd &&
      selectionEnd - selectionStart < value.length
    );
  };

  let reportedStyle: EditorSelectionStyle | null = null;

  /**
   * Has the panel show the color and size of the selected part of the text
   */
  const reportSelectionStyle = () => {
    renderScaledSelection();
    const { selectionStart, selectionEnd } = editable;
    let style: EditorSelectionStyle | null = null;
    if (isPartSelected()) {
      const color = getTextColor(textStyles, selectionStart, selectionEnd);
      const scale = hasRTLChars(editable.value)
        ? 1
        : getTextScale(textStyles, selectionStart, selectionEnd);
      style = {
        color: color === undefined ? getEditedElement().strokeColor : color,
        fontSize:
          scale === null
            ? null
            : // (relative sizes are rounded)
              Math.round(scale * getTextOwnFontSize() * 10) / 10,
      };
    }
    if (
      style?.color !== reportedStyle?.color ||
      style?.fontSize !== reportedStyle?.fontSize
    ) {
      reportedStyle = style;
      app.updateEditorAtom(editorSelectionStyleAtom, style);
    }
  };

  const setSelectionColor = (color: string) => {
    const { selectionStart, selectionEnd, value } = editable;
    if (selectionStart === selectionEnd) {
      return false;
    }
    const isPart = isPartSelected();
    const before = textStyles;
    if (isPart || before?.some((range) => range.color)) {
      const after = setTextColor(
        before,
        selectionStart,
        selectionEnd,
        // (all of it: the text's own color is what changes)
        isPart && color !== getEditedElement().strokeColor ? color : null,
        value.length,
      );
      styleUndoStack.push({ value, before, after });
      styleRedoStack.length = 0;
      commitTextStyles(after);
    }
    return isPart;
  };
  app.text.setEditorSelectionColor = setSelectionColor;

  const setSelectionFontSize = (getNext: (fontSize: number) => number) => {
    const { selectionStart, selectionEnd, value } = editable;
    // (all of it: the text's own size is what changes, and its parts stay as
    // large relative to it)
    if (!isPartSelected() || hasRTLChars(value)) {
      return false;
    }
    const ownFontSize = getTextOwnFontSize();
    const before = textStyles;
    let after = textStyles;
    let start = selectionStart;
    for (const { text, scale = 1 } of getStyledRuns(value, textStyles, {
      start: selectionStart,
      end: selectionEnd,
    })) {
      after = setTextScale(
        after,
        start,
        start + text.length,
        getNext(Math.round(scale * ownFontSize * 10) / 10) / ownFontSize,
        value.length,
      );
      start += text.length;
    }
    styleUndoStack.push({ value, before, after });
    styleRedoStack.length = 0;
    commitTextStyles(after);
    return true;
  };
  app.text.setEditorSelectionFontSize = setSelectionFontSize;

  /** undoes / redoes the latest formatting toggle, if the text is the same */
  const undoTextStyle = (isRedo: boolean) => {
    const stack = isRedo ? styleRedoStack : styleUndoStack;
    const entry = stack[stack.length - 1];
    if (!entry || entry.value !== editable.value) {
      return false;
    }
    stack.pop();
    (isRedo ? styleUndoStack : styleRedoStack).push(entry);
    commitTextStyles(isRedo ? entry.after : entry.before);
    return true;
  };

  editable.addEventListener("beforeinput", () => {
    selectionBeforeInput = {
      start: editable.selectionStart,
      end: editable.selectionEnd,
    };
  });

  // (`selectionchange` isn't fired for what's selected in a textarea in every
  // browser, or not for it by script)
  ownerDocument.addEventListener("selectionchange", reportSelectionStyle);
  editable.addEventListener("select", reportSelectionStyle);
  editable.addEventListener("keyup", reportSelectionStyle);
  editable.addEventListener("focus", renderScaledSelection);
  editable.addEventListener("blur", renderScaledSelection);

  /** where a point of the scene is in the (unrotated) text */
  const toTextCoords = (sceneX: number, sceneY: number) => {
    const { x, y, width, height, angle } = currentTextLayout!;
    const [unrotatedX, unrotatedY] = pointRotateRads(
      pointFrom(sceneX, sceneY),
      pointFrom(x + width / 2, y + height / 2),
      -angle as Radians,
    );
    return { x: unrotatedX - x, y: unrotatedY - y };
  };

  /** selects from `anchor` to `focus`, where the caret is */
  const setSelection = (anchor: number, focus: number) => {
    editable.setSelectionRange(
      Math.min(anchor, focus),
      Math.max(anchor, focus),
      focus < anchor ? "backward" : "forward",
    );
    reportSelectionStyle();
  };

  const getSelectionAnchorAndFocus = () => {
    const { selectionStart, selectionEnd, selectionDirection } = editable;
    return selectionDirection === "backward"
      ? { anchor: selectionEnd, focus: selectionStart }
      : { anchor: selectionStart, focus: selectionEnd };
  };

  let stopSelecting: (() => void) | null = null;

  // the browser would put the caret where its own text is
  editable.addEventListener("mousedown", (event) => {
    if (!scaledText || event.button !== POINTER_BUTTON.MAIN) {
      return;
    }
    event.preventDefault();
    editable.focus({ preventScroll: true });

    const getOffset = ({ clientX, clientY }: MouseEvent) => {
      const scene = viewportCoordsToSceneCoords(
        { clientX, clientY },
        app.state,
      );
      const { x, y } = toTextCoords(scene.x, scene.y);
      return scaledText?.positions.getOffsetAt(x, y) ?? 0;
    };

    const { value } = editable;
    const offset = getOffset(event);
    if (event.detail === 2) {
      const { start, end } = getWordAt(value, offset);
      setSelection(start, end);
      return;
    }
    if (event.detail > 2) {
      const lineEnd = value.indexOf("\n", offset);
      setSelection(
        value.lastIndexOf("\n", offset - 1) + 1,
        lineEnd === -1 ? value.length : lineEnd,
      );
      return;
    }

    const anchor = event.shiftKey
      ? getSelectionAnchorAndFocus().anchor
      : offset;
    setSelection(anchor, offset);

    stopSelecting?.();
    const onMouseMove = (event: MouseEvent) =>
      setSelection(anchor, getOffset(event));
    stopSelecting = () => {
      ownerWindow.removeEventListener("mousemove", onMouseMove);
      ownerWindow.removeEventListener("mouseup", stopSelecting!);
      stopSelecting = null;
    };
    ownerWindow.addEventListener("mousemove", onMouseMove);
    ownerWindow.addEventListener("mouseup", stopSelecting);
  });

  /** where the caret was when it started going up or down line by line */
  let caretColumn: { x: number; offset: number } | null = null;

  /** the keys that go by the lines of the text, which aren't the browser's */
  const moveCaretByLines = (event: KeyboardEvent) => {
    if (!scaledText || event.isComposing || event.altKey) {
      return false;
    }
    const isPlain = !event.ctrlKey && !event.metaKey;
    const to =
      isPlain && event.key === KEYS.ARROW_UP
        ? "up"
        : isPlain && event.key === KEYS.ARROW_DOWN
        ? "down"
        : (isPlain && event.key === "Home" && !isDarwin) ||
          (isDarwin && event.metaKey && event.key === KEYS.ARROW_LEFT)
        ? "lineStart"
        : (isPlain && event.key === "End" && !isDarwin) ||
          (isDarwin && event.metaKey && event.key === KEYS.ARROW_RIGHT)
        ? "lineEnd"
        : null;
    if (!to) {
      return false;
    }
    event.preventDefault();
    const { positions } = scaledText;
    const { selectionStart, selectionEnd } = editable;
    const { anchor, focus } = getSelectionAnchorAndFocus();
    const from = event.shiftKey
      ? focus
      : to === "up" || to === "lineStart"
      ? selectionStart
      : selectionEnd;
    const x =
      caretColumn?.offset === from ? caretColumn.x : positions.getCaret(from).x;
    const next = positions.moveCaret(from, to, x);
    setSelection(event.shiftKey ? anchor : next, next);
    caretColumn = to === "up" || to === "down" ? { x, offset: next } : null;
    return true;
  };

  updateWysiwygStyle();

  const getCaretIndexFromInitialSceneCoords = () => {
    if (!initialCaretSceneCoords || !currentTextLayout) {
      return null;
    }

    const layout = currentTextLayout;
    const { x: localX, y: localY } = toTextCoords(
      initialCaretSceneCoords.x,
      initialCaretSceneCoords.y,
    );
    // the text that was clicked (which the editor may lay out differently)
    const clickedText = { ...element, text: shownText };
    const clickedLayout = getScaledTextLayout(
      clickedText,
      app.renderEnvironment,
    );
    if (clickedLayout) {
      return getScaledTextPositions({
        ...clickedText,
        layout: clickedLayout,
        width: layout.width,
      }).getOffsetAt(localX, localY);
    }
    // addresses are still shortened in the text that was clicked
    const shown = hasTextLinks(editable.value)
      ? mapShownTextToOriginal(shownText, editable.value)
      : null;
    const lines = shown
      ? getTextLines(shownText)
      : getWrappedTextLines(
          editable.value,
          layout.font,
          whiteSpace === "pre-wrap" ? layout.width : Infinity,
          app.renderEnvironment,
        );
    /** offset in the edited text of one in `lines` */
    const toCaretIndex = (offset: number) => {
      if (!shown) {
        return offset;
      }
      const { map, icons } = shown;
      const icon = icons.find(
        ({ index }) => index === offset || index === offset - 1,
      );
      if (icon) {
        return icon.link.end;
      }
      return offset < map.length && map[offset] !== -1
        ? map[offset]
        : offset > 0 && map[offset - 1] !== -1
        ? map[offset - 1] + 1
        : Math.max(0, ...map.subarray(0, offset)) + (offset > 0 ? 1 : 0);
    };
    const lineIndex = Math.max(
      0,
      Math.min(lines.length - 1, Math.floor(localY / layout.lineHeightPx)),
    );
    const line = lines[lineIndex];
    const direction = getLineDirection(
      shown ? shownText : editable.value,
      line.start,
    );
    const lineWidth = getLineWidth(
      line.text,
      layout.font,
      app.renderEnvironment,
    );
    const lineStartX =
      layout.textAlign === "center"
        ? (layout.width - lineWidth) / 2
        : layout.textAlign === "right"
        ? layout.width - lineWidth
        : 0;
    const relativeX = localX - lineStartX;

    if (!line.text) {
      return toCaretIndex(line.start);
    }

    const lineCaretOffset = getLineCaretOffsetFromNativeLayout({
      text: line.text,
      font: layout.font,
      lineHeightPx: layout.lineHeightPx,
      direction,
      targetX: relativeX,
      ownerDocument,
    });

    return toCaretIndex(line.start + (lineCaretOffset || 0));
  };

  /** the caret in the browser's layout of the text, relative to the text */
  const getNativeCaretBox = (
    layout: NonNullable<typeof currentTextLayout>,
    value: string,
    caret: number,
  ) => {
    const lines = getWrappedTextLines(
      value,
      layout.font,
      editable.style.whiteSpace === "pre-wrap" ? layout.width : Infinity,
    );
    // the last line starting at or before it: at a soft break, the caret
    // shows at the start of the next line
    const lineIndex = Math.max(
      0,
      lines.findLastIndex((line) => line.start <= caret),
    );
    const line = lines[lineIndex];
    const lineWidth = getLineWidth(line.text, layout.font);
    const lineStartX =
      layout.textAlign === "center"
        ? (layout.width - lineWidth) / 2
        : layout.textAlign === "right"
        ? layout.width - lineWidth
        : 0;
    const lineText = value.slice(line.start, line.end);
    const offset = Math.min(caret, line.end) - line.start;
    const widthBefore = getLineWidth(lineText.slice(0, offset), layout.font);
    // the editor's `dir="auto"` makes it `unicode-bidi: plaintext`: each
    // paragraph goes its first strong character's way
    const direction = getLineDirection(value, line.start);
    // any RTL character in it, and the browser's bidirectional layout of
    // the line says where the caret is
    const nativeX = hasRTLChars(lineText)
      ? getLineCaretXFromNativeLayout({
          text: lineText,
          font: layout.font,
          lineHeightPx: layout.lineHeightPx,
          direction,
          ownerDocument,
          offset,
        })
      : null;
    return {
      top: lineIndex * layout.lineHeightPx,
      height: layout.lineHeightPx,
      x:
        lineStartX +
        (nativeX ??
          (direction === "rtl" ? lineWidth - widthBefore : widthBefore)),
    };
  };

  /**
   * Where the caret is on screen (see getViewportCoords), as the editor lays
   * the text out: the bounds of its line-high stroke.
   */
  const getCaretViewportBounds = () => {
    const layout = currentTextLayout;
    if (!layout) {
      return null;
    }
    const { value } = editable;
    const caret =
      editable.selectionDirection === "backward"
        ? editable.selectionStart
        : editable.selectionEnd;
    const box = scaledText
      ? scaledText.positions.getCaret(caret)
      : getNativeCaretBox(layout, value, caret);
    const center = pointFrom(
      layout.x + layout.width / 2,
      layout.y + layout.height / 2,
    );
    const [[x1, y1], [x2, y2]] = [box.top, box.top + box.height].map((top) => {
      const [x, y] = pointRotateRads(
        pointFrom(layout.x + box.x, layout.y + top),
        center,
        layout.angle,
      );
      return getViewportCoords(x, y);
    });
    return {
      left: Math.min(x1, x2),
      right: Math.max(x1, x2),
      top: Math.min(y1, y2),
      bottom: Math.max(y1, y2),
    };
  };

  /**
   * A caret typed in under the stats or the styles panel (see
   * AppText.getTextSidePanels) is out of sight, yet inside the editor's box, so
   * the browser doesn't reveal it (unlike the sidebar, the panels don't span
   * the box's height, see updateEditorBoxInsets). Pan the canvas to bring it
   * out from under the panel, on the canvas' side, with some room to spare —
   * only then: a text beside or below a panel stays where it is.
   */
  const followCaretFromUnderPanels = () => {
    const caret = !isDestroyed && getCaretViewportBounds();
    if (!caret) {
      return;
    }
    for (const name of app.text.getTextSidePanels()) {
      const panel = app.viewport.getSideUIRect(name);
      if (
        panel &&
        caret.right >= panel.left &&
        caret.left <= panel.right &&
        caret.bottom > panel.top &&
        caret.top < panel.bottom
      ) {
        const panX =
          panel.left + panel.right < app.state.width
            ? panel.right + CARET_FOLLOW_PADDING - caret.left
            : panel.left - CARET_FOLLOW_PADDING - caret.right;
        app.viewport.translate((state) => ({
          scrollX: state.scrollX + panX / state.zoom.value,
        }));
        return;
      }
    }
  };

  let pendingInitialSelection =
    initialSelection ??
    (() => {
      const caretIndex = getCaretIndexFromInitialSceneCoords();

      if (caretIndex === null) {
        return null;
      }

      return {
        start: caretIndex,
        end: caretIndex,
      };
    })();

  if (onChange) {
    editable.onpaste = async (event) => {
      // we need to synchronously get the MIME types so we can preventDefault()
      // in the same tick (FF requires that)
      const mimeTypes = parseDataTransferEventMimeTypes(event);

      let dataList: ParsedDataTranferList | null = null;

      // when copy/pasting excalidraw elements, only paste the text content
      //
      // Note that these custom MIME types only work within the same family
      // of browsers, so won't work e.g. between chrome and firefox. We could
      // parse the text/plain for existence of excalidraw instead, but this
      // is an edge case
      if (
        mimeTypes.has(MIME_TYPES.excalidrawClipboard) ||
        mimeTypes.has(MIME_TYPES.excalidraw)
      ) {
        // must be called in the same tick
        event.preventDefault();

        dataList = await parseDataTransferEvent(event);

        try {
          const parsed = await parseClipboard(dataList);

          if (parsed.elements) {
            const text = getTextFromElements(parsed.elements);
            if (text) {
              const { selectionStart, selectionEnd, value } = editable;

              editable.value =
                value.slice(0, selectionStart) +
                text +
                value.slice(selectionEnd);

              const newPos = selectionStart + text.length;
              editable.selectionStart = editable.selectionEnd = newPos;

              editable.dispatchEvent(new Event("input"));
            }
          }

          // if excalidraw elements don't contain any text elements,
          // don't paste anything
          return;
        } catch {
          console.warn("failed to parse excalidraw clipboard data");
        }
      }

      dataList = dataList || (await parseDataTransferEvent(event));

      const textItem = dataList.findByType(MIME_TYPES.text);
      if (!textItem) {
        return;
      }
      const text = normalizeText(textItem.value);
      if (!text) {
        return;
      }
      const container = getContainerElement(
        element,
        app.scene.getNonDeletedElementsMap(),
      );

      if (container) {
        const boundTextElement = getBoundTextElement(
          container,
          app.scene.getNonDeletedElementsMap(),
        );
        const font = getFontString({
          fontSize:
            isStickyNoteElement(container) && boundTextElement
              ? boundTextElement.fontSize
              : app.state.currentItemFontSize,
          fontFamily:
            isStickyNoteElement(container) && boundTextElement
              ? boundTextElement.fontFamily
              : app.state.currentItemFontFamily,
        });
        const maxWidth = getBoundTextMaxWidth(container, boundTextElement);
        const { selectionStart, selectionEnd, value } = editable;
        const nextText =
          value.slice(0, selectionStart) + text + value.slice(selectionEnd);
        const wrappedText = wrapText(
          nextText,
          font,
          maxWidth,
          app.renderEnvironment,
        );
        const width = Math.min(
          getTextWidth(wrappedText, font, app.renderEnvironment),
          maxWidth,
        );
        editable.style.width = `${width}px`;
      }
    };

    editable.oninput = (event) => {
      // `- ` typed at the start of a line becomes a bullet (the edit's own
      // input event carries on from here)
      const autoBulletEdit =
        event instanceof ownerWindow.InputEvent &&
        event.inputType === "insertText" &&
        event.data === " " &&
        editable.selectionStart === editable.selectionEnd
          ? getAutoBulletEdit(editable.value, editable.selectionStart)
          : null;
      if (autoBulletEdit) {
        applyTextEdit(autoBulletEdit);
        return;
      }

      // `~~text~~` typed becomes struck-through `text`
      const strikethroughEdit =
        event instanceof ownerWindow.InputEvent &&
        event.inputType === "insertText" &&
        event.data === "~" &&
        editable.selectionStart === editable.selectionEnd
          ? getMarkdownStrikethroughEdit(
              editable.value,
              editable.selectionStart,
            )
          : null;
      if (strikethroughEdit) {
        applyMarkdownStrikethroughEdit(
          strikethroughEdit.edit,
          [strikethroughEdit.strike],
          true,
        );
        return;
      }

      // so is `~~text~~` in pasted text
      const pasted =
        event instanceof ownerWindow.InputEvent &&
        event.inputType === "insertFromPaste" &&
        selectionBeforeInput &&
        editable.selectionStart === editable.selectionEnd &&
        editable.selectionStart >= selectionBeforeInput.start
          ? {
              start: selectionBeforeInput.start,
              end: editable.selectionStart,
            }
          : null;

      const normalized = normalizeText(editable.value);
      if (editable.value !== normalized) {
        const selectionStart = editable.selectionStart;
        editable.value = normalized;
        // put the cursor at some position close to where it was before
        // normalization (otherwise it'll end up at the end of the text)
        editable.selectionStart = selectionStart;
        editable.selectionEnd = selectionStart;
      }
      remapTextStylesOnInput();
      selectionBeforeInput = null;
      onChange({ nextOriginalText: editable.value, textStyles });
      // once the update, and any scroll it made (see
      // AppText.handleTextWysiwyg), is in the app's state
      queueMicrotask(followCaretFromUnderPanels);

      if (pasted && editable.value === normalized) {
        const parsed = parseMarkdownStrikethrough(
          editable.value.slice(pasted.start, pasted.end),
        );
        if (parsed.ranges.length) {
          applyMarkdownStrikethroughEdit(
            { start: pasted.start, end: pasted.end, text: parsed.text },
            parsed.ranges.map((range) => ({
              start: pasted.start + range.start,
              end: pasted.start + range.end,
            })),
            false,
          );
        }
      }
    };
  }

  editable.onkeydown = (event) => {
    const textStyleShortcut = getTextStyleShortcut(event);
    const isUndo =
      event[KEYS.CTRL_OR_CMD] &&
      !event.altKey &&
      event.key.toLowerCase() === KEYS.Z;
    const isRedo =
      (isUndo && event.shiftKey) ||
      (event.ctrlKey &&
        !event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === KEYS.Y);

    if (moveCaretByLines(event)) {
      return;
    }
    caretColumn = null;

    if (textStyleShortcut) {
      // also keeps the browser's own shortcuts (bookmarks, view source) away
      event.preventDefault();
      if (!event.isComposing) {
        toggleSelectionStyle(textStyleShortcut);
      }
    } else if ((isUndo || isRedo) && undoTextStyle(isRedo)) {
      event.preventDefault();
    } else if (!event.shiftKey && actionZoomIn.keyTest(event)) {
      event.preventDefault();
      app.actionManager.executeAction(actionZoomIn);
      updateWysiwygStyle();
    } else if (!event.shiftKey && actionZoomOut.keyTest(event)) {
      event.preventDefault();
      app.actionManager.executeAction(actionZoomOut);
      updateWysiwygStyle();
    } else if (!event.shiftKey && actionResetZoom.keyTest(event)) {
      event.preventDefault();
      app.actionManager.executeAction(actionResetZoom);
      updateWysiwygStyle();
    } else if (actionDecreaseFontSize.keyTest(event)) {
      app.actionManager.executeAction(actionDecreaseFontSize);
    } else if (actionIncreaseFontSize.keyTest(event)) {
      app.actionManager.executeAction(actionIncreaseFontSize);
    } else if (event.key === KEYS.ESCAPE) {
      event.preventDefault();
      submittedViaKeyboard = true;
      handleSubmit();
    } else if (actionSaveToActiveFile.keyTest(event)) {
      event.preventDefault();
      handleSubmit();
      app.actionManager.executeAction(actionSaveToActiveFile, "keyboard");
    } else if (actionSaveFileToDisk.keyTest(event)) {
      event.preventDefault();
      handleSubmit();
      app.actionManager.executeAction(actionSaveFileToDisk, "keyboard");
    } else if (event.key === KEYS.ENTER && event[KEYS.CTRL_OR_CMD]) {
      event.preventDefault();
      if (event.isComposing || event.keyCode === 229) {
        return;
      }
      submittedViaKeyboard = true;
      handleSubmit();
    } else if (
      event[KEYS.CTRL_OR_CMD] &&
      event.shiftKey &&
      event.code === CODES.EIGHT
    ) {
      event.preventDefault();
      toggleBullets();
    } else if (
      (event.key === KEYS.ENTER ||
        event.key === KEYS.BACKSPACE ||
        event.key === KEYS.DELETE) &&
      !event.shiftKey &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.isComposing &&
      event.keyCode !== 229
    ) {
      const { value, selectionStart, selectionEnd } = editable;
      const edit =
        event.key === KEYS.ENTER
          ? getEnterEdit(value, selectionStart, selectionEnd)
          : event.key === KEYS.BACKSPACE
          ? getBackspaceEdit(value, selectionStart, selectionEnd)
          : getDeleteEdit(value, selectionStart, selectionEnd);
      if (edit) {
        event.preventDefault();
        applyTextEdit(edit);
      }
    } else if (
      event.key === KEYS.TAB ||
      (event[KEYS.CTRL_OR_CMD] &&
        (event.code === CODES.BRACKET_LEFT ||
          event.code === CODES.BRACKET_RIGHT))
    ) {
      event.preventDefault();
      if (event.isComposing) {
        return;
      }
      reindentSelectedLines(
        event.shiftKey || event.code === CODES.BRACKET_LEFT ? "out" : "in",
      );
    }
  };

  // Ctrl/Cmd+click on an address opens it (its icon only shows once the text
  // isn't edited)
  editable.onclick = (event) => {
    const { selectionStart, selectionEnd, value } = editable;
    if (!event[KEYS.CTRL_OR_CMD] || selectionStart !== selectionEnd) {
      return;
    }
    const link = findTextLinks(value).find(
      ({ start, end }) => start <= selectionStart && selectionStart <= end,
    );
    const textElement = app.scene.getNonDeletedElement(element.id);
    if (link && textElement) {
      event.preventDefault();
      app.openLink(textElement, link.href, event);
    }
  };

  /** bullets the selected lines, or removes their bullets */
  const toggleBullets = () => {
    // (the button that does it takes the focus)
    editable.focus({ preventScroll: true });
    applyTextEdit(
      getToggleBulletsEdit(
        editable.value,
        editable.selectionStart,
        editable.selectionEnd,
      ),
    );
  };
  app.text.toggleEditorBullets = toggleBullets;

  /**
   * Edits the text as typing would: the edit can be undone (Ctrl/Cmd+Z) with
   * the browser's own history, which setting the value would clear.
   */
  const applyTextEdit = ({ start, end, text, selection }: TextEdit) => {
    editable.setSelectionRange(start, end);
    let isEdited = false;
    try {
      isEdited = text
        ? ownerDocument.execCommand("insertText", false, text)
        : start === end || ownerDocument.execCommand("delete");
    } catch {}
    if (!isEdited) {
      editable.setRangeText(text, start, end, "end");
      editable.dispatchEvent(new Event("input"));
    }
    if (selection) {
      editable.setSelectionRange(selection.start, selection.end);
    }
  };

  /**
   * Removes markdown strikethrough markers (`edit`), then strikes through
   * `strikes`. Undone in two steps: the formatting first (Ctrl/Cmd+Z, as a
   * formatting toggle), then the markers (the browser's own undo).
   *
   * @param endStrike whether the next characters typed at the caret aren't
   *  struck through (after the closing marker was typed)
   */
  const applyMarkdownStrikethroughEdit = (
    edit: TextEdit,
    strikes: readonly { start: number; end: number }[],
    endStrike: boolean,
  ) => {
    applyTextEdit(edit);
    const value = editable.value;
    const before = textStyles;
    let after = textStyles;
    for (const { start, end } of strikes) {
      after = setTextStyle(
        after,
        start,
        end,
        "strikethrough",
        true,
        value.length,
      );
    }
    styleUndoStack.push({ value, before, after });
    styleRedoStack.length = 0;
    commitTextStyles(after);

    const caret = editable.selectionStart;
    if (endStrike && caret === editable.selectionEnd) {
      pendingStyle = {
        at: caret,
        flags: {
          ...getTextStyleAt(textStyles, Math.max(0, caret - 1)),
          strikethrough: false,
        },
      };
    }
  };

  const TAB_SIZE = 4;
  const TAB = " ".repeat(TAB_SIZE);
  const RE_LEADING_TAB = new RegExp(`^ {1,${TAB_SIZE}}`);

  /**
   * Indents (Tab, Ctrl/Cmd+]) or outdents (Shift+Tab, Ctrl/Cmd+[) the lines
   * (paragraphs) the selection touches by one tab, in a single undoable edit.
   * Wrapped lines of an indented paragraph line up with its first line (see
   * `wrapText`).
   */
  const reindentSelectedLines = (direction: "in" | "out") => {
    const { value, selectionStart, selectionEnd } = editable;

    const blockStart = value.lastIndexOf("\n", selectionStart - 1) + 1;
    // a selection ending at the very start of a line doesn't include that line
    const lastLineAt =
      selectionEnd > selectionStart && value[selectionEnd - 1] === "\n"
        ? selectionEnd - 1
        : selectionEnd;
    const newlineAfter = value.indexOf("\n", lastLineAt);
    const blockEnd = newlineAfter === -1 ? value.length : newlineAfter;

    const lines = value.slice(blockStart, blockEnd).split("\n");
    const nextLines = lines.map((line) =>
      direction === "in"
        ? TAB + line
        : line.slice(line.match(RE_LEADING_TAB)?.[0].length ?? 0),
    );
    const nextBlock = nextLines.join("\n");
    if (nextBlock === value.slice(blockStart, blockEnd)) {
      return;
    }

    /** where a position ends up: moved with its text, not before its line */
    const mapPosition = (position: number) => {
      let lineStart = blockStart;
      let shift = 0;
      for (let index = 0; index < lines.length; index++) {
        const lineEnd = lineStart + lines[index].length;
        const delta = nextLines[index].length - lines[index].length;
        if (position <= lineEnd) {
          return Math.max(position + shift + delta, lineStart + shift);
        }
        lineStart = lineEnd + 1;
        shift += delta;
      }
      return position + shift;
    };

    applyTextEdit({
      start: blockStart,
      end: blockEnd,
      text: nextBlock,
      selection: {
        start: mapPosition(selectionStart),
        end: mapPosition(selectionEnd),
      },
    });
  };

  const stopEvent = (event: Event) => {
    if (event.target instanceof ownerWindow.HTMLCanvasElement) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  // using a state variable instead of passing it to the handleSubmit callback
  // so that we don't need to create separate a callback for event handlers
  let submittedViaKeyboard = false;
  const handleSubmit = () => {
    // prevent double submit
    if (isDestroyed) {
      return;
    }

    isDestroyed = true;
    // cleanup must be run before onSubmit otherwise when app blurs the wysiwyg
    // it'd get stuck in an infinite loop of blur→onSubmit after we re-focus the
    // wysiwyg on update
    cleanup();
    const updateElement = app.scene.getElement(
      element.id,
    ) as ExcalidrawTextElement;
    if (!updateElement) {
      return;
    }
    const container = getContainerElement(
      updateElement,
      app.scene.getNonDeletedElementsMap(),
    );

    if (container) {
      if (editable.value.trim()) {
        const boundTextElementId = getBoundTextElementId(container);
        if (!boundTextElementId || boundTextElementId !== element.id) {
          app.scene.mutateElement(container, {
            boundElements: (container.boundElements || []).concat({
              type: "text",
              id: element.id,
            }),
          });
        } else if (isArrowElement(container)) {
          // updating an arrow label may change bounds, prevent stale cache:
          bumpVersion(container);
        }
      } else {
        app.scene.mutateElement(container, {
          boundElements: container.boundElements?.filter(
            (ele) =>
              !isTextElement(
                ele as ExcalidrawTextElement | ExcalidrawLinearElement,
              ),
          ),
        });
      }

      redrawTextBoundingBox(
        updateElement,
        container,
        app.scene,
        app.renderEnvironment,
      );
    }

    remapTextStylesOnInput();
    onSubmit({
      viaKeyboard: submittedViaKeyboard,
      nextOriginalText: editable.value,
      textStyles,
    });
  };

  const cleanup = () => {
    setTextLinksExpanded(element.id, false);
    if (app.text.toggleEditorBullets === toggleBullets) {
      app.text.toggleEditorBullets = null;
    }
    if (app.text.setEditorSelectionColor === setSelectionColor) {
      app.text.setEditorSelectionColor = null;
      app.updateEditorAtom(editorSelectionStyleAtom, null);
    }
    if (app.text.setEditorSelectionFontSize === setSelectionFontSize) {
      app.text.setEditorSelectionFontSize = null;
    }
    stopSelecting?.();
    ownerDocument.removeEventListener("selectionchange", reportSelectionStyle);

    // remove events to ensure they don't late-fire
    editable.onblur = null;
    editable.oninput = null;
    editable.onkeydown = null;

    if (observer) {
      observer.disconnect();
    }

    ownerWindow.removeEventListener("resize", updateWysiwygStyle);
    ownerWindow.removeEventListener("wheel", stopEvent, true);
    ownerWindow.removeEventListener("pointerdown", onPointerDown, {
      capture: true,
    });
    ownerWindow.removeEventListener("pointerup", bindBlurEvent);
    ownerWindow.removeEventListener("blur", handleSubmit);
    ownerWindow.removeEventListener("beforeunload", handleSubmit);
    unbindUpdate();
    unsubOnChange();
    unbindOnScroll();
    editorBox?.removeEventListener("scroll", onEditorBoxScroll);
    editorBox?.style.removeProperty("left");
    editorBox?.style.removeProperty("right");

    editable.remove();
    mirror.remove();
  };

  const bindBlurEvent = (event?: MouseEvent) => {
    ownerWindow.removeEventListener("pointerup", bindBlurEvent);
    // Deferred so that the pointerdown that initiates the wysiwyg doesn't
    // trigger the blur on ensuing pointerup.
    // Also to handle cases such as picking a color which would trigger a blur
    // in that same tick.
    const target = event?.target;

    const isPropertiesTrigger =
      target instanceof ownerWindow.HTMLElement &&
      target.classList.contains("properties-trigger");
    const isPropertiesContent =
      (target instanceof ownerWindow.HTMLElement ||
        target instanceof ownerWindow.SVGElement) &&
      !!(target as Element).closest(".properties-content");
    const inShapeActionsMenu =
      (target instanceof ownerWindow.HTMLElement ||
        target instanceof ownerWindow.SVGElement) &&
      (!!(target as Element).closest(`.${CLASSES.SHAPE_ACTIONS_MENU}`) ||
        !!(target as Element).closest(".compact-shape-actions-island"));

    ownerWindow.setTimeout(() => {
      // If we interacted within shape actions menu or its popovers/triggers,
      // keep submit disabled and don't steal focus back to textarea.
      if (inShapeActionsMenu || isPropertiesTrigger || isPropertiesContent) {
        return;
      }

      // Otherwise, re-enable submit on blur and refocus the editor. Never
      // let the focus scroll the container: for a box reaching past the
      // viewport, revealing the caret the textarea has until the click's is
      // placed (the end of the value) would pan the canvas there.
      editable.onblur = handleSubmit;
      editable.focus({ preventScroll: true });
      if (pendingInitialSelection) {
        editable.setSelectionRange(
          pendingInitialSelection.start,
          pendingInitialSelection.end,
        );
        pendingInitialSelection = null;
      }
    });
  };

  const temporarilyDisableSubmit = () => {
    editable.onblur = null;
    ownerWindow.addEventListener("pointerup", bindBlurEvent);
    // handle edge-case where pointerup doesn't fire e.g. due to user
    // alt-tabbing away
    ownerWindow.addEventListener("blur", handleSubmit);
  };

  // prevent blur when changing properties from the menu
  const onPointerDown = (event: PointerEvent) => {
    const target = event?.target;

    // panning canvas
    if (event.button === POINTER_BUTTON.WHEEL) {
      // before the pan starts: it focuses the container, blurring the editor
      temporarilyDisableSubmit();
      // trying to pan by clicking inside text area itself -> handle here
      if (target instanceof ownerWindow.HTMLTextAreaElement) {
        event.preventDefault();
        app.pan.start(event);
      }
      return;
    }

    // alt+drag on the text being edited duplicates it, as on the canvas:
    // finish the edit keeping the text selected, then hand the press to the
    // canvas (the editor is gone by then, so the canvas receives the drag)
    if (
      event.altKey &&
      !event[KEYS.CTRL_OR_CMD] &&
      event.button === POINTER_BUTTON.MAIN &&
      target === editable &&
      (app.state.activeTool.type === "selection" ||
        app.state.activeTool.type === "lasso")
    ) {
      event.preventDefault();
      event.stopPropagation();
      submittedViaKeyboard = true;
      handleSubmit();
      app.duplicate.handOverTextEditorPress(event, element.id);
      return;
    }

    const isPropertiesTrigger =
      target instanceof ownerWindow.HTMLElement &&
      target.classList.contains("properties-trigger");
    const isPropertiesContent =
      (target instanceof ownerWindow.HTMLElement ||
        target instanceof ownerWindow.SVGElement) &&
      !!(target as Element).closest(".properties-content");

    if (
      ((event.target instanceof ownerWindow.HTMLElement ||
        event.target instanceof ownerWindow.SVGElement) &&
        (event.target.closest(
          `.${CLASSES.SHAPE_ACTIONS_MENU}, .${CLASSES.ZOOM_ACTIONS}`,
        ) ||
          event.target.closest(".compact-shape-actions-island")) &&
        !isWritableElement(event.target)) ||
      isPropertiesTrigger ||
      isPropertiesContent
    ) {
      temporarilyDisableSubmit();
    } else if (
      event.target instanceof ownerWindow.HTMLCanvasElement &&
      // Vitest simply ignores stopPropagation, capture-mode, or rAF
      // so without introducing crazier hacks, nothing we can do
      !isTestEnv()
    ) {
      // On mobile, blur event doesn't seem to always fire correctly,
      // so we want to also submit on pointerdown outside the wysiwyg.
      // Done in the next frame to prevent pointerdown from creating a new text
      // immediately (if tools locked) so that users on mobile have chance
      // to submit first (to hide virtual keyboard).
      // Note: revisit if we want to differ this behavior on Desktop
      ownerWindow.requestAnimationFrame(() => {
        handleSubmit();
      });
    }
  };

  // FIXME after we start emitting updates from Store for appState.theme
  const unsubOnChange = app.onChangeEmitter.on((elements) => {
    if (app.state.theme !== LAST_THEME) {
      updateWysiwygStyle();
    }
  });

  // handle updates of textElement properties of editing element
  const unbindUpdate = app.scene.onUpdate(() => {
    updateWysiwygStyle();
    reportSelectionStyle();
    const isPopupOpened = !!ownerDocument.activeElement?.closest(
      ".properties-content",
    );
    if (!isPopupOpened) {
      editable.focus({ preventScroll: true });
    }
  });

  const unbindOnScroll = app.onScrollChangeEmitter.on(() => {
    updateWysiwygStyle();
  });

  // The browser reveals an out-of-view caret by scrolling the nearest scroll
  // container: the editor's box, which clips it to the canvas area (off a
  // sidebar too, see updateEditorBoxInsets). Scrolled, the editor
  // would leave its text on the canvas; hand the offset to the canvas
  // instead, plus some room to spare, and put the box back: the canvas
  // follows the caret. Scroll events fire before the frame is painted, so
  // the box's shift is never seen, and the reveal never gets past the box —
  // to the editor root, whose overflow a host may override, or to a page
  // around an embedded editor. (A `scroll-padding` can't give the room: the
  // reveal only scrolls as far as the editor reaches, which ends at the
  // text.)
  const onEditorBoxScroll = () => {
    if (!editorBox) {
      return;
    }
    const { scrollLeft, scrollTop } = editorBox;
    if (!scrollLeft && !scrollTop) {
      return;
    }
    editorBox.scrollLeft = 0;
    editorBox.scrollTop = 0;
    // the box only scrolls right and down (it can't go below 0)
    const panX = scrollLeft && scrollLeft + CARET_FOLLOW_PADDING;
    const panY = scrollTop && scrollTop + CARET_FOLLOW_PADDING;
    app.viewport.translate((state) => ({
      scrollX: state.scrollX - panX / state.zoom.value,
      scrollY: state.scrollY - panY / state.zoom.value,
    }));
  };
  editorBox?.addEventListener("scroll", onEditorBoxScroll);

  // ---------------------------------------------------------------------------

  let isDestroyed = false;

  if (autoSelect && !pendingInitialSelection) {
    // select on init (focusing is done separately inside the bindBlurEvent()
    // because we need it to happen *after* the blur event from `pointerdown`)
    editable.select();
  }
  bindBlurEvent();

  // reposition wysiwyg in case of canvas is resized. Using ResizeObserver
  // is preferred so we catch changes from host, where window may not resize.
  let observer: ResizeObserver | null = null;
  if (canvas && "ResizeObserver" in ownerWindow) {
    observer = new ownerWindow.ResizeObserver(() => {
      updateWysiwygStyle();
    });
    observer.observe(canvas);
  } else {
    ownerWindow.addEventListener("resize", updateWysiwygStyle);
  }

  editable.onpointerdown = (event) => event.stopPropagation();

  // rAF (+ capture to by doubly sure) so we don't catch te pointerdown that
  // triggered the wysiwyg
  ownerWindow.requestAnimationFrame(() => {
    ownerWindow.addEventListener("pointerdown", onPointerDown, {
      capture: true,
    });
  });
  ownerWindow.addEventListener("beforeunload", handleSubmit);
  // the mirror goes underneath the textarea (see syncMirror)
  editorBox!.appendChild(mirror);
  editorBox!.appendChild(editable);

  return handleSubmit;
};
