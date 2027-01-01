// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** Files dragged over the window: which places are offered, and what dropping on each does. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands } from '../../../src/app/commands';
import { setMinimalEditionForTests } from '../../../src/app/edition';
import { t } from '../../../src/app/i18n';
import { AppState } from '../../../src/app/state';
import { DropOverlay } from '../../../src/ui/shell/drop-overlay';
import { installFileDrop } from '../../../src/ui/shell/input';
import { doc } from '../../support/helpers';
import { stubUi } from '../../support/stub-ui';

const state = new AppState();
const commands = new Commands(state, stubUi(), document);
const overlay = new DropOverlay();
installFileDrop(state, commands, overlay);

const titles = (): string[] =>
  [...overlay.element.querySelectorAll('.drop-zone-title')].map((node) => node.textContent);
const current = (): string | undefined =>
  overlay.element.querySelector('.drop-zone.current .drop-zone-title')?.textContent;

/** Lay the places out side by side, 100 pixels wide each. */
function layOut(): void {
  overlay.element.querySelectorAll('.drop-zone').forEach((zone, i) => {
    zone.getBoundingClientRect = () => new DOMRect(i * 100, 0, 100, 100);
  });
}

function drag(type: string, files: number, x = 0, known = true): void {
  const dropped = Array.from({ length: files }, (_, i) => new File(['a\n'], `${i}.csv`));
  const event = new MouseEvent(type, { clientX: x, clientY: 50, bubbles: true, cancelable: true });
  // The files themselves can be read only once they are dropped.
  const isDrop = type === 'drop';
  const items = dropped.map((file) => ({ kind: 'file', getAsFile: () => (isDrop ? file : null) }));
  const dataTransfer = {
    types: ['Files'],
    items: known || isDrop ? items : [],
    files: isDrop ? dropped : [],
    dropEffect: 'none',
  };
  Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
  window.dispatchEvent(event);
}

const spies = () => ({
  open: vi.spyOn(commands, 'openDroppedFiles').mockResolvedValue(undefined),
  compare: vi.spyOn(commands.compare, 'compareDropped').mockResolvedValue(undefined),
  compareWith: vi.spyOn(commands.compare, 'compareWithActive').mockResolvedValue(undefined),
});
let called: ReturnType<typeof spies>;

beforeEach(() => {
  document.body.append(overlay.element);
  called = spies();
});
afterEach(() => {
  drag('dragleave', 1);
  setMinimalEditionForTests(false);
  for (const tab of [...state.tabs]) state.closeTab(tab.id);
  vi.restoreAllMocks();
});

describe('dragging files over the window', () => {
  it('offers comparing first for two files, and opening each beside it', async () => {
    drag('dragenter', 2);
    expect(overlay.element.classList.contains('active')).toBe(true);
    expect(titles()).toEqual([t('drop.compare'), t('drop.openEach')]);
    layOut();
    drag('dragover', 2, 20);
    expect(current()).toBe(t('drop.compare'));
    drag('drop', 2, 20);
    expect(overlay.element.classList.contains('active')).toBe(false);
    await vi.waitFor(() => expect(called.compare).toHaveBeenCalledOnce());
    expect(called.compare.mock.calls[0][0].map((file) => file.name)).toEqual(['0.csv', '1.csv']);
    expect(called.open).not.toHaveBeenCalled();
  });

  it('opens two files dropped on the other place', async () => {
    drag('dragenter', 2);
    layOut();
    drag('dragover', 2, 180);
    expect(current()).toBe(t('drop.openEach'));
    drag('drop', 2, 180);
    await vi.waitFor(() => expect(called.open).toHaveBeenCalledOnce());
    expect(called.compare).not.toHaveBeenCalled();
  });

  it('offers to check one file before sending it, when nothing is open', async () => {
    called.open.mockImplementation(async () => void state.addTab('now.csv', doc('a\n'), null));
    const run = vi.spyOn(commands, 'run').mockResolvedValue(undefined);
    drag('dragenter', 1);
    expect(titles()).toEqual([t('drop.open'), t('drop.check')]);
    layOut();
    drag('dragover', 1, 150);
    drag('drop', 1, 150);
    await vi.waitFor(() => expect(run).toHaveBeenCalledWith('file.check'));
    expect(called.open).toHaveBeenCalledOnce();
  });

  it('only opens a file dropped to be checked where there is no table to check', async () => {
    const run = vi.spyOn(commands, 'run').mockResolvedValue(undefined);
    drag('dragenter', 1);
    layOut();
    drag('drop', 1, 150);
    await vi.waitFor(() => expect(called.open).toHaveBeenCalledOnce());
    expect(run).not.toHaveBeenCalled();
  });

  it('offers one file to be compared with the one in front, when there is one', async () => {
    state.addTab('now.csv', doc('a\n'), null);
    drag('dragenter', 1);
    expect(titles()).toEqual([t('drop.open'), t('drop.compareWith')]);
    expect(overlay.element.textContent).toContain('now.csv');
    layOut();
    drag('dragover', 1, 150);
    drag('drop', 1, 150);
    await vi.waitFor(() => expect(called.compareWith).toHaveBeenCalledOnce());
  });

  it('only opens three files or more', async () => {
    drag('dragenter', 3);
    expect(titles()).toEqual([t('drop.open')]);
    drag('drop', 3);
    await vi.waitFor(() => expect(called.open).toHaveBeenCalledOnce());
  });

  it('says what two files do where the browser does not tell how many there are', () => {
    drag('dragenter', 2, 0, false);
    expect(titles()).toEqual([t('drop.compare'), t('drop.openEach')]);
    expect(overlay.element.textContent).toContain(t('drop.compare.unknownNote'));
  });

  it('only opens files in the edition without comparing', () => {
    setMinimalEditionForTests(true);
    drag('dragenter', 2);
    expect(titles()).toEqual([t('drop.open')]);
  });
});
