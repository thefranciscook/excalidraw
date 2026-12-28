import { atom } from "../editor-jotai";

/**
 * The color of the part of a text that's selected in the text editor (`null`
 * if it has several). No object if there's no such part: a color picked then
 * is the whole text's.
 */
export const editorSelectionColorAtom = atom<{ color: string | null } | null>(
  null,
);
