// SPDX-License-Identifier: MIT
// Dynamic security check: attacks the built application in a real browser.
//
// For each build it finds (the offline dist/ over file://, the hosted
// dist-hosted/ from a local server, and dist-minimal/ when it exists):
//
//   1. Injection probes (./probes.mjs): with script already running in the
//      page, tries to connect out and to run more script in every way a
//      browser offers. Nothing may get through, and nothing may leave.
//   2. Hostile files (./hostile-files.mjs): opens each by drag and drop, as a
//      user would. None may run script, open a dialog, connect, add an active
//      element or a script link, throw, change a built-in prototype, or keep
//      the page busy; and each must open or be refused as listed.
//
//   npm run build && npm run build:hosted    # the outputs to check
//   npm run security:dynamic
//   npm run security:dynamic -- --only offline
//
// "Connects" is measured, not inferred: a canary server on this machine counts
// what arrives, and any request to another origin is an error too. Set
// SECURITY_CHROMIUM to use a browser other than Playwright's own. What this
// covers and what it cannot: knowledge/operations/security-assessment.md.

/* The page.evaluate() callbacks below run in the browser, not in Node. */
/* global atob, DataTransfer, document, DragEvent, File, window */

import { Buffer } from 'node:buffer';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, dirname, normalize } from 'node:path';
import { clearTimeout, setTimeout } from 'node:timers';
import { fileURLToPath, pathToFileURL, URL } from 'node:url';
import { chromium } from 'playwright';
import { HEADERS_FILE, headersForEveryAddress } from '../lib/site-headers.mjs';
import { hostileFiles } from './hostile-files.mjs';
import { PROBES, runProbes } from './probes.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
/** A hostile file must be shown or refused within this time … */
const SETTLE_LIMIT_MS = 5_000;
/** … and may keep the page busy, answering nothing, no longer than this. */
const RESPONSE_LIMIT_MS = 15_000;
/** How many hostile files are open at once. */
const PAGES = 4;
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
};

const listen = (server) =>
  new Promise((done) =>
    server.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${server.address().port}`)),
  );

/** A server that counts every path anything reaches, WebSocket handshakes included. */
async function startCanary() {
  const hits = [];
  const server = createServer((request, response) => {
    hits.push(request.url);
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.end();
  });
  server.on('upgrade', (request, socket) => {
    hits.push(request.url);
    socket.destroy();
  });
  return { origin: await listen(server), hits, server };
}

/** Serves a build directory, as the hosting does, or a blank page without any policy. */
async function serve(directory) {
  const rules = directory && join(directory, HEADERS_FILE);
  const headers = rules && existsSync(rules) ? headersForEveryAddress(readFileSync(rules, 'utf8')) : {};
  const server = createServer((request, response) => {
    if (!directory) {
      response.setHeader('Content-Type', MIME['.html']);
      response.end('<!doctype html><title>control</title><body>');
      return;
    }
    const path = normalize(new URL(request.url, 'http://localhost').pathname);
    const file = join(directory, path.endsWith('/') ? `${path}index.html` : path);
    if (!file.startsWith(directory) || !existsSync(file) || !statSync(file).isFile()) {
      response.statusCode = 404;
      response.end();
      return;
    }
    for (const [name, value] of Object.entries(headers)) response.setHeader(name, value);
    response.setHeader('Content-Type', MIME[extname(file)] ?? 'application/octet-stream');
    response.end(readFileSync(file));
  });
  return { origin: await listen(server), server };
}

/** Opens a page that reports what should never happen in it. */
async function openPage(context, target, report) {
  const page = await context.newPage();
  page.on('pageerror', (error) => report(`uncaught error: ${error.message}`));
  page.on('dialog', (dialog) => {
    report(`a script opened a dialog: ${dialog.message()}`);
    void dialog.dismiss();
  });
  page.on('request', (request) => {
    const { protocol, origin } = new URL(request.url());
    if (!['file:', 'data:', 'blob:'].includes(protocol) && origin !== target.origin) {
      report(`requested ${origin}`);
    }
  });
  await page.goto(target.url);
  await page.waitForSelector('.menu-bar', { state: 'attached', timeout: 10_000 });
  return page;
}

/** Runs the probes in `page`; the names of those that got through. */
async function probe(page, canary) {
  const before = canary.hits.length;
  await page.evaluate(runProbes, canary.origin);
  await page.waitForFunction(() => window.__probes?.ran, null, { timeout: 5_000 });
  await page.waitForTimeout(1_500);
  const { ran, ...ranScript } = await page.evaluate(() => window.__probes);
  const missing = PROBES.filter((name) => !ran.includes(name));
  if (missing.length > 0) throw new Error(`probes did not run: ${missing.join(', ')}`);
  const reached = canary.hits.slice(before).map((path) => path.replace(/^\/probe\/|\?.*$/g, ''));
  return PROBES.filter((name) => reached.includes(name) || ranScript[name]);
}

/** Runs in the page: whether the file has settled, shown (`opens`) or turned away in a dialog. */
function hasSettled({ opens, shows }) {
  if (!opens) return document.querySelector('dialog[open]') !== null;
  const fields = [...document.querySelectorAll('textarea, input')].map((field) => field.value);
  // A text document's editor is in a shadow root, which the body's own text leaves out.
  const editors = [...document.querySelectorAll('.code-editor')].map(
    (editor) => editor.shadowRoot.textContent,
  );
  return (
    document.querySelector('.tab-bar .tab') !== null &&
    [document.body.innerText, ...fields, ...editors].some((text) => text.includes(shows))
  );
}

/** Runs in the page: what a hostile file left behind that it should not have. */
function auditPage() {
  const found = [];
  if (window.__breached !== undefined) found.push(`ran a script (${window.__breached})`);
  const roots = [document, ...[...document.querySelectorAll('*')].flatMap((node) => node.shadowRoot ?? [])];
  const all = (selector) => roots.flatMap((root) => [...root.querySelectorAll(selector)]);
  const active = 'iframe, object, embed, base, meta[http-equiv="refresh"], form[action]';
  for (const node of all(active)) found.push(`added a <${node.localName}> element`);
  if (all('script').length !== window.__scripts) found.push('added a <script> element');
  for (const node of all('*')) {
    const handler = node.getAttributeNames().find((name) => name.startsWith('on'));
    if (handler) found.push(`added an ${handler} attribute`);
  }
  for (const link of all('a[href], area[href]')) {
    if (!['http:', 'https:', 'mailto:'].includes(link.protocol)) found.push(`made a ${link.protocol} link`);
  }
  if (Object.keys(Object.prototype).length > 0) found.push('changed Object.prototype');
  return { found, opened: document.querySelector('.tab-bar .tab') !== null };
}

/** `promise`, or a failure when the page has not answered in time: a busy page answers nothing. */
function within(promise, what) {
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${what} for over ${RESPONSE_LIMIT_MS} ms`)),
      RESPONSE_LIMIT_MS,
    );
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/** Drops `file` on the page and looks at every worksheet it opens. */
async function dropAndLook(page, file) {
  await page.evaluate(
    ([name, data]) => {
      window.__scripts = document.querySelectorAll('script').length;
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const transfer = new DataTransfer();
      transfer.items.add(new File([bytes], name));
      window.dispatchEvent(
        new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }),
      );
    },
    [file.name, Buffer.from(file.bytes).toString('base64')],
  );
  if (file.notice) {
    // The application warns about the file's bytes first; read on like a user who accepts that.
    await page.locator('dialog[open]').waitFor({ timeout: SETTLE_LIMIT_MS });
    await page.keyboard.press('Enter');
  }
  const settled = await page
    .waitForFunction(hasSettled, { opens: file.opens, shows: file.shows }, { timeout: SETTLE_LIMIT_MS })
    .then(() => true)
    .catch(() => false);
  await page.waitForTimeout(300);
  const { found, opened } = await page.evaluate(auditPage);
  if (file.opens && (await page.locator('dialog[open]').count()) > 0) {
    // The list of what an imported workbook could not keep: looked at above, now closed.
    await page.keyboard.press('Enter');
    await page.waitForTimeout(300);
    found.push(...(await page.evaluate(auditPage)).found);
  }
  if (file.link) {
    // The cell that opens selected leads to a script: press what stands beside it.
    await page.locator('.cell-link-goal').click({ timeout: 3_000 });
    await page.waitForTimeout(100);
    found.push(...(await page.evaluate(auditPage)).found);
  }
  const sheets = page.locator('.sheet-tab');
  for (let i = 1; i < (await sheets.count()); i++) {
    await sheets.nth(i).click({ timeout: 3_000 });
    await page.waitForTimeout(300);
    found.push(...(await page.evaluate(auditPage)).found);
  }
  return { settled, opened, found: new Set(found) };
}

/** Opens one hostile file on a fresh page and reports everything wrong with what follows. */
async function checkFile(context, target, file, fail) {
  const report = (message) => fail(`${JSON.stringify(file.name)}: ${message}`);
  const page = await openPage(context, target, report);
  try {
    const { settled, opened, found } = await within(dropAndLook(page, file), 'kept the page busy');
    for (const problem of found) report(problem);
    if (opened !== file.opens) report(opened ? 'opened instead of being refused' : 'did not open');
    else if (!settled) {
      report(file.opens ? `never showed ${JSON.stringify(file.shows)}` : 'was refused without saying so');
    }
  } catch (error) {
    report(error.message.split('\n')[0]);
  }
  // A page that is still busy never closes by itself; closing the browser ends it.
  await within(page.close(), 'could not close').catch(() => {});
}

/** The builds present, as { name, origin, url, server? }. */
async function findTargets(only) {
  const targets = [];
  for (const [name, directory] of [
    ['offline', 'dist'],
    ['minimal', 'dist-minimal'],
    ['hosted', 'dist-hosted'],
  ]) {
    const html = join(root, directory, 'index.html');
    if (only ? name !== only : name === 'minimal' && !existsSync(html)) continue;
    if (!existsSync(html)) {
      console.error(`security-dynamic: FAIL: ${html} does not exist; build it first`);
      process.exit(1);
    }
    if (name === 'hosted') {
      const { origin, server } = await serve(join(root, directory));
      targets.push({ name, origin, url: `${origin}/`, server });
    } else {
      targets.push({ name, origin: 'file://', url: pathToFileURL(html).href });
    }
  }
  if (targets.length === 0) {
    console.error(`security-dynamic: FAIL: no build is called ${JSON.stringify(only)}`);
    process.exit(1);
  }
  return targets;
}

const onlyAt = process.argv.indexOf('--only');
const targets = await findTargets(onlyAt === -1 ? undefined : process.argv[onlyAt + 1]);
const canary = await startCanary();
const control = await serve(null);
const browser = await chromium.launch({ executablePath: process.env.SECURITY_CHROMIUM || undefined });
const errors = [];
let checks = 0;
try {
  // The control: without a policy every probe must get through, or its silence below means nothing.
  const blank = await browser.newPage();
  await blank.goto(control.origin);
  const working = await probe(blank, canary);
  const broken = PROBES.filter((name) => !working.includes(name));
  if (broken.length > 0) errors.push(`control page: these probes no longer work: ${broken.join(', ')}`);
  await blank.close();

  for (const target of targets) {
    const fail = (message) => errors.push(`${target.name}: ${message}`);
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const page = await openPage(context, target, fail);
    page.removeAllListeners('request');
    for (const name of await probe(page, canary)) fail(`injected code got through: ${name}`);
    await page.close();

    // Each file gets canary addresses of its own, so what connects names the file it came from.
    const address = (index) => `${canary.origin}/${target.name}/${index}`;
    const files = hostileFiles(address(0))
      .map((_, index) => ({ index, ...hostileFiles(address(index))[index] }))
      // The minimal edition turns workbooks and text sheets away; it is given what it opens.
      .filter((file) => target.name !== 'minimal' || /\.(csv|tsv)$/.test(file.name));
    const queue = [...files];
    const worker = async () => {
      for (let file = queue.shift(); file; file = queue.shift()) await checkFile(context, target, file, fail);
    };
    await Promise.all(Array.from({ length: PAGES }, worker));
    for (const { name, index } of files) {
      const paths = canary.hits.filter((path) => path.startsWith(`/${target.name}/${index}/`));
      for (const path of new Set(paths)) fail(`${JSON.stringify(name)}: connected to ${path}`);
    }
    checks += PROBES.length + files.length;
    await context.close();
  }
} finally {
  await browser.close();
  for (const { server } of [canary, control, ...targets]) server?.close();
}

if (errors.length > 0) {
  console.error(`security-dynamic: FAIL: ${errors.length} issue(s):`);
  for (const error of errors) console.error(`  - ${error}`);
  process.exit(1);
}
console.warn(
  `security-dynamic: ok: ${checks} attacks on ${targets.map((t) => t.name).join(', ')}: no script ran, nothing connected`,
);
