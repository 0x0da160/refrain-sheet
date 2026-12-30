// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
// Guards the hosted build's update flow in the page (src/app/offline-support.ts)
// without a browser. The service worker container, the registration and the
// workers are small EventTarget fakes that fire the events a browser fires.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  KEPT_FILES_KEY,
  SERVICE_WORKER_URL,
  startOfflineSupport,
  takeKeptFiles,
  type OfflineSupportOptions,
} from '../../src/app/offline-support';

class FakeWorker extends EventTarget {
  state: ServiceWorkerState = 'installing';
  readonly postMessage = vi.fn();
}

class FakeRegistration extends EventTarget {
  installing: FakeWorker | null = null;
  waiting: FakeWorker | null = null;
  readonly update = vi.fn(async () => undefined);
}

class FakePage extends EventTarget {
  visibilityState: DocumentVisibilityState = 'visible';
}

function fakeContainer(controller: FakeWorker | null, register: () => Promise<unknown>) {
  return Object.assign(new EventTarget(), { controller, register: vi.fn(register) });
}

/** Starts offline support against fakes. `waiting` is a version left over from an earlier visit. */
function start({
  controlled = false,
  waiting = null,
  refuse = false,
}: { controlled?: boolean; waiting?: FakeWorker | null; refuse?: boolean } = {}) {
  const registration = new FakeRegistration();
  registration.waiting = waiting;
  const container = fakeContainer(controlled ? new FakeWorker() : null, async () => {
    if (refuse) {
      throw new TypeError('registration refused');
    }
    return registration;
  });
  const page = new FakePage();
  const reload = vi.fn();
  const onUpdateReady = vi.fn();
  const options: OfflineSupportOptions = {
    container: container as unknown as ServiceWorkerContainer,
    document: page as unknown as Document,
    reload,
    onUpdateReady,
  };
  return { container, registration, page, reload, onUpdateReady, starting: startOfflineSupport(options) };
}

describe('startOfflineSupport', () => {
  it('registers the worker at /sw.js, the site root', async () => {
    const { container, starting } = start();
    await starting;
    expect(SERVICE_WORKER_URL).toBe('/sw.js');
    expect(container.register).toHaveBeenCalledWith('/sw.js');
  });

  it('resolves to null when the browser refuses the registration, and announces nothing', async () => {
    const { onUpdateReady, starting } = start({ refuse: true });
    await expect(starting).resolves.toBeNull();
    expect(onUpdateReady).not.toHaveBeenCalled();
  });

  it('does not announce a first install, which replaces nothing', async () => {
    const { registration, onUpdateReady, starting } = start();
    await starting;
    const installing = new FakeWorker();
    registration.installing = installing;
    registration.dispatchEvent(new Event('updatefound'));
    installing.state = 'installed';
    installing.dispatchEvent(new Event('statechange'));
    expect(onUpdateReady).not.toHaveBeenCalled();
  });

  it('announces a newer version once it has installed over the running one', async () => {
    const { registration, onUpdateReady, starting } = start({ controlled: true });
    await starting;
    const installing = new FakeWorker();
    registration.installing = installing;
    registration.dispatchEvent(new Event('updatefound'));
    installing.dispatchEvent(new Event('statechange'));
    expect(onUpdateReady).not.toHaveBeenCalled();
    installing.state = 'installed';
    installing.dispatchEvent(new Event('statechange'));
    expect(onUpdateReady).toHaveBeenCalledTimes(1);
  });

  it('ignores an update event that has no installing worker', async () => {
    const { registration, onUpdateReady, starting } = start({ controlled: true });
    await starting;
    registration.dispatchEvent(new Event('updatefound'));
    expect(onUpdateReady).not.toHaveBeenCalled();
  });

  it('announces a version that an earlier visit left waiting', async () => {
    const { onUpdateReady, starting } = start({ controlled: true, waiting: new FakeWorker() });
    await starting;
    expect(onUpdateReady).toHaveBeenCalledTimes(1);
  });

  it('checks for a newer version each time the app is shown again', async () => {
    const { registration, page, starting } = start();
    await starting;
    page.visibilityState = 'hidden';
    page.dispatchEvent(new Event('visibilitychange'));
    expect(registration.update).not.toHaveBeenCalled();
    page.visibilityState = 'visible';
    page.dispatchEvent(new Event('visibilitychange'));
    expect(registration.update).toHaveBeenCalledTimes(1);
  });

  it('does not fail when a background check cannot reach the network', async () => {
    const { registration, page, starting } = start();
    await starting;
    registration.update.mockRejectedValueOnce(new Error('offline'));
    page.visibilityState = 'visible';
    page.dispatchEvent(new Event('visibilitychange'));
    // Let the rejected check settle. An unhandled rejection would fail the run.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(registration.update).toHaveBeenCalledTimes(1);
  });
});

/** A worker of a version that holds files, as the one scripts/lib/pwa.mjs makes does. */
class KeepingWorker extends FakeWorker {
  readonly kept = new Map<string, unknown>();
  override state: ServiceWorkerState = 'installed';
  override readonly postMessage = vi.fn((message: Record<string, unknown>, ports?: MessagePort[]) => {
    if (message.type === 'KEEP_FILES') {
      this.kept.set(message.key as string, message.files);
      ports?.[0].postMessage(true);
    }
    if (message.type === 'TAKE_FILES') {
      ports?.[0].postMessage(this.kept.get(message.key as string) ?? null);
    }
  });

  /** The kinds of message it was sent, in order. */
  get asked(): unknown[] {
    return this.postMessage.mock.calls.map(([message]) => message.type);
  }
}

describe('applyUpdate', () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  async function startWith(waiting: FakeWorker | null) {
    const started = start({ controlled: true, waiting });
    const support = await started.starting;
    if (!support) {
      throw new Error('offline support did not start');
    }
    return { ...started, support };
  }

  it('asks the waiting version to take over, and reloads once it has', async () => {
    const waiting = new KeepingWorker();
    const { container, reload, support } = await startWith(waiting);
    const applied = support.applyUpdate([]);
    expect(waiting.asked).toEqual(['SKIP_WAITING']);
    expect(reload).not.toHaveBeenCalled();
    container.dispatchEvent(new Event('controllerchange'));
    container.dispatchEvent(new Event('controllerchange'));
    await expect(applied).resolves.toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('reloads when the waiting version starts, should this page not be told of its new controller', async () => {
    const waiting = new KeepingWorker();
    const { reload, support } = await startWith(waiting);
    const applied = support.applyUpdate([]);
    waiting.state = 'activating';
    waiting.dispatchEvent(new Event('statechange'));
    await expect(applied).resolves.toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('reloads at once when no newer version is waiting', async () => {
    const { reload, support } = await startWith(null);
    await expect(support.applyUpdate([])).resolves.toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('hands the open files to the new version before it takes over, and the reloaded page gets them once', async () => {
    const waiting = new KeepingWorker();
    const { container, reload, support } = await startWith(waiting);
    const files = [{ name: 'a.csv' }, { name: 'b.csv' }];
    const applied = support.applyUpdate(files);
    await vi.waitFor(() => expect(waiting.asked).toEqual(['KEEP_FILES', 'SKIP_WAITING']));
    expect(reload).not.toHaveBeenCalled();
    container.dispatchEvent(new Event('controllerchange'));
    await expect(applied).resolves.toBe(true);

    container.controller = waiting;
    const page = container as unknown as ServiceWorkerContainer;
    await expect(takeKeptFiles(page)).resolves.toEqual({ files, count: 2 });
    await expect(takeKeptFiles(page)).resolves.toBeNull();
  });

  it('leaves the page alone when the new version does not take the files', async () => {
    vi.useFakeTimers();
    const waiting = new FakeWorker(); // an older version, which answers nothing
    waiting.state = 'installed';
    const { reload, support } = await startWith(waiting);
    const applied = support.applyUpdate([{ name: 'a.csv' }]);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(applied).resolves.toBe(false);
    expect(waiting.postMessage).toHaveBeenCalledTimes(1); // never asked to take over
    expect(reload).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(KEPT_FILES_KEY)).toBeNull();
  });

  it('gives up when the new version never takes over, and can be tried again', async () => {
    vi.useFakeTimers();
    const waiting = new KeepingWorker();
    const { container, reload, support } = await startWith(waiting);
    const applied = support.applyUpdate([]);
    await vi.advanceTimersByTimeAsync(15_000);
    await expect(applied).resolves.toBe(false);
    container.dispatchEvent(new Event('controllerchange'));
    expect(reload).not.toHaveBeenCalled();

    const again = support.applyUpdate([]);
    container.dispatchEvent(new Event('controllerchange'));
    await expect(again).resolves.toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('gives up when a still newer version replaced the waiting one', async () => {
    const waiting = new KeepingWorker();
    const { reload, support } = await startWith(waiting);
    const applied = support.applyUpdate([]);
    waiting.state = 'redundant';
    waiting.dispatchEvent(new Event('statechange'));
    await expect(applied).resolves.toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('takeKeptFiles', () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  it('asks nothing when no update reloaded the page', async () => {
    const worker = new KeepingWorker();
    const container = fakeContainer(worker, async () => null) as unknown as ServiceWorkerContainer;
    await expect(takeKeptFiles(container)).resolves.toBeNull();
    expect(worker.postMessage).not.toHaveBeenCalled();
  });

  it('says how many files there were when the worker no longer has them', async () => {
    sessionStorage.setItem(KEPT_FILES_KEY, 'gone 3');
    const container = fakeContainer(new KeepingWorker(), async () => null);
    await expect(takeKeptFiles(container as unknown as ServiceWorkerContainer)).resolves.toEqual({
      files: [],
      count: 3,
    });
  });
});
