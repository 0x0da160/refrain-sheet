// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Data > Clean Up Values on a text sheet: what is changed when some of the
 * text is selected and when none is, where the caret and the selection are
 * afterwards, and what the dialog is told. The conversions themselves are in
 * `tests/core/clean-up.test.ts`.
 */
import { selectText } from '../../support/text-layout';
import { undo } from '@codemirror/commands';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands, type CleanUpDialogInput, type CleanUpPreview } from '../../../src/app/commands';
import { t } from '../../../src/app/i18n';
import { AppState } from '../../../src/app/state';
import type { CleanUpOptions } from '../../../src/core/clean-up';
import type { Dialogs } from '../../../src/ui/dialogs';
import { createSurfaces } from '../../../src/ui/shell/surfaces';
import type { CodeEditor } from '../../../src/ui/source/code-editor';
import type { Toasts } from '../../../src/ui/toasts';
import { utf8 } from '../../support/helpers';
import { stubUi } from '../../support/stub-ui';

const UPPER: CleanUpOptions = { tool: 'case', to: 'upper' };
const NARROW: CleanUpOptions = { tool: 'width', alphanumeric: 'half', katakana: 'full' };
const WIDE: CleanUpOptions = { tool: 'width', alphanumeric: 'keep', katakana: 'half' };

beforeEach(() => {
  document.body.textContent = '';
  localStorage.clear();
  vi.stubGlobal('matchMedia', (query: string) => ({
    ...{ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} },
  }));
});

afterEach(() => vi.unstubAllGlobals());

/** The app with `text` open, whose dialog counts what `options` change and confirms them, or cancels with null. */
async function setup(name: string, text: string, options: CleanUpOptions | null) {
  const state = new AppState();
  const ui = stubUi();
  const seen: { input?: CleanUpDialogInput; preview?: CleanUpPreview | null } = {};
  ui.chooseCleanUp = async (input) => {
    seen.input = input;
    seen.preview = await input.preview(options ?? UPPER, false);
    return options && { options, keepFirstRow: false };
  };
  const commands = new Commands(state, ui, document);
  const stub = new Proxy({}, { get: () => vi.fn() });
  const surfaces = createSurfaces(state, commands, stub as Dialogs, stub as Toasts);
  document.body.append(surfaces.textSheetView.element, surfaces.markdownSheetView.element);
  state.subscribe(() => surfaces.refreshSourceSheetViews());
  const bytes = utf8(text);
  await commands.openFiles([{ name, bytes, handle: null, size: bytes.length }]);
  state.setReadOnly(state.activeTab!, false);
  return { state, commands, surfaces, seen, ui };
}

/** The text with `|` at each end of the selection, or at the caret. */
function shown({ text, view }: CodeEditor): string {
  const { from, to, empty } = view.state.selection.main;
  return empty
    ? `${text.slice(0, from)}|${text.slice(from)}`
    : `${text.slice(0, from)}|${text.slice(from, to)}|${text.slice(to)}`;
}

/** Applies `options` to a text whose selection is where `|` stands in it. */
async function convert(marked: string, options: CleanUpOptions | null) {
  const app = await setup('a.txt', marked.replaceAll('|', ''), options);
  const { editor } = app.surfaces.textSheetView;
  const from = marked.indexOf('|');
  const to = marked.lastIndexOf('|');
  selectText(editor, from, to === from ? from : to - 1);
  await app.commands.run(options?.tool === 'width' ? 'data.convertWidth' : 'data.changeCase');
  const said: unknown = vi.mocked(app.ui.notify).mock.lastCall?.[0];
  return { ...app, editor, text: shown(editor), said };
}

describe('changing the characters of a text', () => {
  it.each<[string, CleanUpOptions, string]>([
    ['a|b\ncd\n', UPPER, 'A|B\nCD\n'],
    ['a|bc|d', UPPER, 'a|BC|d'],
    ['a|b\nc|d\ne', UPPER, 'a|B\nC|d\ne'],
    ['ｶﾞｷ|ﾞ\nＡ', NARROW, 'ガギ|\nA'],
    ['ｶﾞ|ｷ', NARROW, 'ガ|キ'],
    ['ガ|ギグ|ゲ', WIDE, 'ガ|ｷﾞｸﾞ|ゲ'],
    ['ガ\nギ|グ', WIDE, 'ｶﾞ\nｷﾞ|ｸﾞ'],
  ])('%j', async (before, options, after) => {
    expect((await convert(before, options)).text).toBe(after);
  });

  it('is one step of Undo, and says how many lines it changed', async () => {
    const { editor, said } = await convert('|a\nB\nc', UPPER);
    expect(said).toBe(t('notify.linesConverted', { n: 2 }));
    expect(editor.view.hasFocus).toBe(true);
    undo(editor.view);
    expect(editor.text).toBe('a\nB\nc');
  });

  it('changes nothing when it is cancelled', async () => {
    const { text, said } = await convert('|a|b', null);
    expect(text).toBe('|a|b');
    expect(said).toBeUndefined();
  });
});

describe('what the dialog is told', () => {
  it('counts the lines of the whole text when nothing is selected', async () => {
    const { seen } = await convert('|a\nB\nc\n', UPPER);
    expect(seen.input).toMatchObject({ counts: 'lines', targetLabel: t('cleanUp.lines.all', { lines: 4 }) });
    expect(seen.preview).toMatchObject({
      ...{ ok: true, cells: 4, changes: 2 },
      sample: [
        { cell: '1', before: 'a', after: 'A' },
        { cell: '3', before: 'c', after: 'C' },
      ],
    });
  });

  it('counts the part of each line that is selected, by the numbers the lines have in the text', async () => {
    const { seen } = await convert('x\na|b\nc|d', UPPER);
    expect(seen.input?.targetLabel).toBe(t('cleanUp.lines.selected', { lines: 2 }));
    expect(seen.preview).toMatchObject({
      cells: 2,
      sample: [
        { cell: '2', before: 'b', after: 'B' },
        { cell: '3', before: 'c', after: 'C' },
      ],
    });
  });

  it('shows a long line from just before its first change, never from the middle of a character', async () => {
    const { seen } = await convert(`|${'-'.repeat(500)}a`, UPPER);
    const lead = `…${'-'.repeat(20)}`;
    expect(seen.preview).toMatchObject({ sample: [{ before: `${lead}a`, after: `${lead}A` }] });
    const { seen: emoji } = await convert(`|--😀${'-'.repeat(19)}a`, UPPER);
    expect(emoji.preview).toMatchObject({ sample: [{ before: `…😀${'-'.repeat(19)}a` }] });
  });
});

it('is for a text that can be changed, shown as its lines; the tools for values stay with cells', async () => {
  const { state, commands, surfaces } = await setup('a.md', 'a\n', UPPER);
  surfaces.markdownSheetView.setFormatted(true);
  expect(commands.disabledReason('data.changeCase')).toBe(t('menu.markdown.textViewTooltip'));
  surfaces.markdownSheetView.setFormatted(false);
  expect(commands.isEnabled('data.changeCase')).toBe(true);
  expect(commands.isEnabled('data.convertWidth')).toBe(true);
  expect(commands.isEnabled('data.trimSpaces')).toBe(false);
  state.setReadOnly(state.activeTab!, true);
  expect(commands.disabledReason('data.changeCase')).toBe(t('menu.source.readOnlyTooltip'));
  await commands.run('data.changeCase');
  expect(surfaces.markdownSheetView.editor.text).toBe('a\n');
});
