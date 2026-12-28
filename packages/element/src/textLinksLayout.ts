import { arrayToMap, getFontString } from "@excalidraw/common";

import { newElementWith } from "./mutateElement";
import { refreshTextDimensions } from "./newElement";
import { getStickyNoteLayout } from "./stickyNote";
import {
  computeBoundTextPosition,
  getBoundTextMaxWidth,
  getContainerElement,
} from "./textElement";
import { measureShownText } from "./textLayout";
import { getShownText, hasTextLinks } from "./textLinks";
import { TEXT_LINK_ICON } from "./textWrapping";
import { isStickyNoteElement, isTextElement } from "./typeChecks";

import type { ElementUpdate } from "./mutateElement";
import type { RenderEnvironment } from "./renderEnvironment";
import type { StickyNoteLayout } from "./stickyNote";
import type {
  ExcalidrawElement,
  ExcalidrawTextElement,
  ExcalidrawTextElementWithContainer,
} from "./types";

/**
 * Lays out the texts with web addresses that were last laid out before these
 * were shortened (see `textLinks.ts`), as the next edit of each would. Needs
 * the fonts to be loaded.
 *
 * Only what's derived changes, so the elements keep their versions: showing a
 * scene isn't an edit of it, to be saved or merged.
 *
 * @returns `null` if there's nothing to do
 */
export const layoutTextLinks = <T extends ExcalidrawElement>(
  elements: readonly T[],
  renderEnvironment?: RenderEnvironment,
  /** texts to leave as they are, e.g. while they're edited */
  skipId?: ExcalidrawElement["id"] | null,
): T[] | null => {
  const updates = new Map<
    string,
    ElementUpdate<ExcalidrawTextElement> | StickyNoteLayout["container"]
  >();
  let elementsMap: Map<string, ExcalidrawElement> | null = null;

  for (const element of elements) {
    if (
      element.isDeleted ||
      !isTextElement(element) ||
      element.id === skipId ||
      element.text.includes(TEXT_LINK_ICON) ||
      !hasTextLinks(element.originalText)
    ) {
      continue;
    }

    elementsMap = elementsMap ?? arrayToMap<ExcalidrawElement>(elements);
    const container = getContainerElement(element, elementsMap);

    if (!container) {
      updates.set(
        element.id,
        refreshTextDimensions(
          element,
          null,
          elementsMap,
          undefined,
          undefined,
          renderEnvironment,
        ) ?? {},
      );
      continue;
    }

    if (isStickyNoteElement(container)) {
      const layout = getStickyNoteLayout(container, element, {
        renderEnvironment,
      });
      if (!layout.text) {
        continue;
      }
      if (container.boundElements?.some(({ type }) => type === "arrow")) {
        // arrows would come off a note that shrinks: only its text changes
        updates.set(element.id, {
          ...layout.text,
          ...computeBoundTextPosition(
            container,
            {
              ...element,
              ...layout.text,
            } as ExcalidrawTextElementWithContainer,
            elementsMap,
          ),
        });
      } else {
        updates.set(container.id, layout.container);
        updates.set(element.id, layout.text);
      }
      continue;
    }

    const font = getFontString(element);
    const text = getShownText(
      element,
      element.originalText,
      font,
      getBoundTextMaxWidth(container, element),
      renderEnvironment,
    );
    const size = measureShownText(
      element,
      text,
      element.originalText,
      renderEnvironment,
    );
    updates.set(element.id, {
      text,
      ...size,
      ...computeBoundTextPosition(
        container,
        { ...element, text, ...size } as ExcalidrawTextElementWithContainer,
        elementsMap,
      ),
    });
  }

  if (!updates.size) {
    return null;
  }

  return elements.map((element) => {
    const update = updates.get(element.id);
    if (!update) {
      return element;
    }
    const { version, versionNonce, updated } = element;
    return {
      ...newElementWith(element, update as ElementUpdate<T>),
      version,
      versionNonce,
      updated,
    };
  });
};
