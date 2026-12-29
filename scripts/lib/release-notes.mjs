// SPDX-License-Identifier: MIT
// The release notes the app shows in Help > Release Notes, made from
// CHANGELOG.md and docs/changelog/ at build time.
//
// They go into a script of their own, assets/release-notes-<hash>.js, that the
// page loads beside the app with `async` and a low priority: few people open
// them, so they must not make the app take longer to start. (The offline
// build's Trusted Types policy lets no code add a script later, so the page
// names it from the start.) The script only sets a global, which
// src/app/release-notes.ts reads. The data is packed like the `packed:` modules
// (scripts/lib/packed-data.mjs).
//
// The changes under [Unreleased] are in the app too. Every merge to `main`
// puts the hosted app online under the version of the last release, so that
// section is how the app knows, and says, that it has more than that version
// has. A release files the section under its number, and the build of that
// commit is the plain version again.

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';

/**
 * One change: the English text, the Japanese one, and the points under it.
 *
 * @typedef {{ en: string, ja?: string, items?: ReleaseNote[] }} ReleaseNote
 */

/**
 * One version, or the changes after the last one (`version` null).
 *
 * @typedef {{
 *   version: string | null,
 *   date: string | null,
 *   changes: Array<{ kind: string, notes: ReleaseNote[] }>,
 * }} ReleaseNotesVersion
 */

/** What Keep a Changelog calls each kind of change; the app has a heading for each. */
export const CHANGE_KINDS = ['added', 'changed', 'deprecated', 'removed', 'fixed', 'security'];

/** Marks the Japanese text of the entry it stands under: `  - ja: …`. */
const JAPANESE = 'ja: ';

const VERSION = /^## \[(?:Unreleased|(\d+\.\d+\.\d+)\] - (\d{4}-\d{2}-\d{2}))/;

/** Where the page has the script's tag, just before `</head>`. */
const HEAD_END = '</head>';

/** `text` without its links: an Issue's number says nothing in the app, another link leaves its words. */
function withoutLinks(text) {
  return text
    .replace(/\s*\((?:[^()]*\s)?\[#\d+\]\([^)]*\)(?:,[^()]*\[#\d+\]\([^)]*\))*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
}

/**
 * The entries of a list, each with the lines that belong to it.
 *
 * @param {string[]} lines
 * @returns {ReleaseNote[]}
 */
function readNotes(lines) {
  /** @type {string[][]} */
  const entries = [];
  for (const line of lines) {
    if (line.startsWith('- ')) entries.push([line.slice(2)]);
    else if (line.trim() !== '' && entries.length === 0) {
      throw new Error(`release notes: not part of an entry: "${line}"`);
    } else if (line.trim() !== '') entries[entries.length - 1].push(line.replace(/^ {1,2}/, ''));
  }
  return entries.map((entry) => {
    const nested = entry.findIndex((line) => line.startsWith('- '));
    const text = nested === -1 ? entry : entry.slice(0, nested);
    /** @type {ReleaseNote} */
    const note = { en: withoutLinks(text.map((line) => line.trim()).join(' ')).trim() };
    const items = nested === -1 ? [] : readNotes(entry.slice(nested));
    const japanese = items.filter(({ en }) => en.startsWith(JAPANESE));
    if (japanese.length > 1) throw new Error(`release notes: two Japanese texts for "${note.en}"`);
    if (japanese.length === 1) note.ja = japanese[0].en.slice(JAPANESE.length);
    const points = items.filter((item) => !japanese.includes(item));
    if (points.length > 0) note.items = points;
    return note;
  });
}

/**
 * The versions in one changelog file, in its order. Sections about the file
 * itself are left out.
 *
 * @param {string} text
 * @returns {ReleaseNotesVersion[]}
 */
export function parseChangelog(text) {
  /** @type {ReleaseNotesVersion[]} */
  const versions = [];
  for (const section of text.split(/\n(?=## )/)) {
    const [heading, ...lines] = section.split('\n');
    const found = VERSION.exec(heading);
    if (!found) continue;
    const changes = lines
      .join('\n')
      .split(/^### /m)
      .slice(1)
      .map((group) => {
        const [name, ...entries] = group.split('\n');
        const kind = name.trim().toLowerCase();
        if (!CHANGE_KINDS.includes(kind)) throw new Error(`release notes: unknown heading "### ${name}"`);
        return { kind, notes: readNotes(entries) };
      })
      .filter(({ notes }) => notes.length > 0);
    versions.push({ version: found[1] ?? null, date: found[2] ?? null, changes });
  }
  return versions;
}

/**
 * Every version the repository has notes for, newest first, and before them
 * the changes since the last release, if there are any.
 *
 * @param {string} root the repository
 * @returns {ReleaseNotesVersion[]}
 */
export function readReleaseNotes(root) {
  const archive = join(root, 'docs', 'changelog');
  const series = readdirSync(archive)
    .filter((name) => /^\d+\.\d+\.md$/.test(name))
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
  return [join(root, 'CHANGELOG.md'), ...series.map((name) => join(archive, name))]
    .flatMap((file) => parseChangelog(readFileSync(file, 'utf8')))
    .filter(({ changes }) => changes.length > 0);
}

/**
 * How many changes a build of this tree has that no release has.
 *
 * @param {string} root the repository
 * @returns {number}
 */
export function unreleasedCount(root) {
  return readReleaseNotes(root)
    .filter(({ version }) => version === null)
    .flatMap(({ changes }) => changes)
    .reduce((sum, { notes }) => sum + notes.length, 0);
}

/**
 * What the script's data unpacks to.
 *
 * @param {string} root the repository
 * @returns {Buffer}
 */
export function releaseNotesData(root) {
  return Buffer.from(JSON.stringify(readReleaseNotes(root)));
}

/**
 * @param {string} root the repository
 * @returns {import('vite').Plugin}
 */
export function releaseNotesScript(root) {
  let base = './';
  const code = () => {
    const bytes = releaseNotesData(root);
    const packed = deflateRawSync(bytes, { level: 9, memLevel: 9 }).toString('base64');
    return `globalThis.refrainReleaseNotes={size:${bytes.length},data:'${packed}'};\n`;
  };
  const fileName = () =>
    `assets/release-notes-${createHash('sha256').update(code()).digest('base64url').slice(0, 8)}.js`;
  return {
    name: 'release-notes',
    configResolved(config) {
      base = config.base;
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (!/^\/assets\/release-notes-[\w-]+\.js$/.test(request.url ?? '')) {
          next();
          return;
        }
        response.setHeader('Content-Type', 'text/javascript');
        response.end(code());
      });
    },
    transformIndexHtml(html) {
      if (!html.includes(HEAD_END)) {
        throw new Error(`release-notes: index.html has no ${HEAD_END} to put the script before`);
      }
      return html.replace(
        HEAD_END,
        `  <script async fetchpriority="low" src="${base}${fileName()}"></script>\n  ${HEAD_END}`,
      );
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: fileName(), source: code() });
    },
  };
}
