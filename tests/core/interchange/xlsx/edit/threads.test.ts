// SPDX-License-Identifier: MIT
/** Threads of comments edited as one text in the app and saved back into an `.xlsx` file. */
import { describe, expect, it } from 'vitest';
import { numbers, OpenXlsx, place, type SavedXlsx } from '../../../../support/xlsx-edits';
import { relsXml, rowsXml, TYPES, typesXml, xlsxFile } from '../../../../support/xlsx-files';

const THREADS = 'xl/threadedComments/threadedComment1.xml';
const NOTES = 'xl/comments1.xml';
const PEOPLE: ReadonlyArray<[id: string, name: string]> = [
  ['{A0}', 'Ann'],
  ['{B0}', 'Bob: the 2nd'],
  ['{B1}', 'Bob'],
];

interface Said {
  ref: string;
  person: string;
  id: string;
  text: string;
  parent?: string;
  more?: string;
}

const messageXml = ({ ref, person, id, text, parent, more = '' }: Said): string =>
  `<threadedComment ref="${ref}" dT="2026-01-02T03:04:05.60" personId="${person}" id="${id}"${parent ? ` parentId="${parent}"` : ''}>` +
  `<text>${text}</text>${more}</threadedComment>`;
const threadsXml = (...said: Said[]): string =>
  `<ThreadedComments xmlns="urn:t">${said.map(messageXml).join('')}</ThreadedComments>`;

const INTRO = '[スレッド]\n\n説明。\n\nコメント:\n    ';
const REPLY = '\n返信:\n    ';
const noteXml = (ref: string, id: string, author: number, text: string): string =>
  `<comment ref="${ref}" authorId="${author}" shapeId="0" xr:uid="${id}"><text><t xml:space="preserve">${text}</t></text></comment>`;
const notesXml = (authors: string[], ...notes: string[]): string =>
  `<comments xmlns="urn:s" xmlns:xr="urn:xr"><authors>${authors.map((name) => `<author>${name}</author>`).join('')}</authors>` +
  `<commentList>${notes.join('')}</commentList></comments>`;

async function open(threads: string, notes?: string): Promise<OpenXlsx> {
  const parts: Record<string, string> = {
    [TYPES]: typesXml(1),
    [THREADS]: threads,
    ...(notes === undefined ? {} : { [NOTES]: notes }),
    'xl/persons/person.xml': `<personList xmlns="urn:t">${PEOPLE.map(([id, name]) => `<person displayName="${name}" id="${id}"/>`).join('')}</personList>`,
    'xl/_rels/workbook.xml.rels': relsXml([
      ['rId1', 'worksheet', 'worksheets/sheet1.xml'],
      ['rId98', 'sharedStrings', 'sharedStrings.xml'],
      ['rId99', 'styles', 'styles.xml'],
      ['rId97', 'person', 'persons/person.xml'],
    ]),
  };
  const rels: Array<[string, string, string]> = [
    ['rId3', 'threadedComment', '../threadedComments/threadedComment1.xml'],
  ];
  if (notes !== undefined) rels.push(['rId1', 'comments', '../comments1.xml']);
  const xml = rowsXml([['<c><v>1</v></c>'], ['<c><v>2</v></c>'], ['<c><v>3</v></c>']]);
  return OpenXlsx.open(await xlsxFile({ sheets: [{ name: 'S', xml, rels }], parts }));
}

function comment({ state, tab, doc }: OpenXlsx, cell: string, after: string | null): void {
  const [row, col] = place(cell);
  const before = doc.getComment(row, col);
  state.pushEntry(tab, { label: 'x', ops: [{ type: 'comments', changes: [{ row, col, before, after }] }] });
}

/** Save without a loss, and expect the file opened again to have the comments the app has. */
async function saved(book: OpenXlsx): Promise<SavedXlsx> {
  expect(await book.losses()).toEqual([]);
  const file = await book.save();
  const { doc } = await file.back();
  expect(doc.activeSheet.collectComments()).toEqual(book.doc.activeSheet.collectComments());
  return file;
}

const ASK: Said = { ref: 'A1', person: '{A0}', id: '{01}', text: 'Is it 3?' };
const ANSWER: Said = { ref: 'A1', person: '{B1}', id: '{02}', text: 'Yes\nit is', parent: '{01}' };
const THANKS: Said = { ref: 'A1', person: '{A0}', id: '{03}', text: 'Good', parent: '{01}' };
const OTHER: Said = { ref: 'A2', person: '{B0}', id: '{04}', text: 'Stay' };
const threeSaid = `${INTRO}Is it 3?${REPLY}Yes\nit is${REPLY}Good`;
const OTHER_NOTE = noteXml('A2', '{04}', 1, `${INTRO}Stay`);
const three = (): Promise<OpenXlsx> =>
  open(
    threadsXml(ASK, OTHER, ANSWER, THANKS),
    notesXml(['tc={01}', 'tc={04}'], noteXml('A1', '{01}', 0, threeSaid), OTHER_NOTE),
  );

/** A message of the file that the app made: its id and time are not known. */
const made = (xml: string): string =>
  xml.replace(/dT="20(?!26-01-02)[^"]*"/g, 'dT="now"').replace(/\sid="\{[0-9A-F]{8}-[^"]*"/g, ' id="new"');

describe('threads of comments saved into an .xlsx file', () => {
  it('shows who said what', async () => {
    const { doc } = await three();
    expect(doc.getComment(0, 0)).toBe('Ann: Is it 3?\nBob: Yes\nit is\nAnn: Good');
    expect(doc.getComment(1, 0)).toBe('Bob: the 2nd: Stay');
  });

  it('changes one message, and leaves the others and the other thread as they were', async () => {
    const book = await three();
    comment(book, 'A1', 'Ann: Is it 3?\nBob: Yes\nit <was>\nAnn: Good');
    const file = await saved(book);
    expect(file.changed().sort()).toEqual([NOTES, THREADS].sort());
    const answer = messageXml({ ...ANSWER, text: 'Yes\nit &lt;was&gt;' }).replace(
      '<text>',
      '<text xml:space="preserve">',
    );
    expect(file.part(THREADS)).toBe(
      threadsXml(ASK, ANSWER, THANKS, OTHER).replace(messageXml(ANSWER), answer),
    );
    expect(file.part(NOTES)).toBe(
      notesXml(
        ['tc={01}', 'tc={04}'],
        noteXml('A1', '{01}', 0, threeSaid.replace('is' + REPLY, `&lt;was&gt;${REPLY}`)),
        OTHER_NOTE,
      ),
    );
  });

  it('takes a change and a deletion back after they were saved', async () => {
    const book = await three();
    comment(book, 'A1', 'Ann: Is it 3?\nBob: No\nAnn: Good');
    await saved(book);
    book.state.undo(book.tab);
    const file = await saved(book);
    expect(file.part(THREADS)).toContain('>Yes\nit is</text>');
    comment(book, 'A2', null);
    expect((await saved(book)).part(THREADS)).not.toContain('Stay');
    book.state.undo(book.tab);
    await saved(book);
    expect(book.doc.getComment(1, 0)).toBe('Bob: the 2nd: Stay');
  });

  it('adds a line that starts with a known name as a reply, and any other one to the message it is in', async () => {
    const book = await three();
    comment(book, 'A1', 'Ann: Is it 3?\nBob: Yes\nit is\nAnn: Good\nNote: bye\nBob: the 2nd: Me too');
    const file = await saved(book);
    const own = file.part(THREADS);
    expect(own).toContain('<text xml:space="preserve">Good\nNote: bye</text>');
    expect(made(own)).toContain(
      '<threadedComment ref="A1" dT="now" personId="{B0}" id="new" parentId="{01}"><text>Me too</text></threadedComment>',
    );
    expect(own).toMatch(/ id="\{[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}\}" parentId/);
    expect(file.part(NOTES)).toContain(`${REPLY}Good\nNote: bye${REPLY}Me too</t>`);

    comment(book, 'A2', 'Bob: the 2nd: Stay\nAnn: Why?');
    expect((await saved(book)).part(NOTES)).toContain(`${INTRO}Stay\nReply:\n    Why?</t>`);
  });

  it('takes messages out; the first one that is left starts the thread', async () => {
    const book = await three();
    comment(book, 'A1', 'Bob: Yes\nit is\nAnn: Good');
    const file = await saved(book);
    expect(file.part(THREADS)).toBe(
      threadsXml({ ...ANSWER, parent: undefined }, { ...THANKS, parent: '{02}' }, OTHER),
    );
    expect(file.part(NOTES)).toBe(
      notesXml(
        ['tc={02}', 'tc={04}'],
        noteXml('A1', '{02}', 0, `${INTRO}Yes\nit is${REPLY}Good`),
        OTHER_NOTE,
      ),
    );

    comment(book, 'A1', 'Ann: Other words');
    expect(made((await saved(book)).part(THREADS))).toBe(
      threadsXml({ ...THANKS, text: 'Other words', parent: undefined }, OTHER),
    );
  });

  it('deletes a thread with its note, and the last one with its part', async () => {
    const book = await three();
    comment(book, 'A1', null);
    const file = await saved(book);
    expect(file.part(THREADS)).toBe(threadsXml(OTHER));
    expect(file.part(NOTES)).toBe(notesXml(['tc={01}', 'tc={04}'], OTHER_NOTE));
    comment(book, 'A2', null);
    const none = await saved(book);
    expect(none.part('xl/worksheets/_rels/sheet1.xml.rels')).not.toContain('threadedComment');
  });

  it('makes a note of one that no longer says whom it is from, and says so', async () => {
    const book = await three();
    comment(book, 'A1', 'settled');
    expect(await book.losses()).toEqual(['threadedComment: 1 at S!A1']);
    const file = await book.save();
    expect(file.part(THREADS)).toBe(threadsXml(OTHER));
    expect(file.part(NOTES)).toContain('settled');
    expect(file.part(NOTES)).not.toContain('Is it 3?');
    expect((await file.back()).doc.getComment(0, 0)).toBe('settled');
  });

  it('keeps a thread of people the file does not name, and one without a note', async () => {
    const book = await open(threadsXml({ ...ASK, person: '{X}' }, { ...ANSWER, person: '{X}' }, OTHER));
    expect(book.doc.getComment(0, 0)).toBe('Is it 3?\nYes\nit is');
    comment(book, 'A1', 'Is it 4?\nYes\nit is');
    const file = await saved(book);
    expect(file.changed()).toEqual([THREADS]);
    expect(file.part(THREADS)).toBe(
      threadsXml({ ...ASK, person: '{X}', text: 'Is it 4?' }, { ...ANSWER, person: '{X}' }, OTHER),
    );
  });

  it('has no empty line after a message that ended in one, once another follows it', async () => {
    const book = await open(threadsXml({ ...ASK, text: 'Well\n' }));
    comment(book, 'A1', 'Ann: Well\nBob: Yes');
    expect((await saved(book)).part(THREADS)).toContain('<text>Well</text>');
  });

  it('writes a note of its own words when the one of the file says something else', async () => {
    const book = await open(
      threadsXml(ASK, THANKS),
      notesXml(['tc={01}'], noteXml('A1', '{01}', 0, 'not the same')),
    );
    comment(book, 'A1', 'Ann: Is it 4?\nAnn: Good');
    expect((await saved(book)).part(NOTES)).toContain(
      '>[Threaded comment]\n\nComment:\n    Is it 4?\nReply:\n    Good</t>',
    );
  });

  it('keeps the people mentioned in what stays the same, and drops links that check the text', async () => {
    const mention = (id: string, startIndex: number): string =>
      `<mention mentionpersonId="{B1}" mentionId="${id}" startIndex="${startIndex}" length="4"/>`;
    const more = (...list: string[]): string => `<mentions>${list.join('')}</mentions>`;
    const said = { ...ASK, text: '@Bob ask @Bob or @Ann' };
    const book = await open(
      threadsXml(
        {
          ...said,
          more: `${more(mention('{1}', 0), mention('{2}', 9), mention('{3}', 17))}<extLst><ext/></extLst>`,
        },
        THANKS,
      ),
    );
    comment(book, 'A1', 'Ann: @Bob ask Eve or @Ann\nAnn: Good');
    expect((await saved(book)).part(THREADS)).toBe(
      threadsXml(
        { ...said, text: '@Bob ask Eve or @Ann', more: more(mention('{1}', 0), mention('{3}', 16)) },
        THANKS,
      ),
    );
  });

  it('keeps what the app has no room to show', async () => {
    const long = 'x'.repeat(1990);
    const book = await open(threadsXml({ ...ASK, text: long }, ANSWER, THANKS));
    expect(book.doc.getComment(0, 0)).toHaveLength(2000);
    comment(book, 'A1', `Ann: y\nBob:`);
    expect(await book.losses()).toEqual([]);
    const { doc } = await (await book.save()).back();
    expect(doc.getComment(0, 0)).toBe('Ann: y\nBob: Yes\nit is\nAnn: Good');
  });

  it('keeps the messages that were not touched through random edits', async () => {
    const pick = numbers(7);
    const words = ['one', 'two', 'three\nfour', 'Bob', 'Ann', 'a: b'];
    for (let round = 0; round < 40; round++) {
      const said = Array.from({ length: 1 + pick(6) }, (_, i): Said => ({
        ref: 'A1',
        person: PEOPLE[pick(PEOPLE.length)][0],
        id: `{${i}}`,
        text: `${i} ${words[pick(words.length)]}`,
        parent: i === 0 ? undefined : '{0}',
      }));
      const nameOf = (person: string): string => PEOPLE.find(([id]) => id === person)![1];
      const book = await open(threadsXml(...said));
      const now = said.map(({ id, person, text }) => ({ id, line: `${nameOf(person)}: ${text}` }));
      expect(book.doc.getComment(0, 0)).toBe(now.map(({ line }) => line).join('\n'));
      const at = pick(now.length);
      const change = pick(3);
      if (change === 0 && now.length > 1) now.splice(at, 1);
      else if (change === 1)
        now.splice(at + 1, 0, { id: 'new', line: `Bob: 9 ${words[pick(words.length)]}` });
      else now[at].line += ' more';
      comment(book, 'A1', now.map(({ line }) => line).join('\n'));
      const xml = made((await saved(book)).part(THREADS));
      expect([...xml.matchAll(/\sid="\{?(\w+)\}?"/g)].map(([, id]) => id)).toEqual(
        now.map(({ id }) => id.replace(/[{}]/g, '')),
      );
      expect(xml.match(/parentId=/g)?.length ?? 0).toBe(now.length - 1);
    }
  });
});
