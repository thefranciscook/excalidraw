import { atom } from "../editor-jotai";

/**
 * The color and font size (as the panel shows it, see `getBaseFontSize`) of
 * the part of the text that's selected in the text editor; `null` each if it
 * has several. No object if there's no such part: a color or size picked then
 * is the whole text's.
 */
export type EditorSelectionStyle = {
  color: string | null;
  fontSize: number | null;
};

export const editorSelectionStyleAtom = atom<EditorSelectionStyle | null>(null);
