// SPDX-License-Identifier: MIT
// The screen catalog's matrix and command line: which screen sizes, languages
// and looks it captures, how a run names its images, and how the arguments of
// `npm run ui:catalog` narrow a run. Pure (no browser, no file system) so
// tests/tooling/ui-catalog.test.ts can check it; ./catalog.mjs drives the
// browser and ./catalog-states.mjs lists the screens.

/**
 * The four widths the UI plan measures. Tablet and phone emulate touch, which
 * turns on the `(pointer: coarse)` rules; the phone layout starts below 700 px.
 */
export const SIZES = {
  desktop: { viewport: { width: 1400, height: 900 } },
  laptop: { viewport: { width: 1024, height: 768 } },
  tablet: { viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
};

/** App language → the browser's own locale, so number and date formats agree with it. */
export const LOCALES = { en: 'en-US', ja: 'ja-JP' };

/** Theme → [stored theme choice, the browser's colour scheme]. Hybrid (a dark
 * shell around a light grid) follows the browser, so it is captured dark. */
const THEMES = { light: ['light', 'light'], dark: ['dark', 'dark'], hybrid: ['hybrid', 'dark'] };

/** What Settings stores for each family of looks beside the theme (`src/app/appearance.ts`). */
const FAMILIES = {
  '': {},
  previous: { previousLook: '1' },
  leaf: { palette: 'leaf' },
  sky: { palette: 'sky' },
  violet: { palette: 'violet' },
  azalea: { palette: 'azalea' },
};

/**
 * Look → [stored theme choice, the browser's colour scheme, other stored
 * settings]: `light`, `dark` and `hybrid` in the default look, the same in
 * the look before it (`previous`, `previous-dark`, `previous-hybrid`) and in
 * each palette (`sky`, `sky-dark`, `sky-hybrid`, …).
 */
export const LOOKS = Object.fromEntries(
  Object.entries(FAMILIES).flatMap(([family, stored]) =>
    Object.entries(THEMES).map(([theme, choice]) => [
      family === '' ? theme : theme === 'light' ? family : `${family}-${theme}`,
      [...choice, stored],
    ]),
  ),
);

/** The looks a run captures unless --look says otherwise: what a new user can meet. */
export const DEFAULT_LOOKS = ['light', 'dark', 'hybrid'];

/** Where the images go when --out is not given, relative to the repository (ignored by git). */
export const DEFAULT_OUT = 'ui-catalog';

const USAGE = `Usage: npm run ui:catalog -- [options]

Captures every screen state in scripts/ui-check/catalog-states.mjs at each
size, language and look, checks each capture for layout problems, and writes
the images, report.json and index.html to <out>/<label>/.

  --state <ids>      states or groups to capture, comma-separated; a trailing *
                     matches a prefix (e.g. menu-*, dialogs). Default: all
  --size <list>      ${Object.keys(SIZES).join(', ')} (default: all)
  --locale <list>    ${Object.keys(LOCALES).join(', ')} (default: all)
  --look <list>      ${Object.keys(LOOKS).join(', ')}
                     (default: ${DEFAULT_LOOKS.join(', ')})
  --label <name>     the run's folder name (default: current)
  --out <dir>        parent folder of the runs (default: ${DEFAULT_OUT}/)
  --dist <dir>       the build to open (default: dist)
  --jobs <n>         captures in parallel (default: up to 4)
  --scale <n>        device pixel ratio of the images (default: 1)
  --compare <label>  after capturing, compare with that earlier run and write compare.html
  --compare-only     skip capturing; compare the existing runs only
  --fail-on-problems exit 1 when a capture has a problem, not only when one fails
  --list             print the states and exit
  --help             print this help`;

/** Splits a comma-separated list, dropping empty entries. */
function list(value) {
  return value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}

/** Checks each entry of a list option against the names it allows. */
function choose(option, value, allowed) {
  const picked = list(value);
  for (const name of picked) {
    if (!allowed.includes(name)) {
      throw new Error(`${option}: unknown value "${name}" (expected ${allowed.join(', ')})`);
    }
  }
  return picked;
}

/**
 * Parses the command line. Throws an Error whose message is meant for the
 * person; `help` and `list` ask the caller to print and exit.
 */
export function parseArgs(argv) {
  const options = {
    states: [],
    sizes: Object.keys(SIZES),
    locales: Object.keys(LOCALES),
    looks: [...DEFAULT_LOOKS],
    label: 'current',
    out: DEFAULT_OUT,
    dist: 'dist',
    jobs: 4,
    scale: 1,
    compare: null,
    compareOnly: false,
    failOnProblems: false,
    list: false,
    help: false,
  };
  const flags = {
    '--compare-only': 'compareOnly',
    '--fail-on-problems': 'failOnProblems',
    '--list': 'list',
    '--help': 'help',
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg in flags) {
      options[flags[arg]] = true;
      continue;
    }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new Error(`${arg}: missing value\n\n${USAGE}`);
    }
    i++;
    switch (arg) {
      case '--state':
        options.states.push(...list(value));
        break;
      case '--size':
        options.sizes = choose(arg, value, Object.keys(SIZES));
        break;
      case '--locale':
        options.locales = choose(arg, value, Object.keys(LOCALES));
        break;
      case '--look':
        options.looks = choose(arg, value, Object.keys(LOOKS));
        break;
      case '--label':
      case '--compare':
        if (!/^[A-Za-z0-9._-]+$/.test(value)) {
          throw new Error(`${arg}: use letters, digits, ".", "_" and "-" only`);
        }
        options[arg.slice(2)] = value;
        break;
      case '--out':
      case '--dist':
        options[arg.slice(2)] = value;
        break;
      case '--jobs':
      case '--scale': {
        const number = Number(value);
        if (!Number.isInteger(number) || number < 1 || number > 16) {
          throw new Error(`${arg}: expected a whole number from 1 to 16`);
        }
        options[arg.slice(2)] = number;
        break;
      }
      default:
        throw new Error(`unknown option ${arg}\n\n${USAGE}`);
    }
  }
  if (options.compareOnly && !options.compare) {
    throw new Error('--compare-only needs --compare <label>');
  }
  if (options.compare && options.compare === options.label) {
    throw new Error('--compare names the same run as --label');
  }
  return options;
}

export { USAGE };

/**
 * The states a run captures, in catalog order. A pattern is a state id, a
 * group name, or a prefix ending in `*`. Throws when a pattern matches
 * nothing, so a typo never quietly captures nothing.
 */
export function selectStates(states, patterns) {
  if (patterns.length === 0) {
    return states;
  }
  const matches = (state, pattern) =>
    pattern.endsWith('*')
      ? state.id.startsWith(pattern.slice(0, -1))
      : state.id === pattern || state.group === pattern;
  for (const pattern of patterns) {
    if (!states.some((state) => matches(state, pattern))) {
      throw new Error(`--state: "${pattern}" matches no state or group (see --list)`);
    }
  }
  return states.filter((state) => patterns.some((pattern) => matches(state, pattern)));
}

/** One capture's file name, without the extension: `<state>--<size>-<locale>-<look>`. */
export function captureName(stateId, size, locale, look) {
  return `${stateId}--${size}-${locale}-${look}`;
}

/**
 * Every capture of a run: each state at each chosen size, language and look,
 * except the sizes a state leaves out (`sizes` on the state, e.g. a phone-only menu).
 */
export function expandMatrix(states, { sizes, locales, looks }) {
  const captures = [];
  for (const state of states) {
    for (const size of sizes) {
      if (state.sizes && !state.sizes.includes(size)) {
        continue;
      }
      for (const locale of locales) {
        for (const look of looks) {
          captures.push({ state, size, locale, look, name: captureName(state.id, size, locale, look) });
        }
      }
    }
  }
  return captures;
}

/**
 * Checks the state list itself: unique kebab-case ids, a known group and
 * document, and sizes that exist. Returns the problems found (empty when sound).
 */
export function lintStates(states, { groups, docs }) {
  const problems = [];
  const seen = new Set();
  for (const state of states) {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(state.id)) problems.push(`${state.id}: id is not kebab-case`);
    if (seen.has(state.id)) problems.push(`${state.id}: duplicate id`);
    seen.add(state.id);
    if (!groups.includes(state.group)) problems.push(`${state.id}: unknown group "${state.group}"`);
    if (!docs.includes(state.doc)) problems.push(`${state.id}: unknown document "${state.doc}"`);
    if (typeof state.title !== 'string' || state.title === '') problems.push(`${state.id}: no title`);
    for (const size of state.sizes ?? []) {
      if (!(size in SIZES)) problems.push(`${state.id}: unknown size "${size}"`);
    }
    if (state.typing !== undefined && state.typing !== true) problems.push(`${state.id}: typing is not true`);
    if (state.act !== undefined && typeof state.act !== 'function')
      problems.push(`${state.id}: act is not a function`);
  }
  return problems;
}
