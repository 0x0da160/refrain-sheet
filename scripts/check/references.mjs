// SPDX-License-Identifier: MIT
// References gate: a file named in a comment, a document or a workflow exists.
//
// A comment that says "see x.ts" is worse than no comment once x.ts is
// renamed, and nothing else notices: the compiler, the linter and the tests
// all ignore comments. This script reads every tracked file and fails on
//
//   1. a repository path (`src/…`, `scripts/…`, …) that names no tracked file
//      or directory. In TypeScript, JavaScript, CSS and Rust only comments
//      count; in every other text file (workflows, Markdown, JSON, …) all of
//      it does, and
//   2. in a comment, a bare source file name (`x.ts`, `a/x.css`) that no
//      tracked file ends with.
//
// Out of scope: records of the past, which name files as they were then (the
// changelogs, the accepted scan findings, the design system's decisions),
// third-party skills, and the fixture corpus. Markdown links in knowledge/ are
// checked by scripts/check/knowledge.mjs.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TOP = ['src', 'scripts', 'tests', 'knowledge', 'docs', 'wasm', 'bench', 'site', 'design-system'];
const HIDDEN_TOP = ['.github', '.claude'];
const TOP_RE = [...TOP, ...HIDDEN_TOP.map((d) => `\\${d}`)].join('|');
const EXTENSIONS = 'ts|mjs|cjs|js|css|rs|md|json|jsonc|html|yml|yaml|toml|sh|svg|png';

const REPO_PATH = new RegExp(
  `(?<![\\w./@{}$-])(?:${TOP_RE})/(?:[\\w.-]+/)*(?:[\\w.-]*[\\w-]\\.(?:${EXTENSIONS})(?![\\w/*{<-]|\\.\\w)|(?=[\`'")\\s,.;:]|$))`,
  'g',
);
const BARE_NAME = /(?<![\w./*<>{}$@-])(?:[\w-]+\/)*[\w-]+(?:\.test)?\.(?:ts|mjs|css|rs|yml)(?![\w/*-]|\.\w)/g;

const CODE = /\.(?:ts|mjs|cjs|js|css|rs)$/;
const TEXT =
  /(?:\.(?:md|json|jsonc|html|yml|yaml|toml|sh)|(?:^|\/)(?:Dockerfile|\.prettierignore|CODEOWNERS))$/;
const SKIPPED = [
  /(?:^|\/)CHANGELOG[^/]*$/,
  /^docs\/changelog\//,
  /^\.claude\/skills\/(?:modern-web-guidance|yomiyasu)\//,
  /^tests\/fixtures\//,
  /^src\/generated\//,
  /^package-lock\.json$/,
  /^docs\/security-accepted\.json$/,
  /^design-system\/(?:\w+\/)?docs\/(?:decisions|migration)\.md$/,
];

/** Paths that exist only after a build or a measurement, or that a rule quotes as an example. */
const GENERATED = [
  /^node_modules\//,
  /^bench\/(?:data|results)\//,
  /^site\/assets\//,
  /^wasm\/(?:target|pkg)\//,
];
const EXAMPLES = new Set(['x.ts', 'x/index.ts', 'a/x.css']);

/**
 * The comments of a source file, one entry a line, other lines empty. Reads
 * line by line, which is enough: a path inside a string is not a comment.
 *
 * @param {string} source
 * @returns {string[]}
 */
export function commentLines(source) {
  let inBlock = false;
  return source.split('\n').map((line) => {
    if (inBlock) {
      const end = line.indexOf('*/');
      inBlock = end === -1;
      return end === -1 ? line : line.slice(0, end);
    }
    const start = line.match(/^\s*(?:\/\*|\{\/\*)|\s\/\*(?=[\s*])/);
    if (start) {
      const from = start.index ?? 0;
      const end = line.indexOf('*/', from + start[0].length);
      inBlock = end === -1;
      return line.slice(from, end === -1 ? undefined : end);
    }
    return line.match(/(?:^|\s)\/\/.*$/)?.[0] ?? '';
  });
}

/**
 * The files `source` names that are not among `tracked`.
 *
 * @param {string} file the repository path of the source
 * @param {string} source its text
 * @param {readonly string[]} tracked every tracked path
 * @returns {{ line: number, name: string }[]}
 */
export function missingReferences(file, source, tracked) {
  const isCode = CODE.test(file);
  const lines = isCode ? commentLines(source) : source.split('\n');
  const paths = pathIndex(tracked);
  /** @type {{ line: number, name: string }[]} */
  const missing = [];
  lines.forEach((text, i) => {
    for (const [name] of text.matchAll(REPO_PATH)) {
      if (paths.has(name) || GENERATED.some((re) => re.test(name))) continue;
      missing.push({ line: i + 1, name });
    }
    if (!isCode) return;
    for (const [name] of text.matchAll(BARE_NAME)) {
      if (paths.hasTail(name) || EXAMPLES.has(name) || GENERATED.some((re) => re.test(name))) continue;
      if (missing.some((m) => m.name === name)) continue;
      missing.push({ line: i + 1, name });
    }
  });
  return missing;
}

/** @type {{ key: readonly string[], index: ReturnType<typeof buildIndex> } | null} */
let cached = null;

/** @param {readonly string[]} tracked */
function pathIndex(tracked) {
  if (cached?.key !== tracked) cached = { key: tracked, index: buildIndex(tracked) };
  return cached.index;
}

/** @param {readonly string[]} tracked */
function buildIndex(tracked) {
  const whole = new Set(tracked);
  const tails = new Set(tracked);
  for (const file of tracked) {
    for (let at = file.indexOf('/'); at !== -1; at = file.indexOf('/', at + 1)) {
      whole.add(file.slice(0, at + 1));
      tails.add(file.slice(at + 1));
    }
  }
  return {
    has: (/** @type {string} */ name) => whole.has(name) || whole.has(name.replace(/\/?$/, '/')),
    hasTail: (/** @type {string} */ name) => tails.has(name),
  };
}

function main() {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const tracked = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' })
    .split('\n')
    .filter((file) => file && existsSync(join(root, file)));
  const read = tracked.filter(
    (file) => (CODE.test(file) || TEXT.test(file)) && !SKIPPED.some((re) => re.test(file)),
  );
  let failures = 0;
  for (const file of read) {
    for (const { line, name } of missingReferences(file, readFileSync(join(root, file), 'utf8'), tracked)) {
      failures += 1;
      console.error(`check-references: FAIL: ${file}:${line}: no such file: ${name}`);
    }
  }
  if (failures > 0) process.exit(1);
  console.warn(`check-references: ok: every file named in ${read.length} files exists`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
