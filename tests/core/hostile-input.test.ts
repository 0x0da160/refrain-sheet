// SPDX-License-Identifier: MIT
// Damaged and hostile files against the readers of the two container formats.
// tests/core/fuzz.test.ts does the same for CSV. A reader answers with a typed
// error or a result, never an exception, whatever bytes it is given; and markup
// inside a file comes out as the same text that went in. The dynamic check
// (npm run security:dynamic) opens the same files in a browser.
import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import { hostileFiles } from '../../scripts/security/hostile-files.mjs';
import { initCsvEngine } from '../../src/core/csv/csv-engine';
import { importXlsx } from '../../src/core/interchange/xlsx-import';
import { parseMarkdown } from '../../src/core/markdown';
import { decodeRsfWorkbook } from '../../src/core/workbook/rsf-codec';
import type { RsfDocument } from '../../src/core/workbook/rsf-document';

const files = hostileFiles('http://canary.invalid');
const bytesOf = (name: string): Uint8Array => new Uint8Array(files.find((file) => file.name === name)!.bytes);
const readXlsx = (bytes: Uint8Array): ReturnType<typeof importXlsx> => importXlsx(bytes, 'hostile.rsf');
const READERS = [
  { name: 'xlsx', file: 'markup.xlsx', read: readXlsx },
  { name: 'rsf', file: 'markup.rsf', read: decodeRsfWorkbook },
] as const;

async function openXlsx(name: string): Promise<RsfDocument> {
  const result = await readXlsx(bytesOf(name));
  if (!result.ok) throw new Error(`${name} was refused: ${result.error}`);
  return result.doc;
}

describe('hostile files', () => {
  beforeAll(async () => {
    await initCsvEngine();
  });

  it('keep their markup as text', async () => {
    const markup = `<img src=x onerror="window.__breached='img'">`;
    const [sheet] = (await openXlsx('markup.xlsx')).sheets;
    expect(sheet.getValue(0, 0)).toBe(markup);
    expect(sheet.name).toBe('<img src=x onerror=window.__breached=1>');
    expect(sheet.collectComments()).toEqual([[0, 0, markup]]);
    expect(sheet.objects.map(({ kind, name }) => [kind, name])).toEqual([
      ['rect', markup],
      ['image', markup],
      ['chart', markup],
    ]);
    expect(decodeRsfWorkbook(bytesOf('markup.rsf')).ok).toBe(true);
  });

  it('declare no entity: a DOCTYPE is not read, so nothing expands or loads', async () => {
    const [sheet] = (await openXlsx('markup.xlsx')).sheets;
    expect(sheet.getValue(19, 0)).toBe('&x;&f;');
  });

  for (const { name, file, read } of READERS) {
    it(`are refused with a typed error when cut short or lying about their size (${name})`, async () => {
      for (const damaged of [`cut-short.${name}`, `claims-4gb.${name}`]) {
        expect(await read(bytesOf(damaged))).toMatchObject({ ok: false, error: expect.any(String) });
      }
    });

    it(`never make the reader throw, whatever bytes are changed (${name})`, async () => {
      const original = bytesOf(file);
      await fc.assert(
        fc.asyncProperty(
          fc.array(fc.tuple(fc.nat(original.length - 1), fc.nat(255)), { minLength: 1, maxLength: 8 }),
          fc.nat(original.length),
          async (changes, length) => {
            const bytes = original.slice(0, length % 3 === 0 ? length : original.length);
            for (const [at, value] of changes) if (at < bytes.length) bytes[at] = value;
            expect(typeof (await read(bytes)).ok).toBe('boolean');
          },
        ),
        { numRuns: 300 },
      );
    });
  }

  it('make no link with a scheme that runs or reads anything (Markdown)', () => {
    const hrefs: string[] = [];
    const collect = (value: unknown): void => {
      if (typeof value !== 'object' || value === null) return;
      if ('href' in value) hrefs.push(String(value.href));
      Object.values(value).forEach(collect);
    };
    collect(parseMarkdown(new TextDecoder().decode(bytesOf('markup.md'))));
    expect(hrefs).toEqual(['http://canary.invalid/md-image']);
  });
});
