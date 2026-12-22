// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
// Guards the how-to guides (site/guides/). Each guide has a page in both
// languages with the parts the build fills in, names the app's menus and
// dialogs with the app's own strings, and says only what its sample file
// really does: the encoding the app detects, the line endings, the problems
// it lists and what a save keeps are checked here with the app's own CSV
// reader and serializer (brand guidelines D-59: the page's facts are the
// app's). `fs` is declared ambiently in tests/node-shims.d.ts.
import { readFileSync } from 'fs';
import { describe, expect, it } from 'vitest';
import { GUIDES, SAMPLES, sampleBytes, sampleText, type Sample } from '../../site/guides/catalog.js';
import { digitsOnlyLength, zeroPad } from '../../src/core/clean-up';
import { KEEP_SAVE_OPTIONS } from '../../src/core/csv/serializer';
import { doc, saved } from '../helpers';

const LANGS = ['ja', 'en'] as const;
type Lang = (typeof LANGS)[number];
const read = (f: string): string => readFileSync(f, 'utf8');
const page = (slug: string, lang: Lang): Document =>
  new DOMParser().parseFromString(read(`site/guides/${slug}.${lang}.html`), 'text/html');
const appLocales: Record<Lang, Record<string, string>> = {
  ja: JSON.parse(read('src/locales/ja.json')),
  en: JSON.parse(read('src/locales/en.json')),
};
// The keys of the page's own copy (site/i18n.js), read from its source as
// tests/site/landing-page.test.ts does.
const i18nSource = read('site/i18n.js');
const enStart = i18nSource.indexOf('\n  en: {');
const keysIn = (block: string): string[] => [...block.matchAll(/^ {4}'([^']+)':/gm)].map((m) => m[1]);
const dictKeys: Record<Lang, string[]> = {
  ja: keysIn(i18nSource.slice(0, enStart)),
  en: keysIn(i18nSource.slice(enStart)),
};
const sample = (slug: string, lang: Lang): Sample => SAMPLES[slug][lang];
/** A file as the page spells it out: its lines, with a named line ending written as the bytes it stands for. */
const fileOnPage = (d: Document): string => {
  const pre = d.querySelector('.howto-file')!.cloneNode(true) as Element;
  for (const eol of pre.querySelectorAll('.howto-eol'))
    eol.replaceWith(eol.textContent === 'CRLF' ? '\r' : '');
  return pre.textContent!;
};

describe('the guide pages', () => {
  it.each(GUIDES)('%s: has a page in each language with the parts the build fills in', (slug) => {
    for (const lang of LANGS) {
      const d = page(slug, lang);
      expect(d.documentElement.lang).toBe(lang);
      expect(d.title).toMatch(/Refrain Sheet$/);
      expect(d.querySelector('meta[name="description"]')!.getAttribute('content')!.length).toBeGreaterThan(
        80,
      );
      expect(d.querySelectorAll('h1')).toHaveLength(1);
      for (const part of ['data-guide-trail', 'data-guide-try', 'data-guide-more'])
        expect(d.querySelector(`[${part}]`), `${lang}: ${part}`).not.toBeNull();
    }
  });

  it.each(GUIDES)(
    "%s: names the app's menus and dialogs with its own words, the same ones in each language",
    (slug) => {
      const labelled = (lang: Lang): Element[] => [...page(slug, lang).querySelectorAll('[data-app-i18n]')];
      const keys = (lang: Lang): string[] => labelled(lang).map((el) => el.getAttribute('data-app-i18n')!);
      expect(keys('ja').length).toBeGreaterThan(3);
      expect([...keys('en')].sort()).toEqual([...keys('ja')].sort());
      for (const lang of LANGS) {
        for (const el of labelled(lang)) {
          const key = el.getAttribute('data-app-i18n')!;
          expect(appLocales[lang], `${lang}: ${key}`).toHaveProperty([key]);
          const args = JSON.parse(el.getAttribute('data-app-i18n-args') ?? '{}') as Record<string, string>;
          for (const [, name] of appLocales[lang][key].matchAll(/\{(\w+)\}/g)) {
            expect(args, `${key} needs {${name}}`).toHaveProperty([name]);
            const arg = args[name];
            if (arg.startsWith('app:')) expect(appLocales[lang]).toHaveProperty([arg.slice(4)]);
            else if (!arg.startsWith('=')) expect(dictKeys[lang]).toContain(arg);
          }
        }
      }
    },
  );
});

// The items the find-import-errors page suggests for rows 4 and 8.
const FIXES: Record<Lang, [string, string]> = {
  ja: ['クリアファイル 10枚組', 'ホチキス（中）'],
  en: ['Clear folder, pack of 10', 'Stapler (mini)'],
};

describe("the guides' sample files", () => {
  it.each(GUIDES)('%s: the app opens each language’s sample as written and saves it unchanged', (slug) => {
    for (const lang of LANGS) {
      const s = sample(slug, lang);
      const bytes = sampleBytes(s);
      // Nothing was lost in the encoding, and no byte order mark was added.
      expect(new TextDecoder(s.encoding, { ignoreBOM: true }).decode(bytes)).toBe(sampleText(s));
      const document = doc(bytes);
      expect(document.encoding).toBe(s.encoding);
      expect(document.delimiter).toBe(',');
      expect(document.lineEndings).toEqual({ crlf: s.records.length, lf: 0, cr: 0 });
      expect(Array.from(saved(document))).toEqual(Array.from(bytes));
    }
  });

  it('fix-garbled-csv: the garbled line is the sample’s second line read as UTF-8', () => {
    for (const lang of LANGS) {
      const s = sample('fix-garbled-csv', lang);
      const line = sampleBytes({ ...s, records: [s.records[1]] });
      const [asWritten, asUtf8] = fileOnPage(page('fix-garbled-csv', lang)).split('\n');
      expect(asWritten).toBe(s.records[1]);
      expect(asUtf8 + '\r\n').toBe(new TextDecoder('utf-8').decode(line));
    }
  });

  it('open-csv-without-conversion: every value the table names is in the sample, as written', () => {
    for (const lang of LANGS) {
      const document = doc(sampleBytes(sample('open-csv-without-conversion', lang)));
      const values = new Set<string>();
      for (let r = 0; r < document.rowCount; r++)
        for (let c = 0; c < document.fieldCount(r); c++) values.add(document.getValue(r, c));
      const named = [
        ...page('open-csv-without-conversion', lang).querySelectorAll('tbody td:nth-child(2) code'),
      ];
      expect(named).toHaveLength(6);
      for (const code of named) expect(values, `${lang}: ${code.textContent}`).toContain(code.textContent);
    }
  });

  it('restore-leading-zeros: each column pads to the digits and cells the page names, and a save changes only those', () => {
    // Per column the page walks through: the digits the dialog starts at
    // (the longest number below the heading row) and the cells it changes.
    const COLUMNS: Record<Lang, { col: number; digits: number; changed: number }[]> = {
      ja: [
        { col: 0, digits: 6, changed: 4 },
        { col: 3, digits: 7, changed: 2 },
      ],
      en: [
        { col: 0, digits: 6, changed: 4 },
        { col: 3, digits: 5, changed: 3 },
      ],
    };
    for (const lang of LANGS) {
      const s = sample('restore-leading-zeros', lang);
      const d = page('restore-leading-zeros', lang);
      const prose = d.body.textContent!.replace(/\s+/g, ' ');
      expect(fileOnPage(d)).toBe(sampleText(s).replaceAll('\r\n', '\n').trimEnd());

      const bytes = sampleBytes(s);
      const document = doc(bytes);
      const rows = Array.from({ length: document.rowCount - 1 }, (_, i) => i + 1);
      const expected = s.records.map((record) => record.split(','));
      for (const [i, { col, digits, changed }] of COLUMNS[lang].entries()) {
        expect(Math.max(...rows.map((r) => digitsOnlyLength(document.getValue(r, col))))).toBe(digits);
        const padded = rows.filter(
          (r) => zeroPad(document.getValue(r, col), digits) !== document.getValue(r, col),
        );
        expect(padded, `${lang}: column ${col}`).toHaveLength(changed);
        for (const r of padded) {
          const after = zeroPad(document.getValue(r, col), digits);
          // The zip column's cells are all named; the first column's first one is.
          if (i > 0 || r === padded[0]) expect(prose, `${lang}: ${after}`).toContain(after);
          document.setValue(r, col, after);
          expected[r][col] = after;
        }
      }
      // The apply button the page names carries the first column's count.
      const apply = d.querySelector('[data-app-i18n="cleanUp.apply"]')!.getAttribute('data-app-i18n-args');
      expect(JSON.parse(apply!)).toEqual({ n: `=${COLUMNS[lang][0].changed}` });
      // Saving rewrites only the padded cells.
      expect(new TextDecoder().decode(saved(document, KEEP_SAVE_OPTIONS))).toBe(
        expected.map((fields) => fields.join(',') + '\r\n').join(''),
      );
    }
  });

  it('find-import-errors: the app lists rows 4, 5 and 8, and the fixes the page gives clear them', () => {
    for (const lang of LANGS) {
      const s = sample('find-import-errors', lang);
      const d = page('find-import-errors', lang);
      expect(fileOnPage(d)).toBe(sampleText(s).replaceAll('\r\n', '\n').trimEnd());
      expect([...d.querySelectorAll('.howto-file mark')].map((m) => m.textContent)).toEqual(
        s.records.slice(3, 8),
      );

      const document = doc(sampleBytes(s));
      const problems = document.diagnostics.map((p) => [p.row, p.type]).sort();
      expect(problems).toEqual([
        [4, 'text-after-quote'],
        [5, 'inconsistent-field-count'],
        [8, 'bare-quote'],
      ]);
      // The table's rows and problem names, and the count the status bar shows.
      const rows = [...d.querySelectorAll('tbody tr')].map((tr) => [
        Number(tr.querySelector('td')!.textContent),
        tr.querySelector('[data-app-i18n^="diag."]')?.getAttribute('data-app-i18n')?.slice(5) ?? null,
      ]);
      expect(rows.filter(([, type]) => type).sort()).toEqual(problems);
      expect(rows.map(([row]) => row)).toEqual([4, 5, 6, 7, 8]);
      const count = d.querySelector('[data-app-i18n="status.problems"]')!.getAttribute('data-app-i18n-args');
      expect(JSON.parse(count!)).toEqual({ n: `=${problems.length}` });
      // Row 6 holds a full-width digit, row 7 a blank quantity.
      expect(document.getValue(5, 2)).toMatch(/^[０-９]$/);
      expect(document.getValue(6, 2)).toBe('');

      // Typing the same text again is not a change.
      document.setValue(7, 1, document.getValue(7, 1));
      expect(document.isEdited(7, 1)).toBe(false);
      // The new values the page suggests for the items in rows 4 and 8 clear
      // their problems; row 5 needs its extra comma deleted as text.
      const [row4, row8] = FIXES[lang];
      const prose = d.body.textContent!.replace(/\s+/g, ' ');
      expect(prose).toContain(row4);
      expect(prose).toContain(row8);
      document.setValue(3, 1, row4);
      document.setValue(7, 1, row8);
      const fixed = doc(saved(document, KEEP_SAVE_OPTIONS));
      expect(fixed.diagnostics.map((p) => p.row)).toEqual([5]);
      const text = new TextDecoder().decode(fixed.bytes).replace(/,1,200\r\n/, ',1200\r\n');
      expect(doc(text).diagnostics).toEqual([]);
    }
  });

  it('keep-line-endings: rows end in CRLF, cells hold LF, and a save changes neither', () => {
    for (const lang of LANGS) {
      const s = sample('keep-line-endings', lang);
      expect(fileOnPage(page('keep-line-endings', lang)) + '\n').toBe(sampleText(s));
      const bytes = sampleBytes(s);
      const text = new TextDecoder().decode(bytes);
      const lfInCells = (t: string): number => t.replaceAll('\r\n', '').split('\n').length - 1;
      expect(lfInCells(text)).toBe(2);

      // A line break typed into a cell is written as LF, in quotes; the rest stays.
      const edited = doc(bytes);
      edited.setValue(2, 3, 'a\nb');
      const after = new TextDecoder().decode(saved(edited));
      expect(after).toBe(text.replace(s.records[2].split(',').slice(3).join(','), '"a\nb"'));

      // Save with Options > Line endings: LF rewrites the ends of rows only.
      const lf = new TextDecoder().decode(saved(doc(bytes), { ...KEEP_SAVE_OPTIONS, lineEnding: 'lf' }));
      expect(lf).toBe(text.replaceAll('\r\n', '\n'));
      expect(lfInCells(text)).toBe(lf.split('\n').length - 1 - s.records.length);
    }
  });

  it('edit-csv-in-onedrive: the edit the page suggests changes that cell and nothing else', () => {
    for (const lang of LANGS) {
      const s = sample('edit-csv-in-onedrive', lang);
      const [sku, before, after] = [
        ...page('edit-csv-in-onedrive', lang).querySelectorAll('.howto-steps code'),
      ]
        .map((code) => code.textContent!)
        .sort((a, b) => b.length - a.length || Number(b) - Number(a));
      const edited = doc(sampleBytes(s));
      expect([edited.getValue(1, 0), edited.getValue(1, 3)], lang).toEqual([sku, before]);
      edited.setValue(1, 3, after);

      const records = s.records.map((r, i) => (i === 1 ? r.replace(`,${before},`, `,${after},`) : r));
      expect(records).not.toEqual(s.records);
      expect(Array.from(saved(edited))).toEqual(Array.from(sampleBytes({ ...s, records })));
    }
  });
});
