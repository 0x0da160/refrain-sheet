// SPDX-License-Identifier: MIT
/** How much memory a CSV file is expected to take (src/core/csv/memory-use.ts). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as engine from '../../../src/core/csv/engine';
import { memoryToOpen } from '../../../src/core/csv/memory-use';
import { utf8 } from '../../support/helpers';

afterEach(() => vi.restoreAllMocks());

const MIB = 1024 ** 2;

/** A table of `rows` rows of 8 values, each `chars` characters long. */
const table = (rows: number, chars: number): Uint8Array =>
  utf8(`${Array.from({ length: 8 }, () => 'x'.repeat(chars)).join(',')}\n`.repeat(rows));

describe('the memory a CSV file is expected to take', () => {
  it('is what the app takes for a small file', () => {
    expect(memoryToOpen(utf8('a,b\n')) / MIB).toBeCloseTo(300, 0);
    expect(memoryToOpen(new Uint8Array()) / MIB).toBeCloseTo(300, 0);
  });

  it('is more for the same size when the values are shorter', () => {
    const perByte = (chars: number): number => {
      const bytes = table(Math.ceil(MIB / (8 * (chars + 1))), chars);
      return (memoryToOpen(bytes) - memoryToOpen(new Uint8Array())) / bytes.length;
    };
    // The file twice, and 28 bytes a value and 24 a row; 1.2 times all of that.
    expect(perByte(10)).toBeCloseTo(1.2 * (2 + (28 + 24 / 8) / 11), 1);
    expect(perByte(1)).toBeCloseTo(1.2 * (2 + (28 + 24 / 8) / 2), 1);
  });

  it('looks at the first part of a large file only', () => {
    const read = vi.spyOn(engine.getCsvEngine(), 'parseIndex');
    const bytes = table(120_000, 8);
    expect(bytes.length).toBeGreaterThan(8 * MIB);
    const whole = memoryToOpen(bytes);
    expect(read.mock.calls.map(([part]) => part.length)).toEqual([2 * MIB]);
    expect(whole / (300 * MIB + 1.2 * bytes.length * (2 + (28 + 24 / 8) / 9))).toBeCloseTo(1, 2);
  });
});
