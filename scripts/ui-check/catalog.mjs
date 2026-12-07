// SPDX-License-Identifier: MIT
// The screen catalog: captures every screen state of the built app at four
// sizes, in English and Japanese, in the light, dark and hybrid looks, checks
// each capture for layout problems, and compares a run with an earlier one.
//
//   npm run build
//   npm run ui:catalog -- --label before                 # the whole matrix
//   npm run ui:catalog -- --state dialogs --size phone   # a part of it
//   npm run ui:catalog -- --label after --compare before # then compare
//
// Each run writes <out>/<label>/: one PNG per capture, report.json and
// index.html (a gallery to open in a browser). The default <out> is
// ui-catalog/, which git ignores: the images never go into the repository.
//
// The states are in ./catalog-states.mjs, the matrix and the options in
// ./catalog-matrix.mjs. The app opens from disk (file://), as a user opens it,
// with a fixed clock and time zone so two runs of the same build match.
//
// Each capture is checked for:
//   - console-error   an error in the console, or an uncaught exception
//   - page-overflow   the page is wider than the screen
//   - off-screen      a dialog, menu, list or tooltip reaches past the screen edge
//   - clipped         text cut off by its box with no ellipsis
//   - raw-key         a translation key shown instead of its text
//   - untranslated    a label of the other language shown (outside the cells and editors)
// and, as a note that does not count as a problem:
//   - truncated       text shortened with an ellipsis and no tooltip that shows it whole
//
// The exit code is 1 when a capture could not reach its state (or, with
// --fail-on-problems, when one has a problem), so a broken state is never
// mistaken for a clean screen.

/* The page.evaluate() callbacks below run in the browser, not in Node. */
/* global document, getComputedStyle, innerHeight, innerWidth, MutationObserver, navigator, setTimeout, clearTimeout, NodeFilter, requestAnimationFrame, window, DataTransfer, File, DragEvent, createImageBitmap, OffscreenCanvas, FileReader */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import {
  expandMatrix,
  LOCALES,
  LOOKS,
  lintStates,
  parseArgs,
  selectStates,
  SIZES,
  USAGE,
} from './catalog-matrix.mjs';
import { DOCS, GROUPS, SAMPLE_CSV, SAMPLE_ROWS, SAMPLE_TEXT, STATES } from './catalog-states.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
/** The moment every page sees as "now", so dates and times match between runs. */
const FIXED_TIME = new Date('2026-11-16T10:00:00+09:00');
const TIME_ZONE = 'Asia/Tokyo';
/** Language names written in their own language, which every locale shows as they are. */
const NATIVE_NAMES = new Set(['English', '日本語']);
/** Prints a line of the run's progress or result. */
const say = (line) => process.stdout.write(`${line}\n`);
/** At most this many changed pixels count as rendering noise when comparing runs. */
const NOISE_PIXELS = 4;
const PROBLEM_KINDS = ['console-error', 'page-overflow', 'off-screen', 'clipped', 'raw-key', 'untranslated'];

let options;
try {
  options = parseArgs(process.argv.slice(2));
} catch (error) {
  console.error(`ui-catalog: ${error.message}`);
  process.exit(2);
}
if (options.help) {
  say(USAGE);
  process.exit(0);
}
const stateProblems = lintStates(STATES, { groups: GROUPS, docs: DOCS });
if (stateProblems.length > 0) {
  console.error(`ui-catalog: the state list is not sound:\n  ${stateProblems.join('\n  ')}`);
  process.exit(2);
}
if (options.list) {
  for (const group of GROUPS) {
    say(`${group}:`);
    for (const state of STATES.filter((s) => s.group === group)) {
      const sizes = state.sizes ? ` [${state.sizes.join(', ')}]` : '';
      say(`  ${state.id.padEnd(28)} ${state.title}${sizes}`);
    }
  }
  say(`${STATES.length} states`);
  process.exit(0);
}

const outRoot = resolve(root, options.out);
const runDir = join(outRoot, options.label);
const indexHtml = join(resolve(root, options.dist), 'index.html');

// ---------------------------------------------------------------------------
// Text checks: translation keys, and labels of the other language.

function readLocale(name) {
  return JSON.parse(readFileSync(join(root, 'src', 'locales', `${name}.json`), 'utf8'));
}

/**
 * The strings that would be wrong to see in `locale`: the other language's
 * labels that differ from this language's and appear nowhere in it, with at
 * least three letters (so "OK" or "CSV" never count).
 */
function foreignLabels(locale, locales) {
  const own = locales[locale];
  const ownValues = new Set(Object.values(own));
  const foreign = new Set();
  for (const [name, strings] of Object.entries(locales)) {
    if (name === locale) continue;
    for (const [key, value] of Object.entries(strings)) {
      const letters = value.replace(/[^\p{L}]/gu, '');
      const fits = own[key] !== value && !ownValues.has(value) && !NATIVE_NAMES.has(value);
      if (fits && letters.length >= 3 && !value.includes('{')) {
        foreign.add(value.trim());
      }
    }
  }
  return [...foreign];
}

/** Runs in the page: finds the layout and text problems of what is on screen. */
function inspectPage({ keys, foreign }) {
  const keySet = new Set(keys);
  const foreignSet = new Set(foreign);
  const vw = innerWidth;
  const vh = innerHeight;
  const problems = [];
  const describe = (el) => {
    const id = el.id ? `#${el.id}` : '';
    const classes = [...el.classList]
      .slice(0, 2)
      .map((c) => `.${c}`)
      .join('');
    const role = el.getAttribute('role') ? `[role=${el.getAttribute('role')}]` : '';
    return `${el.tagName.toLowerCase()}${id}${classes}${role}`;
  };
  const shown = (el) => {
    const rect = el.getBoundingClientRect();
    // A box of a pixel or less is there for screen readers only (visually hidden).
    if (rect.width <= 1 || rect.height <= 1) return false;
    const style = getComputedStyle(el);
    return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) > 0;
  };
  const scrollWidth = document.documentElement.scrollWidth;
  if (scrollWidth > vw + 1) {
    problems.push({
      kind: 'page-overflow',
      where: 'html',
      detail: `${scrollWidth - vw}px wider than the screen`,
    });
  }
  for (const el of document.querySelectorAll(
    '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="tooltip"]',
  )) {
    if (!shown(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.left < -1 || r.top < -1 || r.right > vw + 1 || r.bottom > vh + 1) {
      const box = `${Math.round(r.left)},${Math.round(r.top)} to ${Math.round(r.right)},${Math.round(r.bottom)}`;
      problems.push({ kind: 'off-screen', where: describe(el), detail: `${box} on a ${vw}×${vh} screen` });
    }
  }
  // Cells, editors and form fields hold the document's own text, not the app's.
  const skip = (el) =>
    el.closest(
      '.vgrid-rows, textarea, input, select, [contenteditable="true"], [contenteditable=""], [aria-hidden="true"]',
    );
  const titled = (el) => {
    for (let e = el; e && e !== document.body; e = e.parentElement) {
      if (e.title || e.getAttribute('aria-label') || e.getAttribute('data-tooltip')) return true;
    }
    return false;
  };
  const clipSeen = new Set();
  const textSeen = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.nodeValue.trim();
    const el = node.parentElement;
    if (!text || !el || skip(el) || !shown(el)) continue;
    if (text.includes('.') && keySet.has(text) && !textSeen.has(`k:${text}`)) {
      textSeen.add(`k:${text}`);
      problems.push({ kind: 'raw-key', where: describe(el), detail: text });
    }
    if (foreignSet.has(text) && !textSeen.has(`f:${text}`)) {
      textSeen.add(`f:${text}`);
      problems.push({ kind: 'untranslated', where: describe(el), detail: text });
    }
    // The nearest box (within three levels) that hides overflow decides whether the text is cut:
    // compare where the text itself is laid out with the inside of that box.
    const range = document.createRange();
    range.selectNodeContents(node);
    const textBox = range.getBoundingClientRect();
    for (
      let box = el, depth = 0;
      box && box !== document.body && depth < 3;
      box = box.parentElement, depth++
    ) {
      const style = getComputedStyle(box);
      if (!/hidden|clip/.test(style.overflowX)) continue;
      const outer = box.getBoundingClientRect();
      const left = outer.left + box.clientLeft;
      const cut = Math.max(textBox.right - (left + box.clientWidth), left - textBox.left);
      if (cut <= 1) break;
      if (clipSeen.has(box)) break;
      clipSeen.add(box);
      const sample = text.length > 40 ? `${text.slice(0, 40)}…` : text;
      if (style.textOverflow === 'ellipsis') {
        if (!titled(box)) problems.push({ kind: 'truncated', where: describe(box), detail: sample });
      } else {
        problems.push({
          kind: 'clipped',
          where: describe(box),
          detail: `${sample} (${Math.round(cut)}px cut)`,
        });
      }
      break;
    }
  }
  return problems;
}

// ---------------------------------------------------------------------------
// The app driver the states use (see catalog-states.mjs).

/** Where each command was found in the menus, shared by every page of the run. */
const commandPaths = new Map();

async function settle(page, ms = 150) {
  await page.evaluate(() =>
    document.fonts.ready.then(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    ),
  );
  await page.waitForTimeout(ms);
}

/**
 * Clicks like a person; when something covers the target (on the phone a
 * submenu can sit over its neighbours), sends the click to it directly so the
 * catalog still reaches the state. What the screen looks like is then captured as is.
 */
async function press(locator) {
  try {
    await locator.click({ timeout: 2_000 });
  } catch {
    await locator.dispatchEvent('click');
  }
}

/**
 * Scrolls the target into view and lets the scrolling stop before it is
 * clicked: a menu or popover closes when the page under it scrolls, so a
 * click that scrolls first can open it and close it again.
 */
async function steady(locator) {
  await locator.scrollIntoViewIfNeeded();
  await settle(locator.page());
}

function createDriver(page, size) {
  const target = (t) => (typeof t === 'string' ? page.locator(t).first() : t);
  const menuItem = (id) => page.locator(`.menu-item[data-command="${id}"]`);
  const submenuItem = (key) => page.locator(`.menu-item[data-submenu="${key}"]`).last();
  const submenuKeys = () =>
    page.locator('.menu-item[data-submenu]').evaluateAll((els) => els.map((el) => el.dataset.submenu));

  const app = {
    page,
    size,
    async showMenuRow() {
      const toggle = page.locator('.menu-bar-toggle');
      if ((await toggle.isVisible()) && (await toggle.getAttribute('aria-expanded')) !== 'true') {
        await press(toggle);
      }
    },
    async closeMenus() {
      const open = page.locator('.menu-row [data-menu][aria-expanded="true"]');
      if ((await open.count()) > 0) await press(open.first());
    },
    async openMenu(key) {
      await app.showMenuRow();
      const button = page.locator(`.menu-row [data-menu="${key}"]`);
      if ((await button.getAttribute('aria-expanded')) !== 'true') await press(button);
    },
    async openSubmenu(menuKey, ...keys) {
      await app.openMenu(menuKey);
      for (const key of keys) await press(submenuItem(key));
    },
    /** Finds a command in the menus (at most two submenus deep) and remembers the way. */
    async locate(id) {
      const known = commandPaths.get(id);
      if (known) {
        await app.closeMenus();
        await app.openSubmenu(...known);
        if ((await menuItem(id).count()) > 0) return;
      }
      await app.closeMenus();
      await app.showMenuRow();
      const menus = await page
        .locator('.menu-row [data-menu]')
        .evaluateAll((els) => els.map((el) => el.dataset.menu));
      for (const key of menus) {
        await app.openMenu(key);
        if ((await menuItem(id).count()) > 0) return void commandPaths.set(id, [key]);
        const first = await submenuKeys();
        for (const k1 of first) {
          await submenuItem(k1).dispatchEvent('click');
          if ((await menuItem(id).count()) > 0) return void commandPaths.set(id, [key, k1]);
          for (const k2 of (await submenuKeys()).filter((k) => !first.includes(k))) {
            await submenuItem(k2).dispatchEvent('click');
            if ((await menuItem(id).count()) > 0) return void commandPaths.set(id, [key, k1, k2]);
          }
        }
        await app.closeMenus();
      }
      throw new Error(`no menu item runs ${id}`);
    },
    async command(id) {
      await app.locate(id);
      const item = menuItem(id).last();
      if (await item.isDisabled()) throw new Error(`the menu item ${id} is disabled here`);
      await press(item);
      await settle(page);
    },
    cell: (row, col) => page.locator(`.vgrid-rows .vcell[data-row="${row}"][data-col="${col}"]`).first(),
    async select(r0, c0, r1 = r0, c1 = c0) {
      await app.cell(r0, c0).click();
      if (r1 !== r0 || c1 !== c0) await app.cell(r1, c1).click({ modifiers: ['Shift'] });
    },
    async click(t) {
      await steady(target(t));
      await target(t).click();
      await settle(page);
    },
    async rightClick(t) {
      await steady(target(t));
      await target(t).click({ button: 'right' });
      await settle(page);
    },
    async toolbar(id) {
      const button = page.locator(`.app-toolbar-button[data-command="${id}"]`);
      if (!(await button.isVisible())) throw new Error(`the toolbar shows no ${id} button here`);
      await steady(button);
      await button.click();
      await settle(page);
    },
    press: (keys) => page.keyboard.press(keys),
    type: (text) => page.keyboard.type(text),
    async paste(text) {
      await page.evaluate((t) => navigator.clipboard.writeText(t), text);
      await page.keyboard.press('Control+V');
      await settle(page);
    },
  };
  return app;
}

/**
 * Runs in the page: resolves once the document has gone 200 ms without a
 * change (at most 3 s), so a grid that paints its cells late is captured
 * painted. Under load that can take longer than the fixed settle above.
 */
function quietDom() {
  return new Promise((done) => {
    let timer;
    const observer = new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(finish, 200);
    });
    const finish = () => {
      observer.disconnect();
      clearTimeout(limit);
      done();
    };
    const limit = setTimeout(finish, 3_000);
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
    timer = setTimeout(finish, 200);
  });
}

/** Opens the document a state starts from. */
async function openDoc(app, doc) {
  const { page } = app;
  if (doc === 'home') {
    await page.waitForSelector('.welcome-screen');
    return;
  }
  if (doc === 'csv') {
    await page.evaluate((csv) => {
      const data = new DataTransfer();
      data.items.add(new File([csv], 'sales.csv', { type: 'text/csv' }));
      window.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
    }, SAMPLE_CSV);
    await app.cell(1, 0).waitFor();
    return;
  }
  if (doc === 'rsf') {
    await app.command('file.new');
    // Paste the rows, and paste again if they did not arrive (the grid may not have had focus yet).
    for (let attempt = 0; ; attempt++) {
      await app.cell(0, 0).click();
      await app.paste(SAMPLE_ROWS.map((row) => row.join('\t')).join('\n'));
      const arrived = await app
        .cell(1, 0)
        .filter({ hasText: SAMPLE_ROWS[1][0] })
        .waitFor({ timeout: 2_000 })
        .then(() => true)
        .catch(() => false);
      if (arrived) break;
      if (attempt === 2) throw new Error('the sample rows never arrived in the grid');
    }
    await app.select(1, 2, 6, 4);
    return;
  }
  const commands = {
    markdown: 'file.newMarkdown',
    json: 'file.newJson',
    yaml: 'file.newYaml',
    text: 'file.newText',
  };
  await app.command(commands[doc]);
  // Markdown opens in its visual mode: fill the source, then go back.
  const modes = page.locator('.markdown-mode-button');
  if (doc === 'markdown') await press(modes.first());
  await page.locator(`#${doc}-sheet-source`).fill(SAMPLE_TEXT[doc]);
  if (doc === 'markdown') await press(modes.last());
  await settle(page, 300);
}

// ---------------------------------------------------------------------------
// Capturing.

async function capture(browser, item, texts) {
  const { state, size, locale, look, name } = item;
  const [theme, colorScheme] = LOOKS[look];
  const context = await browser.newContext({
    ...SIZES[size],
    locale: LOCALES[locale],
    timezoneId: TIME_ZONE,
    colorScheme,
    deviceScaleFactor: options.scale,
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  const problems = [];
  try {
    await context.clock.setFixedTime(FIXED_TIME);
    await context.addInitScript(
      ([l, t]) => {
        // Only on the first load: a state that reloads keeps what it changed.
        if (!window.sessionStorage.getItem('ui-catalog')) {
          window.localStorage.setItem('refrain-csv-html.locale', l);
          window.localStorage.setItem('refrain-csv-html.theme', t);
          window.sessionStorage.setItem('ui-catalog', '1');
        }
      },
      [locale, theme],
    );
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    page.on('pageerror', (error) =>
      problems.push({ kind: 'console-error', where: 'page', detail: error.message }),
    );
    page.on('console', (message) => {
      if (message.type() === 'error')
        problems.push({ kind: 'console-error', where: 'console', detail: message.text() });
    });
    const started = Date.now();
    await page.goto(pathToFileURL(indexHtml).href);
    await page.waitForSelector('.menu-bar', { timeout: 15_000 });
    const app = createDriver(page, size);
    try {
      await openDoc(app, state.doc);
      if (state.act) await state.act(app);
    } catch (error) {
      // Keep what the screen showed when the state could not be reached.
      await page.screenshot({ path: join(runDir, `${name}--failed.png`) }).catch(() => {});
      throw error;
    }
    await settle(page, 250);
    await page.evaluate(quietDom);
    problems.push(...(await page.evaluate(inspectPage, texts[locale])));
    await page.screenshot({ path: join(runDir, `${name}.png`), animations: 'disabled', caret: 'hide' });
    return { name, state: state.id, size, locale, look, ms: Date.now() - started, problems };
  } finally {
    await context.close();
  }
}

async function captureAll() {
  if (!existsSync(indexHtml)) {
    console.error(`ui-catalog: ${indexHtml} does not exist — run \`npm run build\` first`);
    process.exit(1);
  }
  let states;
  try {
    states = selectStates(STATES, options.states);
  } catch (error) {
    console.error(`ui-catalog: ${error.message}`);
    process.exit(2);
  }
  const items = expandMatrix(states, options);
  if (items.length === 0) {
    console.error('ui-catalog: those options select no capture');
    process.exit(2);
  }
  mkdirSync(runDir, { recursive: true });
  const locales = { en: readLocale('en'), ja: readLocale('ja') };
  const keys = Object.keys(locales.en);
  const texts = Object.fromEntries(
    Object.keys(LOCALES).map((l) => [l, { keys, foreign: foreignLabels(l, locales) }]),
  );

  const jobs = Math.min(options.jobs, Math.max(1, availableParallelism()), items.length);
  say(`ui-catalog: ${items.length} captures of ${states.length} states, ${jobs} at a time → ${runDir}`);
  const browser = await chromium.launch();
  const results = [];
  const failures = [];
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++];
      let lastError;
      // One retry: a fresh page, in case the first one hit a timing edge.
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          results.push(await capture(browser, item, texts));
          lastError = undefined;
          break;
        } catch (error) {
          lastError = error;
        }
      }
      if (lastError) {
        failures.push({ name: item.name, state: item.state.id, error: lastError.message.split('\n')[0] });
      }
      done++;
      if (done % 25 === 0 || done === items.length) say(`  ${done}/${items.length}`);
    }
  };
  await Promise.all(Array.from({ length: jobs }, worker));
  await browser.close();

  const order = new Map(items.map((item, index) => [item.name, index]));
  results.sort((a, b) => order.get(a.name) - order.get(b.name));
  const report = {
    label: options.label,
    dist: options.dist,
    capturedAt: new Date().toISOString(),
    matrix: { sizes: options.sizes, locales: options.locales, looks: options.looks, scale: options.scale },
    states: states.map(({ id, group, title }) => ({ id, group, title })),
    captures: results,
    failures,
  };
  writeFileSync(join(runDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(join(runDir, 'index.html'), galleryHtml(report));
  return report;
}

// ---------------------------------------------------------------------------
// The gallery and the comparison pages (local files, never served).

const escapeHtml = (text) =>
  String(text).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );

const PAGE_STYLE = `body{font:14px/1.5 system-ui,sans-serif;margin:24px;color:#1f2328;background:#fff}
h1{font-size:20px}h2{font-size:16px;margin-top:32px;border-bottom:1px solid #d0d7de}h3{font-size:14px;margin:20px 0 6px}
.grid{display:flex;flex-wrap:wrap;gap:12px}.shot{width:260px;margin:0}.shot img{width:100%;height:200px;object-fit:contain;object-position:top;background:#f6f8fa;border:1px solid #d0d7de;display:block}
.shot figcaption{font-size:12px;color:#57606a}.bad{color:#cf222e}.note{color:#9a6700}ul{margin:4px 0;padding-left:18px;font-size:12px}
table{border-collapse:collapse}td,th{border:1px solid #d0d7de;padding:2px 8px;text-align:left}
.cmp{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;max-width:1500px}.cmp img{width:100%;border:1px solid #d0d7de}`;

function galleryHtml(report) {
  const counts = {};
  for (const c of report.captures) for (const p of c.problems) counts[p.kind] = (counts[p.kind] ?? 0) + 1;
  const rows = Object.entries(counts)
    .map(([kind, n]) => `<tr><td>${escapeHtml(kind)}</td><td>${n}</td></tr>`)
    .join('');
  const byState = Map.groupBy(report.captures, (c) => c.state);
  const sections = GROUPS.map((group) => {
    const states = report.states.filter((s) => s.group === group && byState.has(s.id));
    if (states.length === 0) return '';
    const body = states
      .map((s) => {
        const shots = byState
          .get(s.id)
          .map((c) => {
            const items = c.problems
              .map((p) => {
                const cls = PROBLEM_KINDS.includes(p.kind) ? 'bad' : 'note';
                return `<li class="${cls}">${escapeHtml(p.kind)}: ${escapeHtml(p.where)} — ${escapeHtml(p.detail)}</li>`;
              })
              .join('');
            const file = `${encodeURIComponent(c.name)}.png`;
            return `<figure class="shot"><a href="${file}"><img loading="lazy" src="${file}" alt=""></a><figcaption>${escapeHtml(`${c.size} · ${c.locale} · ${c.look}`)}</figcaption>${items ? `<ul>${items}</ul>` : ''}</figure>`;
          })
          .join('');
        return `<h3 id="${escapeHtml(s.id)}">${escapeHtml(s.title)} <small>(${escapeHtml(s.id)})</small></h3><div class="grid">${shots}</div>`;
      })
      .join('');
    return `<h2>${escapeHtml(group)}</h2>${body}`;
  }).join('');
  const failed = report.failures
    .map((f) => `<li class="bad">${escapeHtml(f.name)}: ${escapeHtml(f.error)}</li>`)
    .join('');
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>Screen catalog: ${escapeHtml(report.label)}</title><style>${PAGE_STYLE}</style>
<h1>Screen catalog: ${escapeHtml(report.label)}</h1><p>${report.captures.length} captures, ${report.failures.length} failed. Built from ${escapeHtml(report.dist)} at ${escapeHtml(report.capturedAt)}.</p>
${rows ? `<table><tr><th>Finding</th><th>Count</th></tr>${rows}</table>` : '<p>No findings.</p>'}
${failed ? `<h2>Could not capture</h2><ul>${failed}</ul>` : ''}${sections}</html>\n`;
}

/** Runs in the page: compares two PNGs pixel by pixel and draws the differences in red. */
async function diffImages([before, after]) {
  const load = async (base64) =>
    createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob());
  const [a, b] = await Promise.all([load(before), load(after)]);
  if (a.width !== b.width || a.height !== b.height) {
    return { changed: -1, detail: `size ${a.width}×${a.height} → ${b.width}×${b.height}` };
  }
  const pixels = (bitmap) => {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d');
    context.drawImage(bitmap, 0, 0);
    return context.getImageData(0, 0, bitmap.width, bitmap.height);
  };
  const pa = pixels(a);
  const pb = pixels(b);
  const out = new OffscreenCanvas(b.width, b.height);
  const context = out.getContext('2d');
  const diff = context.createImageData(b.width, b.height);
  let changed = 0;
  for (let i = 0; i < pa.data.length; i += 4) {
    const delta = Math.max(
      Math.abs(pa.data[i] - pb.data[i]),
      Math.abs(pa.data[i + 1] - pb.data[i + 1]),
      Math.abs(pa.data[i + 2] - pb.data[i + 2]),
    );
    if (delta > 8) {
      changed++;
      diff.data.set([220, 30, 30, 255], i);
    } else {
      const grey = 255 - (255 - (pb.data[i] + pb.data[i + 1] + pb.data[i + 2]) / 3) * 0.25;
      diff.data.set([grey, grey, grey, 255], i);
    }
  }
  if (changed === 0) return { changed: 0 };
  context.putImageData(diff, 0, 0);
  const blob = await out.convertToBlob({ type: 'image/png' });
  const url = await new Promise((done) => {
    const reader = new FileReader();
    reader.onload = () => done(reader.result);
    reader.readAsDataURL(blob);
  });
  return { changed, image: url.slice(url.indexOf(',') + 1) };
}

async function compareRuns(beforeLabel) {
  const beforeDir = join(outRoot, beforeLabel);
  const read = (dir) => JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8'));
  for (const dir of [beforeDir, runDir]) {
    if (!existsSync(join(dir, 'report.json'))) {
      console.error(`ui-catalog: ${dir} has no report.json — capture that run first`);
      process.exit(1);
    }
  }
  const before = new Map(read(beforeDir).captures.map((c) => [c.name, c]));
  const after = new Map(read(runDir).captures.map((c) => [c.name, c]));
  const diffDir = join(runDir, `diff-${beforeLabel}`);
  mkdirSync(diffDir, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const changed = [];
  for (const name of after.keys()) {
    if (!before.has(name)) continue;
    const a = readFileSync(join(beforeDir, `${name}.png`));
    const b = readFileSync(join(runDir, `${name}.png`));
    if (a.equals(b)) continue;
    const result = await page.evaluate(diffImages, [a.toString('base64'), b.toString('base64')]);
    // A few pixels are antialiasing noise (a selection handle's edge), not a change anyone sees.
    if (result.changed >= 0 && result.changed <= NOISE_PIXELS) continue;
    if (result.image) writeFileSync(join(diffDir, `${name}.png`), Buffer.from(result.image, 'base64'));
    const total = b.readUInt32BE(16) * b.readUInt32BE(20);
    changed.push({ name, changed: result.changed, share: result.changed / total, detail: result.detail });
  }
  await browser.close();
  changed.sort((x, y) => y.share - x.share);
  const onlyBefore = [...before.keys()].filter((n) => !after.has(n));
  const onlyAfter = [...after.keys()].filter((n) => !before.has(n));
  const rel = (dir, name) => `${dir}/${encodeURIComponent(name)}.png`;
  const blocks = changed
    .map((c) => {
      const what = c.detail ?? `${c.changed} pixels (${(c.share * 100).toFixed(2)}%)`;
      const diff = c.detail
        ? ''
        : `<img loading="lazy" src="${rel(`diff-${encodeURIComponent(beforeLabel)}`, c.name)}" alt="">`;
      return `<h3>${escapeHtml(c.name)} <small>${escapeHtml(what)}</small></h3><div class="cmp"><img loading="lazy" src="${rel(`../${encodeURIComponent(beforeLabel)}`, c.name)}" alt=""><img loading="lazy" src="${rel('.', c.name)}" alt="">${diff}</div>`;
    })
    .join('');
  const list = (title, names) =>
    names.length
      ? `<h2>${escapeHtml(title)}</h2><ul>${names.map((n) => `<li>${escapeHtml(n)}</li>`).join('')}</ul>`
      : '';
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Compare ${escapeHtml(beforeLabel)} → ${escapeHtml(options.label)}</title><style>${PAGE_STYLE}</style>
<h1>${escapeHtml(beforeLabel)} → ${escapeHtml(options.label)}</h1><p>${changed.length} of ${[...after.keys()].filter((n) => before.has(n)).length} captures changed. Each row: before, after, and the changed pixels in red.</p>
${list(`Only in ${beforeLabel}`, onlyBefore)}${list(`Only in ${options.label}`, onlyAfter)}${blocks}</html>\n`;
  writeFileSync(join(runDir, `compare-${beforeLabel}.html`), html);
  say(
    `ui-catalog: ${changed.length} captures differ from ${beforeLabel} → ${join(runDir, `compare-${beforeLabel}.html`)}`,
  );
  return changed;
}

// ---------------------------------------------------------------------------

let exitCode = 0;
if (!options.compareOnly) {
  const report = await captureAll();
  const counts = {};
  for (const c of report.captures) for (const p of c.problems) counts[p.kind] = (counts[p.kind] ?? 0) + 1;
  const problemCount = PROBLEM_KINDS.reduce((sum, kind) => sum + (counts[kind] ?? 0), 0);
  say(`ui-catalog: ${report.captures.length} captured, ${report.failures.length} could not be captured`);
  for (const [kind, n] of Object.entries(counts)) say(`  ${kind}: ${n}`);
  for (const f of report.failures) say(`  FAILED ${f.name}: ${f.error}`);
  say(`ui-catalog: open ${join(runDir, 'index.html')}`);
  if (report.failures.length > 0 || (options.failOnProblems && problemCount > 0)) exitCode = 1;
}
if (options.compare) {
  await compareRuns(options.compare);
}
process.exit(exitCode);
