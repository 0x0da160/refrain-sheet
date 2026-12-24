// SPDX-License-Identifier: MIT
/**
 * Which merged pull requests the manual release accepts. The history is a real
 * repository in a temporary folder, so the git arguments are tested as well;
 * GitHub's answers are made up.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decide, mergedPullRequests } from '../../../scripts/release/eligibility.mjs';

let repo = '';
/** Commits by name: main is `old`, `release` (tagged v0.1.0), `change`; `aside` is on no branch. */
const commit: Record<string, string> = {};

function git(args: string[]): string | null {
  try {
    return execFileSync('git', args, {
      cwd: repo,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return null;
  }
}

beforeAll(() => {
  repo = mkdtempSync(join(tmpdir(), 'release-eligibility-'));
  git(['init', '-q']);
  git(['config', 'user.name', 'Test']);
  git(['config', 'user.email', 'test@example.com']);
  git(['config', 'commit.gpgsign', 'false']);
  git(['config', 'tag.gpgsign', 'false']);
  const add = (name: string) => {
    git(['commit', '-q', '--allow-empty', '-m', name]);
    commit[name] = git(['rev-parse', 'HEAD'])!;
  };
  add('old');
  add('release');
  git(['tag', '-a', 'v0.1.0', '-m', 'v0.1.0']);
  add('change');
  git(['update-ref', 'refs/remotes/origin/main', 'HEAD']);
  add('aside');
});

afterAll(() => rmSync(repo, { recursive: true, force: true }));

interface Pull {
  state?: string;
  base?: string;
  head?: string;
  title?: string;
  source?: string | null;
}

/** GitHub with one pull request, #7, and the given releases. */
function github(pull: Pull | null, releases: string[] = ['v0.1.0'], list: object[] = []) {
  return (args: string[]): string | null => {
    const [topic, verb] = args;
    if (topic === 'pr' && verb === 'list') return JSON.stringify(list);
    if (topic === 'release') return JSON.stringify(releases.map((tagName) => ({ tagName })));
    if (pull === null || args[2] !== '7') return null;
    const { state = 'MERGED', base = 'main', head = 'claude/x', title = 'Fix it', source = 'change' } = pull;
    return JSON.stringify({
      state,
      baseRefName: base,
      headRefName: head,
      title,
      mergeCommit: source && { oid: commit[source] },
    });
  };
}

const form = {
  prNumber: '7',
  useLatest: false,
  releaseType: 'patch',
  repository: 'owner/name',
  branch: 'main',
  currentVersion: '0.1.0',
};

describe('the pull request', () => {
  it('is released when it is merged into main and in no release', () => {
    expect(decide(form, { git, gh: github({}) })).toEqual({
      mode: 'release',
      pr_number: '7',
      merge_sha: commit.change,
      tag: 'v0.1.1',
    });
    expect(decide({ ...form, releaseType: 'minor' }, { git, gh: github({}) }).tag).toBe('v0.2.0');
    expect(decide({ ...form, releaseType: 'major' }, { git, gh: github({}) }).tag).toBe('v1.0.0');
  });

  it.each<[string, Pull | null, string]>([
    ['does not exist', null, 'does not exist'],
    ['is only closed', { state: 'CLOSED' }, 'is CLOSED, not MERGED'],
    ['is still open', { state: 'OPEN' }, 'is OPEN, not MERGED'],
    ['went into another branch', { base: 'next' }, 'targeted `next`'],
    ['has no merge commit', { source: null }, 'has no merge commit'],
    ['is not on main any more', { source: 'aside' }, 'not reachable from `main`'],
    ['comes from a release branch', { head: 'release/v0.1.1' }, '`release/*` branch'],
    ['is a release commit', { title: 'Release v0.1.1' }, 'is a release commit'],
  ])('is refused when it %s', (_, pull, reason) => {
    const decision = decide(form, { git, gh: github(pull) });
    expect(decision.mode).toBe('stop');
    expect(decision.reason_en).toContain(reason);
    expect(decision.reason_ja).toMatch(/[ぁ-ん]/);
    expect(decision.tag).toBeUndefined();
  });

  it('is not released twice', () => {
    const decision = decide(form, { git, gh: github({ source: 'old' }) });
    expect(decision).toMatchObject({ mode: 'already-released', tag: 'v0.1.0' });
  });
});

describe('a release that broke off', () => {
  it('is completed from its tag while it is the current version', () => {
    const decision = decide(form, { git, gh: github({ source: 'old' }, []) });
    expect(decision).toMatchObject({ mode: 'complete', tag: 'v0.1.0', merge_sha: commit.old });
  });

  it('is never published once a later version is out', () => {
    const later = { ...form, currentVersion: '0.2.0' };
    expect(decide(later, { git, gh: github({ source: 'old' }, []) }).mode).toBe('already-released');
  });

  it('is not guessed at when the releases cannot be listed', () => {
    const gh = (args: string[]) => (args[0] === 'release' ? null : github({ source: 'old' })(args));
    expect(() => decide(form, { git, gh })).toThrow('cannot be listed');
  });
});

it('does not take tags it cannot list for no tags', () => {
  const broken = (args: string[]) => (args[0] === 'tag' ? null : git(args));
  expect(() => decide(form, { git: broken, gh: github({}) })).toThrow('cannot be listed');
});

it('refuses a version whose tag is there without the change', () => {
  const behind = { ...form, releaseType: 'minor', currentVersion: '0.0.9' };
  expect(decide(behind, { git, gh: github({}) })).toMatchObject({ mode: 'stop', tag: 'v0.1.0' });
});

describe('the form', () => {
  const newest = [
    { number: 9, title: 'Opened last', mergedAt: '2026-01-01T00:00:00Z' },
    { number: 7, title: 'Merged last', mergedAt: '2026-01-02T00:00:00Z' },
  ];

  it('takes the pull request merged last, not the one opened last', () => {
    const gh = github({}, [], newest);
    expect(mergedPullRequests(form, gh).map(({ number }) => number)).toEqual([7, 9]);
    const decision = decide({ ...form, prNumber: '', useLatest: true }, { git, gh });
    expect(decision).toMatchObject({ mode: 'release', pr_number: '7' });
  });

  it('applies every check to it as well', () => {
    const gh = github({ title: 'Release v0.1.1' }, [], newest);
    expect(decide({ ...form, prNumber: '', useLatest: true }, { git, gh }).mode).toBe('stop');
  });

  it.each<[string, Partial<typeof form>]>([
    ['a number and the newest at once', { useLatest: true }],
    ['the newest when there is none', { prNumber: '', useLatest: true }],
    ['no number', { prNumber: '' }],
    ['text for a number', { prNumber: '7; echo' }],
    ['an option for a number', { prNumber: '--web' }],
    ['a number with a second line', { prNumber: '7\n8' }],
    ['an unknown release type', { releaseType: 'v9.9.9' }],
  ])('refuses %s', (_, change) => {
    const asked: string[][] = [];
    const gh = (args: string[]) => {
      asked.push(args);
      return github({})(args);
    };
    expect(decide({ ...form, ...change }, { git, gh }).mode).toBe('stop');
    expect(asked.filter(([topic, verb]) => topic === 'pr' && verb === 'view')).toEqual([]);
  });
});
