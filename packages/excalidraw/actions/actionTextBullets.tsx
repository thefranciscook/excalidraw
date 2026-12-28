import { CODES, KEYS } from "@excalidraw/common";

import clsx from "clsx";

import {
  CaptureUpdateAction,
  getListLineMarker,
  isNonDeletedElement,
  isTextElement,
  newElementWith,
  redrawTextBoundingBox,
  refreshTextDimensions,
  remapTextStyles,
} from "@excalidraw/element";

import type {
  ExcalidrawElement,
  ExcalidrawTextElement,
  NonDeleted,
} from "@excalidraw/element/types";

import { IconButton } from "../components/IconButton";
import { BulletListIcon } from "../components/icons";
import { t } from "../i18n";
import { getSelectedElements } from "../scene";
import { getShortcutKey } from "../shortcut";
import { getToggleBulletsEdit } from "../wysiwyg/textEditing";

import { register } from "./register";

import type { AppClassProperties, AppState } from "../types";

/** selected texts, including the labels of selected containers */
const getSelectedTextElements = (
  elements: readonly ExcalidrawElement[],
  appState: AppState,
) =>
  getSelectedElements(elements, appState, {
    includeBoundTextElement: true,
  }).filter(
    (element): element is NonDeleted<ExcalidrawTextElement> =>
      isTextElement(element) && !!element.originalText.trim(),
  );

const isBulleted = (element: ExcalidrawTextElement) =>
  element.originalText
    .split("\n")
    .every((line) => !line.trim() || getListLineMarker(line)?.isBullet);

const toggleBullets = (originalText: string) => {
  const { start, end, text } = getToggleBulletsEdit(
    originalText,
    0,
    originalText.trimEnd().length,
  );
  return originalText.slice(0, start) + text + originalText.slice(end);
};

const setOriginalText = (
  element: NonDeleted<ExcalidrawTextElement>,
  originalText: string,
  app: AppClassProperties,
) => {
  const container = app.scene.getContainerElement(element);
  const nextElement = newElementWith(element, {
    originalText,
    // (an empty array clears it: `undefined` is no update)
    ...(element.textStyles?.length && {
      textStyles:
        remapTextStyles(
          element.textStyles,
          element.originalText,
          originalText,
        ) ?? [],
    }),
    ...(!container &&
      refreshTextDimensions(
        element,
        null,
        app.scene.getNonDeletedElementsMap(),
        originalText,
        undefined,
        app.renderEnvironment,
      )),
  });
  if (container) {
    redrawTextBoundingBox(
      nextElement,
      container,
      app.scene,
      app.renderEnvironment,
    );
  }
  return nextElement;
};

/**
 * Turns the lines of the selected texts (and labels) into a bulleted list, or
 * back — in the text editor, just the lines that are selected in it.
 */
export const actionToggleTextBullets = register({
  name: "toggleTextBullets",
  label: "labels.bulletList",
  icon: BulletListIcon,
  trackEvent: { category: "element" },
  predicate: (elements, appState) =>
    getSelectedTextElements(elements, appState).length > 0,
  perform: (elements, appState, _, app) => {
    const selected = getSelectedTextElements(elements, appState);
    if (!selected.length) {
      return false;
    }

    // (only bullets those that aren't yet, unless all are)
    const toBullet = selected.filter((element) => !isBulleted(element));
    const toToggle = new Set(
      (toBullet.length ? toBullet : selected).map((element) => element.id),
    );

    return {
      elements: elements.map((element) =>
        toToggle.has(element.id) &&
        isTextElement(element) &&
        isNonDeletedElement(element)
          ? setOriginalText(element, toggleBullets(element.originalText), app)
          : element,
      ),
      appState,
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    };
  },
  // (the text editor handles the shortcut itself)
  keyTest: (event, appState, elements) =>
    !appState.editingTextElement &&
    event[KEYS.CTRL_OR_CMD] &&
    event.shiftKey &&
    event.code === CODES.EIGHT &&
    getSelectedTextElements(elements, appState).length > 0,
  PanelComponent: ({ elements, appState, updateData, app }) => {
    const selected = getSelectedTextElements(elements, app.state);
    if (!appState.editingTextElement && !selected.length) {
      return null;
    }
    const title = `${t("labels.bulletList")} — ${getShortcutKey(
      "CtrlOrCmd+Shift+8",
    )}`;
    return (
      <fieldset>
        <legend>{t("labels.list")}</legend>
        <div className="buttonList">
          <IconButton
            type="button"
            icon={BulletListIcon}
            title={title}
            aria-label={t("labels.bulletList")}
            data-testid="toggle-bullets"
            className={clsx({
              active:
                !appState.editingTextElement && selected.every(isBulleted),
            })}
            onClick={() => {
              if (app.text.toggleEditorBullets) {
                app.text.toggleEditorBullets();
              } else {
                updateData(null);
              }
            }}
          />
        </div>
      </fieldset>
    );
  },
});
