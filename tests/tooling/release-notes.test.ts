// SPDX-License-Identifier: MIT
// The release notes the app shows (scripts/lib/release-notes.mjs): what the build reads from a
// changelog, and that every entry of ours has both languages.
import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  parseChangelog,
  readReleaseNotes,
  unreleasedCount,
  type ReleaseNote,
} from '../../scripts/lib/release-notes.mjs';
import { releaseChangelog } from '../../scripts/release/changelog.mjs';

const root = join(import.meta.dirname, '..', '..');

const CHANGELOG = `# Changelog

## Maintaining this file

- Not an entry.

## [Unreleased]

### Added

- New.
  - ja: 新しい。

## [1.1.0] - 2026-02-03

### Changed

- Faster, in \`A1\`. ([#12](https://example.com/12), [#13](https://example.com/13))
  - ja: 速い。\`A1\` で。
- On a phone:
  - ja: スマートフォンで:
  - one line;
    - ja: 1つ目。
  - over
    two lines.
    - ja: 2つ目。

### Fixed

- Written before the notes had two languages, see [the
page](https://example.com).

## Older versions

[1.0.x](docs/changelog/1.0.md).
`;

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true })));

/** A repository with this changelog and these archives. */
function repository(changelog: string, archives: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'release-notes-'));
  dirs.push(dir);
  mkdirSync(join(dir, 'docs', 'changelog'), { recursive: true });
  writeFileSync(join(dir, 'CHANGELOG.md'), changelog);
  for (const [series, text] of Object.entries(archives)) {
    writeFileSync(join(dir, 'docs', 'changelog', `${series}.md`), text);
  }
  return dir;
}

describe('parseChangelog', () => {
  it('reads the versions, their dates and their changes by kind, and no other section', () => {
    expect(
      parseChangelog(CHANGELOG).map(({ version, date, changes }) => [
        version,
        date,
        changes.map(({ kind }) => kind),
      ]),
    ).toEqual([
      [null, null, ['added']],
      ['1.1.0', '2026-02-03', ['changed', 'fixed']],
    ]);
  });

  it('reads each entry in both languages, with its points, as text without links', () => {
    const [, release] = parseChangelog(CHANGELOG);
    expect(release.changes[0].notes).toEqual([
      { en: 'Faster, in `A1`.', ja: '速い。`A1` で。' },
      {
        en: 'On a phone:',
        ja: 'スマートフォンで:',
        items: [
          { en: 'one line;', ja: '1つ目。' },
          { en: 'over two lines.', ja: '2つ目。' },
        ],
      },
    ]);
    expect(release.changes[1].notes).toEqual([
      { en: 'Written before the notes had two languages, see the page.' },
    ]);
  });

  it('refuses what the app could not show', () => {
    const release = (body: string) => () => parseChangelog(`## [1.0.0] - 2026-01-01\n\n${body}`);
    expect(release('### Improved\n\n- A.\n')).toThrow(/unknown heading/);
    expect(release('### Added\n\nA.\n')).toThrow(/not part of an entry/);
    expect(release('### Added\n\n- A.\n  - ja: あ。\n  - ja: い。\n')).toThrow(/two Japanese texts/);
  });
});

describe('the changes since the last release', () => {
  it('are counted until a release files them under its number', () => {
    const before = repository(CHANGELOG);
    expect(unreleasedCount(before)).toBe(1);
    const after = repository(releaseChangelog(CHANGELOG, '1.2.0', '2026-03-01')!);
    expect(unreleasedCount(after)).toBe(0);
    expect(readReleaseNotes(after)[0]).toEqual({
      version: '1.2.0',
      date: '2026-03-01',
      changes: [{ kind: 'added', notes: [{ en: 'New.', ja: '新しい。' }] }],
    });
  });

  it('come first, then every version from the newest series to the oldest', () => {
    const old = (version: string) => `## [${version}] - 2026-01-01\n\n### Added\n\n- A.\n`;
    const dir = repository(CHANGELOG, { '0.9': old('0.9.1'), '0.10': old('0.10.0') });
    expect(readReleaseNotes(dir).map(({ version }) => version)).toEqual([null, '1.1.0', '0.10.0', '0.9.1']);
  });
});

describe('our own release notes', () => {
  const versions = readReleaseNotes(root);
  const all = versions.flatMap(({ version, changes }) => {
    const flat = (notes: ReleaseNote[]): ReleaseNote[] =>
      notes.flatMap((note) => [note, ...flat(note.items ?? [])]);
    return changes.flatMap(({ notes }) => flat(notes)).map((note) => ({ version, ...note }));
  });

  it('have every entry in Japanese too: a "  - ja: …" line under it (CHANGELOG.md § Maintaining this file)', () => {
    const missing = all.filter(({ ja }) => !ja || !/[ぁ-んァ-ヶ一-龠]/.test(ja));
    expect(missing.map(({ version, en }) => `${version ?? 'Unreleased'}: ${en}`)).toEqual([]);
  });

  it('leave no Markdown but **bold** and `code` in the text', () => {
    const texts = all.flatMap(({ en, ja }) => [en, ja ?? '']);
    const plain = texts.map((text) => text.replace(/` ``` `|`[^`]+`/g, '').replace(/\*\*[^*]+\*\*/g, ''));
    expect(plain.filter((text) => /`|\*\*|\]\(/.test(text))).toEqual([]);
  });
});
