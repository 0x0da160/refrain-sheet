// SPDX-License-Identifier: MIT
/** What the run page of the manual release says, for each way a run can end. */
import { describe, expect, it } from 'vitest';
import { outcome, summary } from '../../../scripts/release/summary.mjs';

describe('outcome', () => {
  it.each([
    ['a dry run that passed', { MODE: 'release', CHECKS: 'success' }, 'dry run passed'],
    ['a dry run whose checks failed', { MODE: 'release', CHECKS: 'failure' }, 'stopped'],
    ['a dry run of an interrupted release', { MODE: 'complete', CHECKS: 'skipped' }, 'dry run passed'],
    ['a refusal', { MODE: 'stop', REASON_EN: 'No.', REASON_JA: '不可。' }, 'stopped'],
    ['a change that shipped', { MODE: 'already-released', VERSION_TAG: 'v1.0.0' }, 'already released'],
    ['a failure before the decision', { MODE: '', CHECKS: 'skipped' }, 'stopped'],
    ['a release', { MODE: 'release', RELEASE_RESULT: 'success' }, 'released'],
    ['a completed release', { MODE: 'complete', RELEASE_RESULT: 'success' }, 'released'],
    ['a release that failed', { MODE: 'release', RELEASE_RESULT: 'failure' }, 'stopped'],
    ['a release that never started', { MODE: 'release', RELEASE_RESULT: 'skipped' }, 'stopped'],
  ])('of %s', (_, fields, result) => {
    expect(outcome(fields).result[0]).toBe(result);
  });

  it('gives the reason of a refusal in both languages', () => {
    const { action } = outcome({ MODE: 'stop', REASON_EN: 'No.', REASON_JA: '不可。' });
    expect(action).toEqual(['No. Nothing was changed.', '不可。 変更は一切行っていません。']);
  });
});

describe('summary', () => {
  it('has the English block first, then the same in Japanese', () => {
    const text = summary({
      MODE: 'release',
      RELEASE_RESULT: 'success',
      PR_NUMBER: '7',
      RELEASE_TYPE: 'patch',
      MERGE_SHA: 'abc123',
      VERSION_TAG: 'v0.1.1',
      RELEASE_URL: 'https://example.com/release',
      PAGES_URL: 'https://example.com/',
    });
    const [english, japanese] = text.split('## 日本語');
    expect(english).toMatch(/^## English\n/);
    for (const block of [english, japanese]) {
      for (const value of ['#7', '`patch`', '`abc123`', '`v0.1.1`', '/release', 'https://example.com/\n']) {
        expect(block).toContain(value);
      }
      expect(block.match(/^- /gm)).toHaveLength(8);
    }
  });

  it('says what is not known yet', () => {
    const text = summary({});
    expect(text).toContain('- PR: unknown');
    expect(text).toContain('- PR: 不明');
    expect(text).not.toMatch(/undefined|``/);
  });
});
