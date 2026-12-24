// SPDX-License-Identifier: MIT
// Guards the release script's staged-files safety check. `git diff --cached
// --name-only` lists staged paths alphabetically, so package-lock.json
// (hyphen sorts before dot) is reported before package.json — the check
// must accept either order and still reject any unexpected file. The release
// commit may also carry CHANGELOG.md, the previous series' archive under
// docs/changelog/ (a new minor or major release), and README.md (code statistics).
import { describe, expect, it } from 'vitest';
import { isStagedFilesAllowed } from '../../../scripts/release/index.mjs';
import { nextVersion } from '../../../scripts/release/version.mjs';

describe('isStagedFilesAllowed', () => {
  it('accepts package.json and package-lock.json regardless of listed order', () => {
    expect(isStagedFilesAllowed('package.json\npackage-lock.json')).toBe(true);
    expect(isStagedFilesAllowed('package-lock.json\npackage.json')).toBe(true);
  });

  it('accepts package.json alone when the lockfile did not change', () => {
    expect(isStagedFilesAllowed('package.json')).toBe(true);
  });

  it('accepts the changelog and README code statistics alongside the version files', () => {
    expect(isStagedFilesAllowed('CHANGELOG.md\nREADME.md\npackage-lock.json\npackage.json')).toBe(true);
    expect(isStagedFilesAllowed('CHANGELOG.md\npackage.json')).toBe(true);
  });

  it("accepts the previous series' changelog archive in a new minor release", () => {
    expect(isStagedFilesAllowed('CHANGELOG.md\ndocs/changelog/0.9.md\npackage-lock.json\npackage.json')).toBe(
      true,
    );
    expect(
      isStagedFilesAllowed('CHANGELOG.md\ndocs/changelog/0.9.md\ndocs/changelog/1.10.md\npackage.json'),
    ).toBe(true);
  });

  it('rejects anything else under docs/, and an archive without package.json', () => {
    expect(isStagedFilesAllowed('docs/changelog/0.9.md\npackage.json\ndocs/changelog/notes.md')).toBe(false);
    expect(isStagedFilesAllowed('docs/eol-plan.md\npackage.json')).toBe(false);
    expect(isStagedFilesAllowed('docs/changelog/sub/0.9.md\npackage.json')).toBe(false);
    expect(isStagedFilesAllowed('CHANGELOG.md\ndocs/changelog/0.9.md')).toBe(false);
  });

  it('rejects the changelog or README without package.json', () => {
    expect(isStagedFilesAllowed('CHANGELOG.md\nREADME.md')).toBe(false);
  });

  it('rejects package-lock.json alone (package.json must always be staged)', () => {
    expect(isStagedFilesAllowed('package-lock.json')).toBe(false);
  });

  it('rejects an empty staged set', () => {
    expect(isStagedFilesAllowed('')).toBe(false);
  });

  it('rejects any unexpected staged file, even alongside the expected ones', () => {
    expect(isStagedFilesAllowed('package.json\npackage-lock.json\nsrc/app.ts')).toBe(false);
    expect(isStagedFilesAllowed('src/app.ts')).toBe(false);
  });
});

describe('nextVersion', () => {
  it('raises one part and resets the ones after it', () => {
    expect(nextVersion('1.2.3', 'patch')).toBe('1.2.4');
    expect(nextVersion('1.2.3', 'minor')).toBe('1.3.0');
    expect(nextVersion('1.2.3', 'major')).toBe('2.0.0');
    expect(nextVersion('0.9.9', 'patch')).toBe('0.9.10');
  });

  it('stops at anything else', () => {
    expect(() => nextVersion('1.2', 'patch')).toThrow('not valid SemVer');
    expect(() => nextVersion('1.2.3-rc.1', 'patch')).toThrow('not valid SemVer');
    expect(() => nextVersion('1.2.3', 'latest')).toThrow('unknown release argument');
  });
});
