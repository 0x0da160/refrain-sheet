// SPDX-License-Identifier: MIT
/** What is said when a file could not be opened (src/app/open-failure.ts): the reason in plain words, never those of the browser. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../src/app/i18n';
import { inGiB, openFailedText } from '../../src/app/open-failure';

const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
beforeEach(() => said.mockClear());
afterEach(() => {
  vi.unstubAllGlobals();
});

const noMemory = new RangeError('Array buffer allocation failed');

describe('a file that could not be opened', () => {
  it.each([
    ['no-memory', noMemory],
    ['no-memory', new WebAssembly.RuntimeError('unreachable')],
    ['moved-or-deleted', new DOMException('A requested file could not be found.', 'NotFoundError')],
    ['not-readable', new DOMException('The requested file could not be read.', 'NotReadableError')],
    ['not-readable', new DOMException('Not allowed.', 'NotAllowedError')],
    ['unknown', new DOMException('Something else.', 'DataError')],
    ['unknown', new TypeError('x is undefined')],
    ['unknown', 'a text'],
  ])('is told with the reason "%s" for %s', (reason, err) => {
    const text = openFailedText('a.csv', err);
    expect(text).toBe(t(`notify.openFailed.${reason}`, { name: 'a.csv' }));
    expect(text).not.toContain(err instanceof Error ? err.message : 'a text');
    // For whoever looks into it.
    expect(said).toHaveBeenCalledExactlyOnceWith(err);
  });

  it('is told with its reason where the browser has no WebAssembly, too', () => {
    vi.stubGlobal('WebAssembly', undefined);
    expect(openFailedText('a.csv', noMemory)).toBe(t('notify.openFailed.no-memory', { name: 'a.csv' }));
    expect(openFailedText('a.csv', new TypeError('x is undefined'))).toBe(
      t('notify.openFailed.unknown', { name: 'a.csv' }),
    );
  });

  it('is told with the memory it takes, only when that was the reason and can still be found out', () => {
    const memory = vi.fn(() => 3.21 * 1024 ** 3);
    expect(openFailedText('a.csv', noMemory, memory)).toBe(
      t('notify.openFailed.no-memory-for', { name: 'a.csv', memory: '3.3' }),
    );
    openFailedText('a.csv', new TypeError('x is undefined'), memory);
    expect(memory).toHaveBeenCalledOnce();
    memory.mockImplementation(() => {
      throw noMemory;
    });
    expect(openFailedText('a.csv', noMemory, memory)).toBe(
      t('notify.openFailed.no-memory', { name: 'a.csv' }),
    );
  });

  it('is given a size with one decimal, never less than it is', () => {
    expect([0, 1024 ** 3, 1024 ** 3 + 1, 2.55 * 1024 ** 3].map(inGiB)).toEqual(['0.0', '1.0', '1.1', '2.6']);
  });
});
