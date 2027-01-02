// SPDX-License-Identifier: MIT
/**
 * The workbooks that are open as `.xlsx` files, and the font their cells have
 * unless they say otherwise. Such a book shows as its file says: what this
 * browser, or a spreadsheet of the app's own format, sets about the look of a
 * sheet does not apply to it (`view-layers.ts`).
 */
import type { EditorDocument } from '../../core/editor-document';

export interface XlsxView {
  /** The name of the font as the file has it; null when it names none. */
  family: string | null;
  /** In points. */
  size: number;
}

const views = new WeakMap<EditorDocument, XlsxView>();

/** How the cells of `doc` look by default, or null when it is not open as a `.xlsx` file. */
export const xlsxViewOf = (doc: EditorDocument | null | undefined): XlsxView | null =>
  (doc && views.get(doc)) ?? null;

/** Have `doc` shown as its `.xlsx` file says; with null, as any other spreadsheet again. */
export function setXlsxView(doc: EditorDocument, view: XlsxView | null): void {
  if (view) views.set(doc, view);
  else views.delete(doc);
}
