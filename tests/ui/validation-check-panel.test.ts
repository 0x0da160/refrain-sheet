// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** The Data > Check Values > Check Cells… panel, which lists the formula errors and the values that break their rule. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../../src/app/state';
import { Commands } from '../../src/app/commands';
import { getLocale, setLocale, t } from '../../src/app/i18n';
import { RsfDocument } from '../../src/core/rsf/document';
import { Grid } from '../../src/ui/grid';
import { ValidationCheckPanel } from '../../src/ui/validation-check-panel';
import { doc as csvDoc } from '../support/helpers';
import { stubUi } from '../support/stub-ui';

const noopUi = stubUi();

const locale = getLocale();
beforeEach(() => {
  document.body.textContent = '';
  setLocale('en');
  vi.stubGlobal('innerWidth', 1000);
  vi.stubGlobal('innerHeight', 800);
});
afterEach(() => {
  setLocale(locale);
  vi.unstubAllGlobals();
});

describe('ValidationCheckPanel', () => {
  function setup() {
    const state = new AppState();
    const commands = new Commands(state, noopUi, document);
    const grid = new Grid(state, commands);
    document.body.append(grid.element);
    const workbook = RsfDocument.empty('book.rsf', 4, 2, 'Sheet1');
    const tab = state.addTab('book.rsf', workbook, null);
    const panel = new ValidationCheckPanel(state, grid);
    document.body.append(panel.element);
    return { state, tab, workbook, panel };
  }

  const items = (panel: ValidationCheckPanel) =>
    Array.from(panel.element.querySelectorAll('.result-row')).map((li) => [
      li.querySelector('.result-row-ref')?.textContent,
      li.querySelector('.result-row-text')?.textContent,
    ]);

  it('lists the cells that break their rule and drops a cell once it is fixed', () => {
    const { state, tab, workbook, panel } = setup();
    workbook.setCell(0, 0, 'x');
    workbook.setCell(1, 0, '5');
    workbook.setCell(2, 1, 'y');
    workbook.setValidationsOn(undefined, [
      {
        top: 0,
        left: 0,
        bottom: 3,
        right: 0,
        rule: { kind: 'number' },
        required: true,
      },
    ]);
    panel.open();
    expect(items(panel)).toEqual([
      ['A1', t('panel.checkData.entry', { value: 'x', reason: t('validation.problem.notNumber') })],
      ['A3', t('validation.problem.required')],
    ]);
    // Values set before the rule can be replaced by valid ones; the list follows.
    expect(state.editCell(tab, 0, 0, '1')).toBe(true);
    panel.render();
    expect(items(panel).map(([ref]) => ref)).toEqual(['A3']);
  });

  it('clicking an entry selects its cell', () => {
    const { state, tab, workbook, panel } = setup();
    workbook.setCell(3, 1, 'too long');
    workbook.setValidationsOn(undefined, [
      {
        top: 0,
        left: 1,
        bottom: 3,
        right: 1,
        rule: { kind: 'textLength', operator: 'lessThanOrEqual', value1: '3' },
      },
    ]);
    panel.open();
    panel.element.querySelector<HTMLElement>('.result-row')!.click();
    expect(state.activeTab?.selection).toMatchObject({ row: 3, col: 1 });
    expect(tab.doc).toBe(workbook);
  });

  it('types into the cell after a press on its entry, and keeps the keyboard on the list for a key', () => {
    const { state, workbook, panel } = setup();
    workbook.setCell(2, 1, 'x');
    workbook.setValidationsOn(undefined, [
      { top: 2, left: 1, bottom: 2, right: 1, rule: { kind: 'number' } },
    ]);
    panel.open();
    const row = panel.element.querySelector<HTMLElement>('.result-row')!;
    row.focus();
    row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(state.activeTab?.selection).toMatchObject({ row: 2, col: 1 });
    expect(document.activeElement).toBe(row);
    row.click();
    expect(document.activeElement?.className).toContain('sink');
  });

  it('says when there are no rules, when everything is valid, and on a CSV tab', () => {
    const { state, workbook, panel } = setup();
    panel.open();
    const message = () => panel.element.querySelector('.empty-state')?.textContent;
    expect(message()).toBe(t('panel.checkData.noRules'));
    workbook.setValidationsOn(undefined, [
      { top: 0, left: 0, bottom: 0, right: 0, rule: { kind: 'list', values: ['a'] } },
    ]);
    panel.render();
    expect(message()).toBe(t('panel.checkData.allValid'));
    state.addTab('plain.csv', csvDoc('a,b\n'), null);
    panel.render();
    expect(message()).toBe(t('panel.checkData.csvOnly'));
  });
});
