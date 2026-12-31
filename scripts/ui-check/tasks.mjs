// SPDX-License-Identifier: MIT
// Task measurements: performs the UI plan's twelve representative tasks, and
// three of handing over a CSV file, in the built app (./tasks-list.mjs), counts
// the steps a person takes, estimates how long a person needs, times the app's
// response to each step, and checks that the task really got done.
//
//   npm run build
//   npm run ui:tasks -- --label before
//   npm run ui:tasks -- --label after --compare before
//
// Each run writes ui-tasks/<label>.json (ignored by git) and prints a table.
//
// What is measured, per task:
//   - steps     clicks (a <select> counts two: open, choose; a file picker one),
//               key presses (a chord counts one) and typed characters
//   - surfaces  the menus, context menus, panels, dialogs and popovers opened
//               on the way: the plan's measure of searching
//   - estimate  how long a practised person needs, by the keystroke-level
//               model (Card, Moran and Newell): K 0.28 s a key, P 1.1 s to
//               point, B 0.1 s a button press or release, H 0.4 s to move a
//               hand between keyboard and mouse, M 1.35 s to decide before each
//               action that is not the Enter or Tab ending what was just typed.
//               On the phone, taps count as pointing and no hand moves (no H).
//   - panel     the part of the estimate spent with a side panel open beside
//               or over the table (the actions that start with one open), the
//               steps taken then, and whether one is still open at the end
//   - response  for each click or key, the time from the input to the second
//               frame after it, including the automation's own overhead (so
//               about 40 ms is the floor); the run reports the slowest one and
//               the sum. A typed string is not a single input and is left out
//   - check     whether the result is on screen (or in the saved file)
//
// The app opens from disk (file://) with the File System Access pickers
// removed, so Open uses its file input and Save a download, which is how an
// automated run can hand a file in and read the saved bytes back.

/* The page.evaluate() callbacks below run in the browser, not in Node. */
/* global DataTransfer, DragEvent, File, navigator, window */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { createDriver, settle } from './app-driver.mjs';
import { LOCALES, SIZES } from './catalog-matrix.mjs';
import { SAMPLE_CSV } from './catalog-states.mjs';
import { TASK_ROWS, TASKS } from './tasks-list.mjs';
import { countSteps, estimateSeconds, panelTime } from './tasks-model.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FIXED_TIME = new Date('2026-11-16T10:00:00+09:00');
const say = (line) => process.stdout.write(`${line}\n`);

const USAGE = `Usage: npm run ui:tasks -- [options]

  --task <ids>       tasks to run, comma-separated (default: all)
  --size <name>      run every task at this size: ${Object.keys(SIZES).join(', ')}
                     (default: each task's own, desktop unless it says)
  --locale <en|ja>   the app's language (default: ja)
  --label <name>     the run's name (default: current)
  --out <dir>        where runs are written (default: ui-tasks/)
  --dist <dir>       the build to open (default: dist)
  --compare <label>  print the change from that earlier run
  --help             print this help`;

function parseArgs(argv) {
  const options = {
    tasks: [],
    size: null,
    locale: 'ja',
    label: 'current',
    out: 'ui-tasks',
    dist: 'dist',
    compare: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help') return { ...options, help: true };
    const value = argv[++i];
    if (value === undefined) throw new Error(`${arg}: missing value`);
    if (arg === '--task') options.tasks.push(...value.split(',').filter(Boolean));
    else if (arg === '--locale' && value in LOCALES) options.locale = value;
    else if (arg === '--size' && value in SIZES) options.size = value;
    else if ((arg === '--label' || arg === '--compare') && /^[A-Za-z0-9._-]+$/.test(value))
      options[arg.slice(2)] = value;
    else if (arg === '--out' || arg === '--dist') options[arg.slice(2)] = value;
    else throw new Error(`${arg} ${value}: not understood\n\n${USAGE}`);
  }
  for (const id of options.tasks) {
    if (!TASKS.some((task) => task.id === id)) throw new Error(`--task: no task "${id}"`);
  }
  return options;
}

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
  await app.command('file.new');
  await app.cell(0, 0).click();
  await page.evaluate(
    (t) => navigator.clipboard.writeText(t),
    TASK_ROWS.map((row) => row.join('\t')).join('\n'),
  );
  await page.keyboard.press('Control+V');
  await app.cell(1, 0).click();
  await settle(page);
}

async function runTask(browser, task, options, indexHtml) {
  const size = options.size ?? task.size ?? 'desktop';
  const context = await browser.newContext({
    ...SIZES[size],
    locale: LOCALES[options.locale],
    timezoneId: 'Asia/Tokyo',
    permissions: ['clipboard-read', 'clipboard-write'],
    acceptDownloads: true,
  });
  const errors = [];
  try {
    await context.clock.setFixedTime(FIXED_TIME);
    await context.addInitScript((locale) => {
      // No native pickers: Open uses a file input and Save a download (see the header).
      delete window.showOpenFilePicker;
      delete window.showSaveFilePicker;
      window.print = () => {
        window.__uiTasksPrinted = (window.__uiTasksPrinted ?? 0) + 1;
      };
      window.localStorage.setItem('refrain-csv-html.locale', locale);
    }, options.locale);
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    page.on('pageerror', (error) => errors.push(error.message));
    const downloads = [];
    page.on('download', (download) => downloads.push(download));
    await page.goto(pathToFileURL(indexHtml).href);
    await page.waitForSelector('.menu-bar', { state: 'attached', timeout: 15_000 });
    const actions = [];
    const app = createDriver(page, size, { record: (action) => actions.push(action) });
    let problem = null;
    try {
      await app.quietly(async () => {
        await openDoc(app, task.doc);
        await task.setup?.(app);
      });
      await task.run(app);
      await settle(page, 300);
    } catch (error) {
      problem = `could not finish: ${error.message.split('\n')[0]}`;
    }
    const ctx = {
      async download() {
        const download = downloads.at(-1);
        if (!download) return null;
        return readFileSync(await download.path(), 'utf8');
      },
    };
    problem ??= await task
      .check(app, ctx)
      .catch((error) => `the check failed: ${error.message.split('\n')[0]}`);
    if (errors.length > 0) problem ??= `page error: ${errors[0]}`;
    const steps = countSteps(actions);
    // Typing is timed as a whole by the automation, so only single inputs count as responses.
    const responses = actions.filter((a) => a.kind !== 'type').map((a) => a.ms);
    return {
      id: task.id,
      title: task.title,
      size,
      ok: problem === null,
      problem,
      steps,
      surfaces: actions.flatMap((a) => a.opened ?? []),
      estimateSeconds: estimateSeconds(actions, { touch: Boolean(SIZES[size].hasTouch) }),
      panel: panelTime(actions, { touch: Boolean(SIZES[size].hasTouch) }),
      responseMs: { sum: responses.reduce((a, b) => a + b, 0), max: Math.max(0, ...responses) },
      actions: actions.map(({ kind, target, keys, text, value, ms, panel }) => ({
        kind,
        target,
        keys,
        text,
        value,
        ms,
        panel,
      })),
    };
  } finally {
    await context.close();
  }
}

function table(results, before) {
  const delta = (now, then) =>
    then === undefined ? '' : ` (${now - then >= 0 ? '+' : ''}${Math.round((now - then) * 10) / 10})`;
  const rows = results.map((r) => {
    const b = before?.get(r.id);
    return [
      r.id,
      r.ok ? 'ok' : `FAILED: ${r.problem}`,
      `${r.steps.total}${delta(r.steps.total, b?.steps.total)}`,
      `${r.steps.clicks}/${r.steps.keys}/${r.steps.typed}`,
      `${r.surfaces.length}${delta(r.surfaces.length, b?.surfaces.length)}`,
      `${r.estimateSeconds}${delta(r.estimateSeconds, b?.estimateSeconds)}`,
      `${r.panel.seconds}${delta(r.panel.seconds, b?.panel?.seconds)}${r.panel.openAtEnd ? ', left open' : ''}`,
      `${r.responseMs.max}`,
    ];
  });
  const head = [
    'task',
    'result',
    'steps',
    'clicks/keys/typed',
    'surfaces',
    'estimate (s)',
    'panel open (s)',
    'slowest step (ms)',
  ];
  return [head, head.map(() => '---'), ...rows].map((cells) => `| ${cells.join(' | ')} |`).join('\n');
}

let options;
try {
  options = parseArgs(process.argv.slice(2));
} catch (error) {
  console.error(`ui-tasks: ${error.message}`);
  process.exit(2);
}
if (options.help) {
  say(USAGE);
  process.exit(0);
}
const indexHtml = join(resolve(root, options.dist), 'index.html');
if (!existsSync(indexHtml)) {
  console.error(`ui-tasks: ${indexHtml} does not exist — run \`npm run build\` first`);
  process.exit(1);
}
const outDir = resolve(root, options.out);
mkdirSync(outDir, { recursive: true });
const chosen = options.tasks.length ? TASKS.filter((task) => options.tasks.includes(task.id)) : TASKS;
const browser = await chromium.launch();
const results = [];
for (const task of chosen) {
  results.push(await runTask(browser, task, options, indexHtml));
  const last = results.at(-1);
  say(`  ${last.ok ? 'ok    ' : 'FAILED'} ${task.id}${last.ok ? '' : `: ${last.problem}`}`);
}
await browser.close();
const report = {
  label: options.label,
  locale: options.locale,
  dist: options.dist,
  measuredAt: new Date().toISOString(),
  results,
};
writeFileSync(join(outDir, `${options.label}.json`), `${JSON.stringify(report, null, 2)}\n`);
let before = null;
if (options.compare) {
  const file = join(outDir, `${options.compare}.json`);
  if (!existsSync(file)) {
    console.error(`ui-tasks: ${file} does not exist — measure that run first`);
    process.exit(1);
  }
  before = new Map(JSON.parse(readFileSync(file, 'utf8')).results.map((r) => [r.id, r]));
}
say(`\n${table(results, before)}\n`);
say(`ui-tasks: wrote ${join(outDir, `${options.label}.json`)}`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
