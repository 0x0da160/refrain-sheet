// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The moment after a CSV save (design system D-68): the colour of the cells
 * it rewrote fades, and the status bar says how many there were — only when
 * the save changed nothing else in the file, and not after a download, which
 * leaves the file as it was.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../../../src/app/state';
import { editsToSave, SAVED_FADE_MS, SAVED_NOTE_MS } from '../../../src/app/state/saved-edits';
import { Commands } from '../../../src/app/commands';
import { setLocale, t } from '../../../src/app/i18n';
import { KEEP_SAVE_OPTIONS } from '../../../src/core/csv/serializer';
import { Grid } from '../../../src/ui/grid';
import { StatusBar } from '../../../src/ui/status-bar';
import { Disk, takeDownloads } from '../../support/disk';
import { asCsv, doc } from '../../support/helpers';
import { stubUi } from '../../support/stub-ui';

const BOM = '\uFEFF';

/** A table in the app, saved to a file, or downloaded where there is none to write to. */
function setup(csv = 'a,b\nc,d\ne,f\n', file: Disk | null = new Disk('t.csv')) {
  const state = new AppState();
  const commands = new Commands(state, stubUi(), document);
  const grid = new Grid(state, commands);
  Object.defineProperty(grid.element, 'clientHeight', { value: 400, configurable: true });
  Object.defineProperty(grid.element, 'clientWidth', { value: 800, configurable: true });
  const statusBar = new StatusBar(
    state,
    () => undefined,
    () => undefined,
  );
  document.body.append(grid.element, statusBar.element);
  state.subscribe(() => {
    grid.refresh();
    statusBar.render();
  });
  const tab = state.addTab('t.csv', doc(csv), file && file.handle);
  const cell = (row: number, col: number): HTMLElement =>
    grid.element.querySelector(`.vcell[data-row="${row}"][data-col="${col}"]`)!;
  const note = (): string | undefined =>
    statusBar.element.querySelector('.status-saved')?.textContent ?? undefined;
  return { state, commands, tab, cell, note };
}

beforeEach(() => {
  document.body.textContent = '';
  localStorage.clear();
  setLocale('en');
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the moment after a save', () => {
  it('fades the rewritten cells and says how many there were, for a few seconds', async () => {
    const { state, commands, tab, cell, note } = setup();
    state.editCell(tab, 0, 1, 'B');
    state.editCell(tab, 2, 0, 'E');
    expect(cell(0, 1).classList.contains('edited')).toBe(true);
    expect(note()).toBeUndefined();

    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(true);
    expect(note()).toBe(t('status.savedCells', { n: 2 }));
    for (const [row, col, saved] of [
      [0, 1, true],
      [2, 0, true],
      [1, 1, false],
    ] as const) {
      expect(cell(row, col).classList.contains('just-saved')).toBe(saved);
      expect(cell(row, col).classList.contains('edited')).toBe(false);
    }

    // Drawn again a little later, the colour goes on fading instead of starting over.
    vi.advanceTimersByTime(200);
    state.emit('view');
    expect(cell(0, 1).classList.contains('just-saved')).toBe(true);
    vi.advanceTimersByTime(SAVED_FADE_MS);
    state.emit('view');
    expect(cell(0, 1).classList.contains('just-saved')).toBe(false);
    expect(cell(0, 1).style.animationDelay).toBe('');
    expect(note()).toBeDefined();

    vi.advanceTimersByTime(SAVED_NOTE_MS);
    expect(note()).toBeUndefined();
  });

  it('goes as soon as something is edited again', async () => {
    const { state, commands, tab, note } = setup();
    state.editCell(tab, 0, 0, 'A');
    await commands.save(tab, KEEP_SAVE_OPTIONS);
    expect(note()).toBeDefined();
    state.editCell(tab, 1, 0, 'C');
    expect(note()).toBeUndefined();
  });

  it('says and fades nothing after a download, which rewrote no file', async () => {
    const downloads = takeDownloads();
    const { state, commands, tab, cell, note } = setup(undefined, null);
    state.editCell(tab, 0, 0, 'A');
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(true);
    expect(downloads).toEqual(['t.csv']);
    expect(note()).toBeUndefined();
    expect(['edited', 'just-saved'].map((name) => cell(0, 0).classList.contains(name))).toEqual([
      false,
      false,
    ]);
  });

  it('says nothing about a new CSV, which has no file to keep, or a save that changed nothing', async () => {
    const { state, commands, tab, note } = setup();
    await commands.save(tab, KEEP_SAVE_OPTIONS);
    expect(note()).toBeUndefined();
    tab.neverSaved = true;
    state.editCell(tab, 0, 0, 'A');
    await commands.save(tab, KEEP_SAVE_OPTIONS);
    expect(note()).toBeUndefined();
  });
});

describe('what counts as rewriting only the edited cells', () => {
  const edited = (csv: string) => {
    const { state, tab } = setup(csv);
    state.editCell(tab, 0, 0, 'A');
    return asCsv(tab.doc);
  };

  it('lists the cells of a plain save', () => {
    const saved = editsToSave(edited('a,b\r\nc,d\r\n'), KEEP_SAVE_OPTIONS)!;
    expect(saved.count).toBe(1);
    expect([...saved.cells]).toEqual(['0,0']);
  });

  it('is null when the save also changes the encoding, the BOM, the line endings or the rows', () => {
    const csv = edited('a,b\r\nc,d\r\n');
    expect(editsToSave(csv, { ...KEEP_SAVE_OPTIONS, encoding: 'shift_jis' })).toBeNull();
    expect(editsToSave(csv, { ...KEEP_SAVE_OPTIONS, bom: 'add' })).toBeNull();
    expect(editsToSave(csv, { ...KEEP_SAVE_OPTIONS, lineEnding: 'lf' })).toBeNull();
    // Asking for what the file already has changes nothing.
    expect(editsToSave(csv, { ...KEEP_SAVE_OPTIONS, lineEnding: 'crlf' })).not.toBeNull();
    expect(editsToSave(edited(`${BOM}a,b\r\n`), { ...KEEP_SAVE_OPTIONS, bom: 'add' })).not.toBeNull();
    csv.deleteRecords(new Uint32Array([1]));
    expect(editsToSave(csv, KEEP_SAVE_OPTIONS)).toBeNull();
  });
});
