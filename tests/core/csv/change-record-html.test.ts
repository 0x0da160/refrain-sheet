// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { CATALOGS, setLocale, t } from '../../../src/app/i18n';
import { readChangeRecord, type ChangeRecord } from '../../../src/core/csv/change-record';
import {
  buildChangeRecordHtml,
  CHANGE_RECORD_TEXT_KEYS,
  changeRecordPolicy,
  jsonForScript,
  type ChangeRecordPageText,
  type ChangeRecordSources,
} from '../../../src/core/csv/change-record-html';
import { escapeHtml } from '../../../src/core/html-escape';
import { CHANGE_RECORD_SCRIPT, CHANGE_RECORD_STYLE } from '../../../src/core/csv/change-record-page';

/** Values a hostile file could hold, each with the text its table cell must show. */
const HOSTILE: Array<[string, string]> = [
  ['</script><script>alert(1)</script>', '</script><script>alert(1)</script>'],
  ['<img src=x onerror=alert(1)>', '<img src=x onerror=alert(1)>'],
  [`"quoted" & 'single' &amp;`, `"quoted" & 'single' &amp;`],
  ['a\u0000b', 'a\u2400b'],
  ['\ud800 lone', 'U+D800 lone'],
  ['x\udc00', 'xU+DC00'],
  ['\u202eevil', 'U+202Eevil'],
  ['line1\r\nline2\tend\u007f', 'line1\u240d\nline2\u2409end\u2421'],
  ['<!-- comment ]]>', '<!-- comment ]]>'],
  ['\u{1f600} kept', '\u{1f600} kept'],
];

const FILE = {
  name: 'evil\u202etxt.csv<b>',
  bytes: 1234,
  encoding: 'utf-8' as const,
  bom: true,
  lineEndings: 'crlf' as const,
  rows: 12,
};

const COUNTS = {
  cells: HOSTILE.length,
  restyledCells: 0,
  addedRows: 0,
  deletedRows: 1,
  movedRows: 0,
  movedColumns: 0,
  notes: 0,
};

function hostileRecord(values = true): ChangeRecord {
  return {
    of: 'save',
    made: '2026-12-16T17:40:00+09:00',
    app: '0.10.19',
    before: { ...FILE, sha256: '0'.repeat(64) },
    after: { ...FILE, sha256: 'f'.repeat(64), lineEndings: 'mixed', rows: 11 },
    matching: null,
    leftOut: [],
    values,
    counts: COUNTS,
    cells: HOSTILE.map(([value], i) => ({
      ...{ row: i + 1, col: 2, beforeRow: i + 1, beforeCol: 2, heading: '<th>' },
      ...(values ? { before: value, after: '' } : {}),
    })),
    addedRows: [],
    deletedRows: [values ? { row: 3, values: HOSTILE.map(([value]) => value) } : { row: 3 }],
    columns: { added: [], deleted: [], renamed: [] },
    moved: [],
    writing: [],
    steps: [{ tool: 'trim' }, { tool: 'removeDuplicateRows' }],
    check: { sheet: '"Members" <x>', rules: 2, cells: 15 },
    note: "<script>alert('note')</script>\nsecond line \ud800",
  };
}

/** Two files compared whose rows were matched by a hostile column. */
function comparisonRecord(changes: Partial<ChangeRecord> = {}): ChangeRecord {
  const place = { row: 4, col: 1, beforeRow: 2, beforeCol: 1, heading: 'name', key: ['<i>7'] };
  return {
    ...hostileRecord(),
    of: 'comparison',
    after: { ...FILE, name: 'late<r>.xlsx', sheet: '<s>', sha256: 'f'.repeat(64) },
    matching: { by: 'columns', columns: [{ col: 0, heading: '<id>' }], repeated: 0 },
    counts: { ...COUNTS, cells: 3, restyledCells: 1, addedRows: 2, deletedRows: 0 },
    cells: [
      { ...place, before: 'Ito', after: 'Sato' },
      { ...place, before: 'Ito ', after: 'Ito', style: 'spaces' },
    ],
    addedRows: [
      { row: 5, values: ['<b>9', ''] },
      { row: 6, values: [] },
    ],
    deletedRows: [],
    steps: [],
    check: null,
    ...changes,
  };
}

const STEP_LINES = ['Trim spaces in <C>', 'Remove duplicate rows'];
const SUMMARY = ['Values: 10 cells of <C>'];
const SAVED: ChangeRecordSources = { before: 'opened', after: 'checked' };

const textWith = (words: Partial<ChangeRecordPageText> = {}): ChangeRecordPageText => ({
  ...{ lang: 'en', t, lead: '', summary: SUMMARY, stepLines: STEP_LINES, sources: SAVED },
  ...words,
});

async function build(
  record: ChangeRecord,
  words: Partial<ChangeRecordPageText> = {},
): Promise<{ html: string; page: Document }> {
  const html = await buildChangeRecordHtml(record, textWith(words));
  return { html, page: new DOMParser().parseFromString(html, 'text/html') };
}

/** The rows of the table under the heading `id`, cell by cell. */
const tableOn = (page: Document, id: string): Array<Array<string | null>> =>
  [...page.querySelectorAll(`table[aria-labelledby="${id}"] tr`)].map((row) =>
    [...row.children].map((cell) => cell.textContent),
  );

const base64Sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('base64');

afterEach(() => setLocale('en'));

describe('escapeHtml and jsonForScript', () => {
  it('escapes the characters with a meaning in markup', () => {
    expect(escapeHtml(`<a href="x" title='y'>&amp;</a>`)).toBe(
      '&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;amp;&lt;/a&gt;',
    );
  });

  it('writes JSON that nothing can end early, and that parses back the same', () => {
    const value = { text: '</script><!-- & \u2028\u2029 >', lone: '\ud800' };
    const json = jsonForScript(value);
    expect(json).not.toMatch(/[<>&\u2028\u2029]/);
    expect(JSON.parse(json)).toEqual(value);
  });
});

describe('buildChangeRecordHtml', () => {
  it('holds only its own script and style, allowed by their hashes', async () => {
    const { page } = await build(hostileRecord());
    const scripts = [...page.querySelectorAll('script')];
    expect(scripts.map((script) => script.getAttribute('type'))).toEqual([
      'application/json',
      'application/json',
      null,
    ]);
    expect(scripts[2].textContent).toBe(CHANGE_RECORD_SCRIPT);
    const styles = [...page.querySelectorAll('style')];
    expect(styles).toHaveLength(1);
    expect(styles[0].textContent).toBe(CHANGE_RECORD_STYLE);

    const meta = page.head.children;
    expect(meta[0].getAttribute('charset')).toBe('utf-8');
    expect(meta[1].getAttribute('http-equiv')).toBe('Content-Security-Policy');
    const policy = meta[1].getAttribute('content');
    expect(policy).toBe(await changeRecordPolicy());
    expect(policy).toBe(
      `default-src 'none'; script-src 'sha256-${base64Sha256(scripts[2].textContent ?? '')}'; ` +
        `style-src 'sha256-${base64Sha256(styles[0].textContent ?? '')}'; form-action 'none'; base-uri 'none'`,
    );
  });

  it('turns hostile values into text: no markup, handlers or style attributes come from them', async () => {
    const { html, page } = await build(hostileRecord());
    expect(
      page.querySelectorAll('img, iframe, object, embed, form, link, base, a, svg, math, template'),
    ).toHaveLength(0);
    for (const element of page.querySelectorAll('*')) {
      for (const attribute of element.getAttributeNames()) {
        expect(attribute.startsWith('on') || attribute === 'style', `${element.tagName} ${attribute}`).toBe(
          false,
        );
      }
    }
    expect(html.match(/<\/script/gi)).toHaveLength(3);
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<!--');
    // A lone surrogate: the emoji's pair stays.
    expect(html).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/);
    expect(html).toContain('\u{1f600} kept');
  });

  it('shows each value as the same text, its special characters as marks', async () => {
    const { page } = await build(hostileRecord());
    const rows = [...page.querySelectorAll('table[aria-labelledby="changed"] tbody tr')];
    expect(rows).toHaveLength(HOSTILE.length);
    rows.forEach((row, i) => {
      const [cell, heading, before, after] = [...row.children].map((child) => child.textContent);
      expect(cell).toBe(`C${i + 2}`);
      expect(heading).toBe('<th>');
      expect(before).toBe(HOSTILE[i][1]);
      expect(after).toBe('(empty)');
    });
    const deleted = page.querySelector('table[aria-labelledby="deleted"] tbody tr');
    expect(deleted?.querySelector('th')?.textContent).toBe('4');
    expect([...(deleted?.querySelectorAll('.v') ?? [])].map((span) => span.textContent)).toEqual(
      HOSTILE.map(([, shown]) => shown),
    );
  });

  it('keeps every value exactly in the JSON block', async () => {
    const record = hostileRecord();
    const { page } = await build(record);
    const back = readChangeRecord(page.getElementById('change-record')?.textContent ?? '');
    expect(back).toEqual({ record });
  });

  it('names the file, the note, the files, the steps and the check as text', async () => {
    const { page } = await build(hostileRecord());
    expect(page.title).toBe('Change record: evilU+202Etxt.csv<b>');
    expect(page.querySelector('h1')?.textContent).toBe(page.title);
    expect(page.querySelector('p')?.textContent).toBe(
      'Made 2026-12-16 17:40:00 (UTC+09:00) with Refrain Sheet 0.10.19.',
    );
    expect(page.querySelector('.note')?.textContent).toBe("<script>alert('note')</script>\nsecond line �");
    expect(tableOn(page, 'files')).toEqual([
      ['', 'Before', 'After'],
      ['File name', 'evilU+202Etxt.csv<b>', 'evilU+202Etxt.csv<b>'],
      [
        'Worked out from',
        'The file as it was opened or last saved',
        'The saved file, found to hold what was written',
      ],
      ['SHA-256', '0'.repeat(64), 'f'.repeat(64)],
      ['Size', '1,234 bytes', '1,234 bytes'],
      ['Encoding', 'UTF-8', 'UTF-8'],
      ['BOM', 'Yes', 'Yes'],
      ['Line endings', 'CRLF', 'Mixed'],
      ['Rows', '12', '11'],
    ]);
    expect([...page.querySelectorAll('ul:not(#results) li')].map((li) => li.textContent)).toEqual(SUMMARY);
    expect([...page.querySelectorAll('ol li')].map((li) => li.textContent)).toEqual(STEP_LINES);
    const text = page.body.textContent ?? '';
    expect(text).toContain('Check sheet: "Members" <x>');
    expect(text).toContain('Rules not met: 2. Cells that fail a rule: 15.');
    expect(text).toContain('anyone can edit this page and its hashes');
  });

  it('says when a hash is not known to be that of a file, on the page only', async () => {
    const downloads = await build(hostileRecord(), {
      sources: { before: 'downloaded', after: 'downloaded' },
    });
    const given = 'What was given to the browser to download (whether it was saved is not known)';
    expect(tableOn(downloads.page, 'files')[2]).toEqual(['Worked out from', given, given]);

    const unread = await build(hostileRecord(), { sources: { before: 'opened', after: 'unchecked' } });
    expect(tableOn(unread.page, 'files')[2][2]).toBe(
      'What was written to the file (the file could not be checked afterwards)',
    );
    // The JSON has no key for it.
    const json = (page: Document) => page.getElementById('change-record')?.textContent;
    expect(json(unread.page)).toBe(json(downloads.page));
  });

  it('gives the script its messages, with the names and hashes left for it to fill in', async () => {
    const { page } = await build(hostileRecord());
    const messages = JSON.parse(page.getElementById('change-record-text')?.textContent ?? '{}') as Record<
      string,
      string
    >;
    expect(Object.keys(messages)).toEqual([
      'checking',
      'before',
      'after',
      'both',
      'neither',
      'failed',
      'noCrypto',
    ]);
    expect(messages.before).toBe('✓ {name} is the file before the changes. SHA-256: {hash}');
    expect(page.getElementById('checker')?.hidden).toBe(true);
    expect(page.querySelector('noscript')).not.toBeNull();
  });

  it('writes no value when the values are left out', async () => {
    const { html, page } = await build(hostileRecord(false));
    for (const word of ['alert(1)', 'onerror', 'lone']) {
      expect(html).not.toContain(word);
    }
    expect([...page.querySelectorAll('.v')].map((v) => v.textContent)).toEqual(HOSTILE.map(() => '<th>'));
    expect(page.body.textContent).toContain('The values were left out of this record');
    const header = [...page.querySelectorAll('table[aria-labelledby="changed"] thead th')].map(
      (th) => th.textContent,
    );
    expect(header).toEqual(['Cell', 'Heading']);
    const json = JSON.parse(page.getElementById('change-record')?.textContent ?? '{}') as Record<
      string,
      unknown
    >;
    expect(json.cells).toEqual(
      HOSTILE.map((_, i) => ({ row: i + 1, col: 2, beforeRow: i + 1, beforeCol: 2, heading: '<th>' })),
    );
    expect(json.deletedRows).toEqual([{ row: 3 }]);
  });

  it('names two compared files, and each cell by its place in both and by its row', async () => {
    const { page } = await build(comparisonRecord(), { lead: 'Rows were matched by <id>.' });
    expect(page.title).toBe('Change record: evilU+202Etxt.csv<b> → late<r>.xlsx');
    expect(page.body.textContent).toContain('Rows were matched by <id>.');
    expect(tableOn(page, 'files')[2]).toEqual(['Worksheet', 'Not known', '<s>']);
    expect(tableOn(page, 'changed')).toEqual([
      ['Cell before', 'Cell after', '<id>', 'Heading', 'Before', 'After'],
      ['B3', 'B5', '<i>7', 'name', 'Ito', 'Sato'],
    ]);
    expect(tableOn(page, 'restyled')).toEqual([
      ['Cell before', 'Cell after', '<id>', 'Heading', 'Before', 'After', 'What differs'],
      ['B3', 'B5', '<i>7', 'name', 'Ito ', 'Ito', 'outer spaces'],
    ]);
    expect(tableOn(page, 'added')).toEqual([
      ['Row in the file after', 'Values'],
      ['6', '<b>9(empty)'],
      ['7', ''],
    ]);
  });

  it('says how many there are where it lists only the first of them', async () => {
    const { page } = await build(comparisonRecord());
    expect(page.body.textContent).toContain('Cells with other values (3)The first 1 of 3 are listed.');
    expect(page.body.textContent).toContain('Cells that are only written in another way (1)Cell before');
  });

  it('shows no value and no name of a row when the values are left out', async () => {
    const { html, page } = await build(comparisonRecord({ values: false }));
    expect(html).not.toMatch(/Ito|Sato|&lt;i&gt;7|&lt;b&gt;9/);
    expect(tableOn(page, 'changed')).toEqual([
      ['Cell before', 'Cell after', 'Heading'],
      ['B3', 'B5', 'name'],
    ]);
    expect(tableOn(page, 'added')).toEqual([['Row in the file after'], ['6'], ['7']]);
  });

  it('claims nothing of a file whose hash is not known, and checks nothing when neither is', async () => {
    const unknown = { sha256: null, bytes: null, encoding: null, bom: null, lineEndings: null };
    const before = { ...FILE, ...unknown };
    const one = (await build(comparisonRecord({ before }))).page;
    expect(tableOn(one, 'files')[4]).toEqual(['SHA-256', 'Not known', 'f'.repeat(64)]);
    const messages = JSON.parse(one.getElementById('change-record-text')?.textContent ?? '{}') as Record<
      string,
      string
    >;
    expect(messages.neither).toBe('✗ {name} is not the file after the changes. SHA-256: {hash}');

    const after = { ...FILE, ...unknown };
    const none = (await build(comparisonRecord({ before, after }))).page;
    expect(tableOn(none, 'files').map(([label]) => label)).toEqual([
      '',
      'File name',
      'Worked out from',
      'Rows',
    ]);
    expect(none.getElementById('checker')).toBeNull();
    expect(none.querySelectorAll('script:not([type])')).toHaveLength(0);
    expect(none.body.textContent).not.toContain('SHA-256');
  });

  it('leaves out the sections with nothing in them', async () => {
    const record = {
      ...hostileRecord(),
      ...{ cells: [], deletedRows: [], steps: [], check: null, note: '' },
      counts: { ...COUNTS, cells: 0, deletedRows: 0 },
    };
    const { page } = await build(record);
    expect(page.querySelector('.note')).toBeNull();
    expect(page.querySelector('ol')).toBeNull();
    expect(page.querySelectorAll('table')).toHaveLength(1);
    expect(page.body.textContent).not.toContain('Check sheet');
    expect(page.body.textContent).not.toContain('Cells with other values');
  });

  it('says the check passed when no rule is broken', async () => {
    const record = { ...hostileRecord(), check: { sheet: 'Members', rules: 0, cells: 0 } };
    const { page } = await build(record);
    expect(page.body.textContent).toContain(
      'The file after the changes meets every rule of the check sheet.',
    );
  });

  it('is written in Japanese with the Japanese catalog', async () => {
    setLocale('ja');
    const { page } = await build(hostileRecord(), { lang: 'ja' });
    expect(page.documentElement.lang).toBe('ja');
    expect(page.title).toBe('変更票: evilU+202Etxt.csv<b>');
    expect(page.body.textContent).toContain(
      '作成日時: 2026-12-16 17:40:00 (UTC+09:00)（Refrain Sheet 0.10.19）',
    );
  });

  it('finds every catalog key it reads in both languages', () => {
    for (const key of CHANGE_RECORD_TEXT_KEYS) {
      expect(CATALOGS.en[key], key).toBeTruthy();
      expect(CATALOGS.ja[key], key).toBeTruthy();
    }
  });

  it('keeps its own script and style unable to end their elements, and needs WebCrypto', async () => {
    for (const text of [CHANGE_RECORD_SCRIPT, CHANGE_RECORD_STYLE]) {
      expect(text).not.toMatch(/<\/|<!--/);
    }
    await expect(buildChangeRecordHtml(hostileRecord(), textWith(), null)).rejects.toThrow('needs-webcrypto');
  });
});
