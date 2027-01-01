// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
// The hosted update flow (src/ui/shell/update-flow.ts). The notice appears when a
// newer version waits, and its action applies it only when nothing is unsaved.
// While it is applied the page says so and takes no more input, and the reloaded
// page opens the files again. The browser's service worker container is a fake
// installed on navigator.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { packOpenFiles } from '../../../src/app/commands/open-again';
import { setLocale, t } from '../../../src/app/i18n';
import { KEPT_FILES_KEY } from '../../../src/app/offline-support';
import { AppState } from '../../../src/app/state';
import { LosslessDocument } from '../../../src/core/csv/lossless-document';
import type { Surfaces } from '../../../src/ui/shell/surfaces';
import { installUpdateFlow, openFilesAfterUpdate } from '../../../src/ui/shell/update-flow';
import { stubUi } from '../../support/stub-ui';

class FakeWorker extends EventTarget {
  state: ServiceWorkerState = 'installed';
  /** What it gives back to the page that asks for its files. */
  files: unknown[] | null = null;
  readonly postMessage = vi.fn((message: { type: string }, ports?: MessagePort[]) => {
    ports?.[0].postMessage(message.type === 'KEEP_FILES' ? true : this.files);
  });

  get asked(): string[] {
    return this.postMessage.mock.calls.map(([message]) => message.type);
  }
}

/** Puts a service worker container on navigator, with `waiting` as the newer version. */
function installServiceWorkers(waiting: FakeWorker): void {
  const registration = Object.assign(new EventTarget(), {
    installing: null,
    waiting,
    update: vi.fn(async () => undefined),
  });
  const container = Object.assign(new EventTarget(), {
    controller: waiting,
    register: vi.fn(async () => registration),
  });
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: container });
}

function fakeSurfaces() {
  const flushed = { markdown: vi.fn(), json: vi.fn(), yaml: vi.fn(), text: vi.fn() };
  const surfaces = {
    markdownSheetView: { flushCommit: flushed.markdown },
    jsonSheetView: { flushCommit: flushed.json },
    yamlSheetView: { flushCommit: flushed.yaml },
    textSheetView: { flushCommit: flushed.text },
    grid: { hasTyped: () => false },
    formulaBar: { hasTyped: () => false },
  } as unknown as Surfaces;
  return { surfaces, flushed };
}

/** An app with a CSV file open for each name; the edited ones have an unsaved change. */
function stateWith(files: Record<string, 'saved' | 'edited'>): AppState {
  const state = new AppState();
  for (const [name, is] of Object.entries(files)) {
    const doc = LosslessDocument.fromBytes(new TextEncoder().encode('a,b\n1,2\n'));
    const tab = state.addTab(name, doc, null);
    if (is === 'edited') {
      state.editCell(tab, 0, 0, 'x');
    }
  }
  return state;
}

function noticeText(element: HTMLElement): string {
  return element.querySelector('.toast-message')?.textContent ?? '';
}

function action(element: HTMLElement): HTMLButtonElement {
  const button = element.querySelector<HTMLButtonElement>('.button');
  if (!button) {
    throw new Error('the update notice has no action');
  }
  return button;
}

/** Lets the registration and the notice set up in the background finish. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Waits until an update under way is given up, which gives the page back: the tests share its window. */
const giveUp = () => vi.advanceTimersByTimeAsync(15_000);

/** The app with its notice shown over a page that has one more part. */
async function start(state: AppState, waiting = new FakeWorker()) {
  installServiceWorkers(waiting);
  const ui = stubUi();
  const { surfaces, flushed } = fakeSurfaces();
  const banner = installUpdateFlow(state, surfaces, ui);
  const app = document.createElement('div');
  document.body.replaceChildren(app, banner.element);
  await settle();
  return { banner, ui, app, waiting, flushed };
}

beforeEach(() => {
  setLocale('en');
  sessionStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  delete (navigator as unknown as { serviceWorker?: unknown }).serviceWorker;
  document.body.replaceChildren();
});

describe('installUpdateFlow', () => {
  it('shows the notice once a newer version is waiting', async () => {
    const { banner } = await start(stateWith({}));
    expect(banner.element.hidden).toBe(false);
    expect(noticeText(banner.element)).toBe(t('update.offer', { ready: t('update.ready') }));
  });

  it('says that it is updating, and takes no more input, from the moment the action is used', async () => {
    const { banner, ui, app, waiting } = await start(stateWith({}));
    vi.useFakeTimers();
    const shortcut = vi.fn();
    window.addEventListener('keydown', shortcut);
    action(banner.element).click();
    expect(noticeText(banner.element)).toBe(t('update.applying'));
    expect(action(banner.element).disabled).toBe(true);
    expect(ui.setBusy).toHaveBeenLastCalledWith(t('update.applying'));
    expect(app.hasAttribute('inert')).toBe(true);
    expect(banner.element.hasAttribute('inert')).toBe(false);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }));
    expect(shortcut).not.toHaveBeenCalled();
    window.removeEventListener('keydown', shortcut);
    action(banner.element).click();
    await giveUp();
    expect(waiting.asked).toEqual(['SKIP_WAITING']);
  });

  it('hands the open files over before the new version takes over', async () => {
    const { banner, waiting } = await start(stateWith({ 'a.csv': 'saved', 'b.csv': 'saved' }));
    vi.useFakeTimers();
    action(banner.element).click();
    await vi.waitFor(() => expect(waiting.asked).toEqual(['KEEP_FILES', 'SKIP_WAITING']));
    const [message] = waiting.postMessage.mock.calls[0] as unknown as [{ files: unknown[] }];
    expect(message.files).toHaveLength(2);
    await giveUp();
  });

  it('gives the page back, and says so, when the update does not happen', async () => {
    const { banner, ui, app, waiting } = await start(stateWith({}));
    vi.useFakeTimers();
    action(banner.element).click();
    await giveUp();
    expect(noticeText(banner.element)).toBe(t('update.failed'));
    expect(ui.setBusy).toHaveBeenLastCalledWith(null);
    expect(app.hasAttribute('inert')).toBe(false);
    const shortcut = vi.fn();
    window.addEventListener('keydown', shortcut);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 's', bubbles: true }));
    window.removeEventListener('keydown', shortcut);
    expect(shortcut).toHaveBeenCalledTimes(1);
    // It can be tried again.
    action(banner.element).click();
    await giveUp();
    expect(waiting.asked).toEqual(['SKIP_WAITING', 'SKIP_WAITING']);
  });

  it('holds the update, and names the files, while documents have unsaved changes', async () => {
    const { banner, waiting, flushed } = await start(
      stateWith({ 'a.csv': 'edited', 'b.csv': 'saved', 'c.csv': 'edited' }),
    );
    action(banner.element).click();
    await settle();
    expect(waiting.postMessage).not.toHaveBeenCalled();
    expect(noticeText(banner.element)).toBe(t('update.unsaved', { names: '"a.csv", "c.csv"' }));
    expect(action(banner.element).disabled).toBe(false);
    // Pending cell edits are committed before the check, so they count as unsaved.
    expect(flushed.markdown).toHaveBeenCalledTimes(1);
    expect(flushed.json).toHaveBeenCalledTimes(1);
    expect(flushed.yaml).toHaveBeenCalledTimes(1);
    expect(flushed.text).toHaveBeenCalledTimes(1);
  });

  it('names only the first unsaved files of many', async () => {
    const { banner } = await start(stateWith({ a: 'edited', b: 'edited', c: 'edited', d: 'edited' }));
    action(banner.element).click();
    expect(noticeText(banner.element)).toBe(t('update.unsaved', { names: '"a", "b", "c", and 1 more' }));
  });

  it('does nothing when the action is used before offline support has started', () => {
    const waiting = new FakeWorker();
    installServiceWorkers(waiting);
    const banner = installUpdateFlow(stateWith({}), fakeSurfaces().surfaces, stubUi());
    action(banner.element).click();
    expect(waiting.postMessage).not.toHaveBeenCalled();
  });

  it('leaves the page alone where the browser has no service workers', async () => {
    const banner = installUpdateFlow(stateWith({}), fakeSurfaces().surfaces, stubUi());
    await settle();
    expect(banner.element.hidden).toBe(true);
    expect(() => action(banner.element).click()).not.toThrow();
  });
});

describe('openFilesAfterUpdate', () => {
  /** A page an update reloaded, whose worker gives back `files` out of `count`. */
  async function reloaded(files: unknown[] | null, count: number) {
    const worker = new FakeWorker();
    worker.files = files;
    installServiceWorkers(worker);
    sessionStorage.setItem(KEPT_FILES_KEY, `key ${count}`);
    const [state, ui] = [new AppState(), stubUi()];
    await openFilesAfterUpdate(state, ui);
    return { state, ui };
  }

  it('opens the files the page had open, and says that it was updated', async () => {
    const files = await packOpenFiles(stubUi(), stateWith({ 'a.csv': 'saved', 'b.csv': 'saved' }));
    // Handed over as they are: jsdom's Blob does not cross a real channel.
    vi.stubGlobal(
      'MessageChannel',
      class {
        port1 = { onmessage: (_: { data: unknown }): void => undefined, close: vi.fn() };
        port2 = { postMessage: (data: unknown) => this.port1.onmessage({ data }) };
      },
    );
    const { state, ui } = await reloaded(files, 2);
    expect(state.tabs.map(({ name }) => name)).toEqual(['a.csv', 'b.csv']);
    expect(ui.notify).toHaveBeenCalledWith(t('update.reopened'), 'info');
  });

  it('says how many files could not be opened again', async () => {
    const { ui } = await reloaded(null, 3);
    expect(ui.notify).toHaveBeenCalledWith(t('update.reopenFailed', { n: 3, failed: 3 }), 'error');
  });

  it('says nothing in a page no update reloaded', async () => {
    installServiceWorkers(new FakeWorker());
    const ui = stubUi();
    await openFilesAfterUpdate(new AppState(), ui);
    expect(ui.notify).not.toHaveBeenCalled();
  });
});
