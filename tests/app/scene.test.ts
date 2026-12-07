// SPDX-License-Identifier: MIT
/**
 * The scene (`src/app/scene.ts`): which kind of document is in front of the
 * user, decided from the active worksheet, and which bands it shows.
 */
import { describe, expect, it } from 'vitest';
import { AppState } from '../../src/app/state';
import { SCENES, sceneBands, sceneOfDocument, showsSheetTabs } from '../../src/app/scene';
import { LosslessDocument } from '../../src/core/csv/lossless-document';
import { RsfDocument } from '../../src/core/workbook/rsf-document';

const csv = () => LosslessDocument.fromBytes(new TextEncoder().encode('a,b\n1,2\n'));

describe('scene', () => {
  it('is home with no document, and CSV for a CSV file', () => {
    expect(sceneOfDocument(null)).toBe('home');
    expect(sceneOfDocument(undefined)).toBe('home');
    expect(sceneOfDocument(csv())).toBe('csv');
  });

  it("follows the workbook's active worksheet", () => {
    const state = new AppState();
    const tab = state.addTab('t.rsf', RsfDocument.empty('t.rsf', 3, 3), null);
    const doc = tab.doc as RsfDocument;
    expect(sceneOfDocument(doc)).toBe('table');
    state.addMarkdownSheet(tab, 'Notes');
    expect(sceneOfDocument(doc)).toBe('markdown');
    state.addJsonSheet(tab, 'J');
    expect(sceneOfDocument(doc)).toBe('data');
    state.addYamlSheet(tab, 'Y');
    expect(sceneOfDocument(doc)).toBe('data');
    state.addTextSheet(tab, 'T');
    expect(sceneOfDocument(doc)).toBe('text');
    state.setActiveSheet(tab, doc.sheets[0].id);
    expect(sceneOfDocument(doc)).toBe('table');
  });

  it('shows the formula bar only where there are cells, and no bands at home', () => {
    const withFormulaBar = SCENES.filter((scene) => sceneBands(scene).formulaBar);
    expect(withFormulaBar).toEqual(['table', 'csv']);
    expect(SCENES.filter((scene) => !sceneBands(scene).toolbar)).toEqual(['home']);
  });

  it('shows the worksheet tabs for a spreadsheet always, for a text file only with more worksheets', () => {
    expect(showsSheetTabs(null)).toBe(false);
    expect(showsSheetTabs(csv())).toBe(false);
    const state = new AppState();
    const book = state.addTab('t.rsf', RsfDocument.empty('t.rsf', 3, 3), null);
    expect(showsSheetTabs(book.doc)).toBe(true);
    const md = state.addTab('n.md', RsfDocument.fromSourceText('n.md', 'markdown', '# Notes'), null);
    expect(sceneOfDocument(md.doc)).toBe('markdown');
    expect(showsSheetTabs(md.doc)).toBe(false);
    state.addMarkdownSheet(md, 'More');
    expect(showsSheetTabs(md.doc)).toBe(true);
  });
});
