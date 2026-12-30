// SPDX-License-Identifier: MIT
// Build-time pieces of the hosted build's offline support (app.refrain-sheet.com):
// which files the service worker precaches, the versioned worker script itself,
// and the web app manifest. vite.config.ts calls these after the hosted bundle
// is written, so the precache list and its version describe the files exactly
// as they are served. The offline file:// build never calls them, which keeps
// the release ZIP free of any worker or manifest (scripts/check/dist.mjs asserts it).
//
// The worker runs with the app's origin and answers its requests, so it stays
// small and does exactly four things: precache this build, serve only this
// app's own GET requests from that cache, take over only when the app asks, and
// hold an updating page's open files in memory until the page has reloaded.
// knowledge/operations/security-threat-model.md states the policy.
import { createHash } from 'node:crypto';

/** @typedef {{ src: string; [key: string]: unknown }} BrandIcon */

/** @typedef {{ icons: BrandIcon[]; [key: string]: unknown }} BrandManifest */

/** The worker script, at the hosted root so its scope covers the whole app. */
export const SERVICE_WORKER_FILE = 'sw.js';

/** The web app manifest, written at the hosted root. */
export const MANIFEST_FILE = 'manifest.webmanifest';

/** Cache names this app owns. Only caches under this prefix are ever deleted. */
export const CACHE_PREFIX = 'refrain-sheet-app-';

/** The brand's iPhone home-screen icon. iOS reads it from a link, not the manifest. */
export const APPLE_TOUCH_ICON_NAME = 'apple-touch-icon-180.png';

/** Paths the worker never precaches: the worker itself, and the header rules, which no address serves. */
const NEVER_PRECACHED = [/^sw\.js$/, /^_headers$/];

/**
 * The files to precache, from the files the hosted output holds.
 *
 * @param {string[]} paths files relative to the hosted output root, with forward slashes
 * @returns {string[]} the kept paths, sorted and unique
 */
export function selectPrecacheList(paths) {
  const kept = new Set();
  for (const path of paths) {
    if (!NEVER_PRECACHED.some((pattern) => pattern.test(path))) {
      kept.add(path);
    }
  }
  return [...kept].sort();
}

/**
 * A version for the precached content. It changes whenever any precached file
 * changes, which is what makes the browser install a new worker on deploy.
 *
 * @param {Array<{ path: string, bytes: Uint8Array | string }>} files
 * @returns {string} sixteen hexadecimal digits
 */
export function contentVersion(files) {
  const hash = createHash('sha256');
  const ordered = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  for (const { path, bytes } of ordered) {
    hash.update(path);
    hash.update('\0');
    hash.update(bytes);
    hash.update('\0');
  }
  return hash.digest('hex').slice(0, 16);
}

/**
 * The worker's body. Plain browser JavaScript, with no template literals of its
 * own, so the build can embed it verbatim.
 */
const SERVICE_WORKER_BODY = `
// Registered by the app as navigator.serviceWorker.register('/sw.js').
// A new build changes this file (through CACHE below), so the browser installs
// the new worker beside the running one. The running version keeps serving
// until the person chooses to update in the app.

self.addEventListener('install', (event) => {
  // Fetch every file fresh, not from the HTTP cache, so the new cache holds
  // exactly what this build contains. If any file cannot be fetched, the install
  // fails and the running version carries on.
  event.waitUntil(
    caches.open(CACHE).then((cache) => Promise.all(PRECACHE.map((path) => precache(cache, path)))),
  );
});

// Only this app's own pages can send the worker a message.
self.addEventListener('message', (event) => {
  const message = event.data;
  if (!message) {
    return;
  }
  // Sent by the app when the person chooses to update. Nothing else takes over early.
  if (message.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
  // The files open in a page that is about to reload into the new version, which asks
  // for them back with the same key. They are never written anywhere, and let go of
  // once they are taken, or when the page has not asked within KEEP_MS.
  if (message.type === 'KEEP_FILES') {
    event.waitUntil(keepFiles(message.key, message.files));
    event.ports[0].postMessage(true);
  }
  if (message.type === 'TAKE_FILES') {
    const kept = keptFiles.get(message.key);
    event.ports[0].postMessage(kept ? kept.files : null);
    if (kept) {
      kept.letGo();
    }
  }
});

const KEEP_MS = 60000;
const keptFiles = new Map();

// Settles once the files are let go of: until then the browser keeps the worker running.
function keepFiles(key, files) {
  return new Promise((resolve) => {
    const letGo = () => {
      clearTimeout(timer);
      keptFiles.delete(key);
      resolve();
    };
    const timer = setTimeout(letGo, KEEP_MS);
    keptFiles.set(key, { files, letGo });
  });
}

self.addEventListener('activate', (event) => {
  // Remove the caches of earlier builds. Only caches under this app's prefix are
  // touched, so the assistant's model cache is left alone.
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE)
            .map((name) => caches.delete(name)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  // Only this app's own GET requests are answered here. Google Drive, the Picker,
  // Hugging Face, and anything else cross-origin go straight to the network.
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) {
    return;
  }
  event.respondWith(answer(request));
});

function answer(request) {
  return caches.match(request, { cacheName: CACHE, ignoreSearch: true }).then((cached) => {
    if (cached) {
      return unredirected(cached);
    }
    if (request.mode === 'navigate') {
      // The app is a single page, so any address opens it, offline included.
      return caches
        .match('./index.html', { cacheName: CACHE })
        .then((shell) => (shell ? unredirected(shell) : fetch(request)));
    }
    return fetch(request).then(unredirected);
  });
}

// Safari refuses a page that the worker answers with a redirected response ("Response
// served by service worker has redirections"). The live host redirects /index.html to /,
// so the app shell can arrive through a redirect. The worker therefore answers with a
// copy of any redirected response: the same body, with no redirect.
function unredirected(response) {
  if (!response.redirected) {
    return Promise.resolve(response);
  }
  return response
    .blob()
    .then((body) => new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers }));
}

// Fetches one precached file fresh and stores it without a redirect. A file that fails
// to load, or answers with an error status, fails the install, as cache.add did.
function precache(cache, path) {
  return fetch(new Request(path, { cache: 'reload' })).then((response) => {
    if (!response.ok) {
      throw new TypeError('Request failed for ' + path + ' with status ' + response.status);
    }
    return unredirected(response).then((copy) => cache.put(new Request(path), copy));
  });
}
`;

/**
 * The complete worker script for one build.
 *
 * @param {{ version: string, precache: string[] }} options
 *   `version` from contentVersion(); `precache` from selectPrecacheList(), as
 *   paths relative to the hosted root.
 * @returns {string} the worker script
 */
export function buildServiceWorkerSource({ version, precache }) {
  const urls = precache.map((path) => `./${path}`);
  return [
    '// Generated by scripts/lib/pwa.mjs for the hosted build. Do not edit.',
    `const CACHE_PREFIX = ${JSON.stringify(CACHE_PREFIX)};`,
    `const CACHE = ${JSON.stringify(CACHE_PREFIX + version)};`,
    `const PRECACHE = ${JSON.stringify(urls)};`,
    SERVICE_WORKER_BODY,
  ].join('\n');
}

const ICON_PREFIX = '/icons/';
const FAVICON_NAME = 'favicon.svg';

/**
 * Where an icon named in the brand manifest is served from the hosted root.
 * favicon.svg is written at the root by vite.config.ts; the other icons live under icons/.
 *
 * @param {string} src the brand manifest's path, such as /icons/icon-192.png
 * @returns {string} a path relative to the hosted root, such as ./icons/icon-192.png
 */
export function iconLocation(src) {
  if (!src.startsWith(ICON_PREFIX)) {
    throw new Error(`brand icon ${src} is not under ${ICON_PREFIX}`);
  }
  const name = src.slice(ICON_PREFIX.length);
  return name === FAVICON_NAME ? `./${FAVICON_NAME}` : `./icons/${name}`;
}

/**
 * The files the installed hosted app offers to open from the operating system:
 * a double-click once the person has made it the default app for the file
 * type, or Open With. The browser lists the app for these types only once it is
 * installed, asks the person before the app first reads a file, and hands the
 * files to the page on window.launchQueue (src/app/launch-files.ts). One
 * handler covers every type, so the files picked together open as tabs of one
 * window ({@link LAUNCH_HANDLER} keeps later launches in that window too). The
 * action is the app itself, inside the manifest's scope.
 *
 * .rsf has no registered media type; it is named by an unregistered one of its
 * own, so the operating system does not take every binary file for it. XLSX
 * (an import into a new workbook), plain .txt and code files (too broad) and
 * the legacy .rcsv name are left out; File > Open still opens them.
 */
const FILE_HANDLERS = [
  {
    action: './',
    accept: {
      'text/csv': ['.csv'],
      'text/tab-separated-values': ['.tsv'],
      'application/jsonl': ['.jsonl', '.ndjson'],
      'application/x-refrain-sheet': ['.rsf'],
      'text/markdown': ['.md', '.markdown'],
      'application/json': ['.json'],
      'application/yaml': ['.yaml', '.yml'],
    },
  },
];

/**
 * Where a launch of the installed hosted app goes while it is already open:
 * to the open window, which the browser brings forward ('focus-existing'). The
 * files of the launch arrive on that window's launchQueue and open as more tabs
 * (src/app/launch-files.ts takes every launch, in order), so opening a second
 * CSV file from the desktop no longer starts a second window. Opening the app
 * from its icon brings the open window forward too. Never 'navigate-existing':
 * it reloads the open window and would throw away unsaved edits. Browsers
 * without Launch Handler (anything but desktop Chrome and Edge) ignore it.
 */
const LAUNCH_HANDLER = { client_mode: 'focus-existing' };

/**
 * The web app manifest for the hosted build: the brand's own manifest, with
 * paths made relative so it works under any base path, the file types the
 * installed app opens ({@link FILE_HANDLERS}), and where a launch goes while the
 * app is open ({@link LAUNCH_HANDLER}).
 *
 * @param {BrandManifest} master the parsed brand manifest
 * @returns {BrandManifest}
 */
export function buildWebManifest(master) {
  return {
    ...master,
    start_url: './',
    scope: './',
    icons: master.icons.map((icon) => ({ ...icon, src: iconLocation(icon.src) })),
    file_handlers: JSON.parse(JSON.stringify(FILE_HANDLERS)),
    launch_handler: { ...LAUNCH_HANDLER },
  };
}

/**
 * The brand icon files the manifest needs under icons/, sorted.
 *
 * @param {BrandManifest} master
 * @returns {string[]} file names, such as icon-192.png
 */
export function iconFileNames(master) {
  const names = new Set();
  for (const icon of master.icons) {
    const location = iconLocation(icon.src);
    if (location.startsWith('./icons/')) {
      names.add(location.slice('./icons/'.length));
    }
  }
  return [...names].sort();
}
