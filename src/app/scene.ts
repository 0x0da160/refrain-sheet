// SPDX-License-Identifier: MIT
/**
 * The scene: what kind of document is in front of the user, decided from the
 * active document and its active worksheet (design system D-52). Each scene
 * has its own toolbar (saved per scene in `src/app/prefs/toolbar.ts`) and decides
 * which of the bands around the sheet show: the toolbar, the formula bar and
 * the worksheet tabs.
 *
 * This is the shell's view of a document. The command layer asks a finer
 * question of its own (`commands/catalog/types.ts`, `sceneOf`: is it grid
 * paper, does it have cells) to decide which commands apply.
 */
import { isCsv, type EditorDocument } from '../core/editor-document';

/** Every scene, in the order the scene list and the tests use. */
export const SCENES = ['table', 'csv', 'markdown', 'data', 'text', 'home'] as const;

/**
 * `table` a workbook sheet of cells (grid paper too), `csv` a CSV file,
 * `markdown` a Markdown sheet or file, `data` a JSON or YAML one, `text` a
 * plain-text one, `home` no document open.
 */
export type Scene = (typeof SCENES)[number];

/** A scene with a document in it: every scene but home. */
export type DocumentScene = Exclude<Scene, 'home'>;

/** The scene for `doc` (its active worksheet decides, in a workbook). */
export function sceneOfDocument(doc: EditorDocument | null | undefined): Scene {
  if (!doc) {
    return 'home';
  }
  if (isCsv(doc)) {
    return 'csv';
  }
  switch (doc.activeSheet.kind) {
    case 'grid':
      return 'table';
    case 'markdown':
      return 'markdown';
    case 'json':
    case 'yaml':
      return 'data';
    case 'text':
      return 'text';
  }
}

/** Which bands a scene shows around the sheet. */
interface SceneBands {
  toolbar: boolean;
  formulaBar: boolean;
  /**
   * The worksheet tabs: `always` even for one worksheet (a spreadsheet gains
   * more from there), `several` only when the workbook has two or more,
   * `never` (a CSV file is one table).
   */
  sheetTabs: 'always' | 'several' | 'never';
}

const BANDS: Record<Scene, SceneBands> = {
  table: { toolbar: true, formulaBar: true, sheetTabs: 'always' },
  csv: { toolbar: true, formulaBar: true, sheetTabs: 'never' },
  markdown: { toolbar: true, formulaBar: false, sheetTabs: 'several' },
  data: { toolbar: true, formulaBar: false, sheetTabs: 'several' },
  text: { toolbar: true, formulaBar: false, sheetTabs: 'several' },
  home: { toolbar: false, formulaBar: false, sheetTabs: 'never' },
};

/** The bands `scene` shows. */
export function sceneBands(scene: Scene): Readonly<SceneBands> {
  return BANDS[scene];
}

/** Whether the worksheet tabs show for `doc`: by its scene and how many worksheets it has. */
export function showsSheetTabs(doc: EditorDocument | null | undefined): boolean {
  const rule = BANDS[sceneOfDocument(doc)].sheetTabs;
  if (rule === 'never' || isCsv(doc) || !doc) {
    return false;
  }
  return rule === 'always' || doc.sheets.length > 1;
}
