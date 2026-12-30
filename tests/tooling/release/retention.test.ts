// SPDX-License-Identifier: MIT
/** Which old GitHub Releases a release deletes. */
import { describe, expect, it } from 'vitest';
import { expired, KEEP, report } from '../../../scripts/release/retention.mjs';

const release = (tagName: string, more: object = {}) => ({
  tagName,
  isDraft: false,
  isPrerelease: false,
  isLatest: false,
  ...more,
});
/** v0.9.<count - 1> down to v0.9.0 */
const patches = (count: number) =>
  Array.from({ length: count }, (_, index) => release(`v0.9.${count - 1 - index}`));

describe('expired', () => {
  it('deletes nothing up to the limit', () => {
    expect(expired(patches(KEEP), `v0.9.${KEEP - 1}`)).toEqual([]);
    expect(expired([], 'v0.1.0')).toEqual([]);
  });

  it('deletes what is older than the newest versions, whatever minor it belongs to', () => {
    const releases = [release('v0.10.0'), release('v0.8.3'), ...patches(KEEP)];
    expect(expired(releases, 'v0.10.0')).toEqual(['v0.9.0', 'v0.8.3']);
  });

  it('orders by version number, not by text or by the order of the list', () => {
    const releases = [...patches(KEEP + 2)].reverse();
    expect(expired(releases, 'v0.9.11')).toEqual(['v0.9.1', 'v0.9.0']);
  });

  it('counts a version that has no Release yet, as in a dry run', () => {
    expect(expired(patches(KEEP), 'v0.10.0')).toEqual(['v0.9.0']);
  });

  it('never deletes the version being released or the one GitHub marks as latest', () => {
    const releases = [...patches(KEEP + 2), release('v0.8.0', { isLatest: true }), release('v0.7.0')];
    expect(expired(releases, 'v0.7.0')).toEqual(['v0.9.1', 'v0.9.0']);
  });

  it('leaves drafts, pre-releases and other tags alone', () => {
    const others = [
      release('v0.1.0', { isDraft: true }),
      release('v0.1.1', { isPrerelease: true }),
      release('demo-data'),
      release('v0.1.2-rc.1'),
    ];
    expect(expired([...patches(KEEP), ...others], 'v0.9.9')).toEqual([]);
  });

  it('refuses to decide without a version', () => {
    expect(() => expired(patches(KEEP + 1), '')).toThrow('not a vX.Y.Z tag');
  });
});

describe('report', () => {
  it('names the versions in both languages', () => {
    expect(report(['v0.9.1', 'v0.9.0']).match(/`v0\.9\.1`, `v0\.9\.0`/g)).toHaveLength(2);
    expect(report([])).toContain('none');
    expect(report([])).toContain('なし');
  });
});
