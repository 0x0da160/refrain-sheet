// SPDX-License-Identifier: MIT
/**
 * Offline support for the hosted build: registers the service worker that
 * scripts/lib/pwa.mjs generates (sw.js) and reports when a newer version is
 * waiting. It never decides when to apply an update: the shell calls applyUpdate
 * only once nothing is unsaved, because applying it reloads the page. The
 * files the page has open cross that reload in the worker's memory
 * (`takeKeptFiles`). The offline file:// build never reaches this module (the
 * shell checks __HOSTED_PWA__).
 */

/** The worker script at the hosted site root, so its scope covers the whole app. */
export const SERVICE_WORKER_URL = '/sw.js';

/** Where the reloaded page finds, in `sessionStorage`, which files the worker keeps for it, and how many. */
export const KEPT_FILES_KEY = 'refrain-sheet-kept-files';

/** How long the worker may take to answer the page. */
const ANSWER_MS = 10_000;

/** How long the waiting version may take to take over. Chrome takes about a second even when idle. */
const TAKEOVER_MS = 15_000;

export interface OfflineSupport {
  /**
   * Lets the waiting version take over, then reloads the page into it. `files`
   * are what the reloaded page opens again: anything the browser can copy to a
   * worker. False when the update did not happen: the page is as it was.
   */
  applyUpdate(files: readonly unknown[]): Promise<boolean>;
}

export interface OfflineSupportOptions {
  readonly container: ServiceWorkerContainer;
  readonly document: Document;
  /** Reloads the page. Injected so the flow can be tested without a browser. */
  readonly reload: () => void;
  /** Called each time a newer version is ready to take over. */
  readonly onUpdateReady: () => void;
}

/**
 * Registers the worker and watches for updates. Resolves to null when the
 * browser refuses the registration; the app then still works, only offline use
 * is unavailable.
 */
export async function startOfflineSupport(options: OfflineSupportOptions): Promise<OfflineSupport | null> {
  const { container, reload, onUpdateReady } = options;
  let registration: ServiceWorkerRegistration;
  try {
    registration = await container.register(SERVICE_WORKER_URL);
  } catch {
    return null;
  }

  // A version installed on an earlier visit may already be waiting.
  if (registration.waiting && container.controller) {
    onUpdateReady();
  }
  registration.addEventListener('updatefound', () => {
    const installing = registration.installing;
    if (!installing) {
      return;
    }
    installing.addEventListener('statechange', () => {
      // A first install replaces nothing, so it is not an update.
      if (installing.state === 'installed' && container.controller) {
        onUpdateReady();
      }
    });
  });
  // Look for a newer version whenever the app is shown again.
  options.document.addEventListener('visibilitychange', () => {
    if (options.document.visibilityState === 'visible') {
      void registration.update().catch(() => undefined);
    }
  });

  return {
    async applyUpdate(files) {
      // Nothing waits when another tab already took the update. This page
      // still runs the older code, so it only has to reload.
      const { waiting } = registration;
      if (files.length > 0 && !(await keepFiles(waiting ?? container.controller, files))) {
        return false;
      }
      if (waiting && !(await takeOver(container, waiting))) {
        sessionStorage.removeItem(KEPT_FILES_KEY);
        return false;
      }
      reload();
      return true;
    },
  };
}

/** Lets `waiting` take over. False when it does not within {@link TAKEOVER_MS}, or a still newer version replaced it. */
function takeOver(container: ServiceWorkerContainer, waiting: ServiceWorker): Promise<boolean> {
  return new Promise((resolve) => {
    const settle = (taken: boolean): void => {
      clearTimeout(timer);
      container.removeEventListener('controllerchange', onTaken);
      waiting.removeEventListener('statechange', onState);
      resolve(taken);
    };
    const onTaken = (): void => settle(true);
    const onState = (): void => {
      if (waiting.state !== 'installed') {
        settle(waiting.state !== 'redundant');
      }
    };
    const timer = setTimeout(() => settle(false), TAKEOVER_MS);
    container.addEventListener('controllerchange', onTaken);
    waiting.addEventListener('statechange', onState);
    waiting.postMessage({ type: 'SKIP_WAITING' });
    // Another tab may have let it take over while this page handed over its files.
    onState();
  });
}

/** Sends `message` to the worker; undefined when it does not answer, as an older version does not. */
function ask(worker: ServiceWorker, message: Record<string, unknown>): Promise<unknown> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    const settle = (answer: unknown): void => {
      clearTimeout(timer);
      port1.close();
      resolve(answer);
    };
    const timer = setTimeout(() => settle(undefined), ANSWER_MS);
    port1.onmessage = ({ data }) => settle(data);
    port1.onmessageerror = () => settle(undefined);
    try {
      worker.postMessage(message, [port2]);
    } catch {
      settle(undefined); // something in the message cannot be copied
    }
  });
}

/** Leaves `files` with the worker for the page after the reload. False when that page would not get them. */
async function keepFiles(worker: ServiceWorker | null, files: readonly unknown[]): Promise<boolean> {
  const key = crypto.randomUUID();
  if (!worker || (await ask(worker, { type: 'KEEP_FILES', key, files })) !== true) {
    return false;
  }
  try {
    sessionStorage.setItem(KEPT_FILES_KEY, `${key} ${files.length}`);
    return true;
  } catch {
    return false;
  }
}

/** What an update left for the page it reloaded. */
export interface KeptFiles {
  /** What `applyUpdate` was given, from a version that may differ from this one; empty when the worker lost it. */
  files: unknown[];
  /** How many there were. */
  count: number;
}

/** The files this page had open before an update reloaded it, or null when none did. They are given once. */
export async function takeKeptFiles(container: ServiceWorkerContainer): Promise<KeptFiles | null> {
  let kept: string | null = null;
  try {
    kept = sessionStorage.getItem(KEPT_FILES_KEY);
    sessionStorage.removeItem(KEPT_FILES_KEY);
  } catch {
    // No storage, so no update left anything.
  }
  if (kept === null) {
    return null;
  }
  const [key, count] = kept.split(' ');
  const worker = container.controller ?? (await container.getRegistration())?.active;
  const files = worker ? await ask(worker, { type: 'TAKE_FILES', key }) : null;
  return { files: Array.isArray(files) ? files : [], count: Number(count) || 0 };
}
