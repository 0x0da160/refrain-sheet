// SPDX-License-Identifier: MIT
/**
 * A thread of comments whose text was edited. The app shows its messages one
 * after another as `Name: text`, so the edited text is taken apart at the names
 * of the people the file knows, and every message goes back to the one it was:
 * those that stay the same are not touched, a changed one keeps its author and
 * its time, and one that is new is a reply. A text that no longer starts with
 * whom it is from cannot be a thread, and becomes a note.
 */
import { attrOf, innerText, mapElements, onTag } from '../move/xml';
import { prefixed, prefixOf, putTogether, type RawChild, takeApart, withAttr } from '../raw-xml';
import { textElement } from '../write/shared-strings';

/** What becomes of a thread. */
export interface EditedThread {
  /** The id of its first message, before and after. */
  before: string | null;
  after: string;
  /** What its note says, which programs that know no threads show in its place. */
  noteText: (now: string) => string;
}

export interface EditedThreads {
  xml: string;
  /** The threads that stay ones, and the cells whose thread is gone. */
  kept: Map<string, EditedThread>;
  gone: Set<string>;
  /** How many threads and messages are left in the part. */
  left: number;
}

interface Message {
  xml: string;
  /** Whom it is from, empty when the file does not say. */
  name: string;
  text: string;
  /** What the app shows of it, null when it shows nothing, and the rest of its text. */
  shown: string | null;
  rest: string;
}

/** A message as the edited text has it, and the one it was. */
interface Said {
  name: string;
  text: string;
  from: Message | null;
}

/**
 * Bring the threads of the cells in `texts` in line with their text there, null
 * for none. `shownOf` cuts a text to what the app shows of it.
 */
export function editThreads(
  xml: string,
  texts: ReadonlyMap<string, string | null>,
  people: ReadonlyMap<string, string>,
  shownOf: (text: string) => string | null,
): EditedThreads {
  const refOf = (own: string): string => attrOf(own, 'ref')?.toUpperCase() ?? '';
  const threads = new Map<string, string[]>();
  let left = 0;
  const collect = (own: string): string => {
    const ref = refOf(own);
    if (!texts.has(ref)) left += 1;
    else if (!threads.get(ref)?.push(own)) threads.set(ref, [own]);
    return own;
  };
  mapElements(xml, new Map([['threadedComment', collect]]));

  const kept = new Map<string, EditedThread>();
  const written = new Map<string, string>();
  for (const [ref, own] of threads) {
    const messages = messagesOf(own, people, shownOf);
    const text = texts.get(ref) ?? null;
    const said = text === null ? null : takenApart(text, messages, new Set(people.values()));
    if (!said) continue;
    const now = threadXml(ref, said, messages, people);
    written.set(ref, now.xml);
    kept.set(ref, now.thread);
    left += 1;
  }
  const replace = (own: string): string | null => {
    const ref = refOf(own);
    if (!threads.has(ref)) return own;
    const now = written.get(ref) ?? null;
    written.delete(ref);
    return now;
  };
  return {
    xml: mapElements(xml, new Map([['threadedComment', replace]])),
    kept,
    gone: new Set([...threads.keys()].filter((ref) => !kept.has(ref))),
    left,
  };
}

const line = (name: string, text: string): string => (name === '' ? text : `${name}: ${text}`);

function messagesOf(
  own: readonly string[],
  people: ReadonlyMap<string, string>,
  shownOf: (text: string) => string | null,
): Message[] {
  const messages = own.map((xml): Message => {
    const text = innerText(takeApart(xml).children.find(isText)?.xml);
    const name = people.get(attrOf(xml, 'personId') ?? '') ?? '';
    return { xml, name, text, shown: null, rest: '' };
  });
  const said = messages.filter(({ text }) => text !== '');
  const all = said.map(({ name, text }) => line(name, text)).join('\n');
  const shown = shownOf(all) ?? '';
  let at = all.trimStart().length - all.length;
  for (const message of said) {
    const whole = line(message.name, message.text);
    if (at < shown.length) {
      message.shown = shown.slice(Math.max(at, 0), at + whole.length);
      message.rest = whole.slice(shown.length - at).trimEnd();
    }
    at += whole.length + 1;
  }
  return messages;
}

/** The messages in `text`, or null when it does not say whom the first one is from. */
function takenApart(text: string, messages: readonly Message[], people: ReadonlySet<string>): Said[] | null {
  const shown = messages.filter((message) => message.shown !== null);
  const before = [...shown];
  const whole = (from: Message): Said => ({ name: from.name, text: from.text, from });
  const start: Said[] = [];
  const end: Said[] = [];
  let rest: string | null = text;
  while (rest !== null && before.length > 0) {
    const first = before[0].shown!;
    if (rest !== first && !rest.startsWith(`${first}\n`)) break;
    start.push(whole(before.shift()!));
    rest = rest === first ? null : rest.slice(first.length + 1);
  }
  while (rest !== null && before.length > 0) {
    const last = before[before.length - 1].shown!;
    if (rest !== last && !rest.endsWith(`\n${last}`)) break;
    end.unshift(whole(before.pop()!));
    rest = rest === last ? null : rest.slice(0, -last.length - 1);
  }
  const middle = rest === null ? [] : linesBy(rest, people);
  if (middle.length > 0 && middle[0].name === '' && before[0]?.name !== '') {
    // Lines without a name go on with what the one before them said.
    const own = start.pop();
    if (!own) return null;
    middle[0] = { ...own, text: `${own.text}\n${middle[0].text}` };
  }
  pair(middle, before);
  const all = [...start, ...middle, ...end];
  // Spaces at the ends of the thread are not shown, and would be between two messages.
  const [first, last] = [shown[0], shown[shown.length - 1]];
  all.forEach((own, i) => {
    if (own.from === first && i > 0 && own.name === '') own.text = own.text.trimStart();
    if (own.from === last && i < all.length - 1) own.text = own.text.trimEnd();
  });
  return all;
}

/** `text` at the lines that begin with the name of one of `people`. */
function linesBy(text: string, people: ReadonlySet<string>): Said[] {
  const names = [...people].sort((a, b) => b.length - a.length);
  const said: Said[] = [];
  for (const own of text.split('\n')) {
    const name = names.find((known) => own.startsWith(`${known}: `) && own.slice(known.length + 2).trim());
    if (name !== undefined) said.push({ name, text: own.slice(name.length + 2), from: null });
    else if (said.length === 0) said.push({ name: '', text: own, from: null });
    else said[said.length - 1].text += `\n${own}`;
  }
  return said;
}

/** Give each of `said` the message it was: the same words first, and between those the same person in order. */
function pair(said: Said[], before: readonly Message[]): void {
  let at = 0;
  const places = said.map((own) => {
    const place = own.from
      ? -1
      : before.findIndex((old, i) => i >= at && old.shown === line(own.name, own.text));
    if (place >= 0) at = place + 1;
    return place;
  });
  at = 0;
  said.forEach((own, i) => {
    if (own.from) return;
    if (places[i] < 0) {
      const next = places.slice(i).find((place) => place >= 0) ?? before.length;
      const place = before.findIndex((old, j) => j >= at && j < next && old.name === own.name);
      if (place < 0) return;
      own.text += before[place].rest;
      places[i] = place;
    } else {
      own.text = before[places[i]].text;
    }
    own.from = before[places[i]];
    at = places[i] + 1;
  });
}

function threadXml(
  ref: string,
  said: readonly Said[],
  messages: readonly Message[],
  people: ReadonlyMap<string, string>,
): { xml: string; thread: EditedThread } {
  // What the app does not show of the thread was not taken out by the user, and stays where it was.
  const all: Said[] = [];
  const hidden = messages.filter(({ shown }) => shown === null);
  const placeOf = (own: Said): number => (own.from ? messages.indexOf(own.from) : -1);
  for (const own of said) {
    while (hidden.length > 0 && messages.indexOf(hidden[0]) < placeOf(own)) all.push(asItIs(hidden.shift()!));
    all.push(own);
  }
  all.push(...hidden.map(asItIs));

  const isFirst = (own: Said): boolean => own.from !== null && attrOf(own.from.xml, 'parentId') === null;
  const root = all.find(isFirst) ?? all[0];
  const id = (root.from && attrOf(root.from.xml, 'id')) ?? newId();
  const prefix = prefixOf(messages[0].xml);
  const personOf = new Map([...people].reverse().map(([person, name]) => [name, person]));
  for (const { xml, name } of messages) personOf.set(name, attrOf(xml, 'personId') ?? '');
  const written = all.map((own) => {
    const parent = own === root ? undefined : id;
    if (own.from) {
      return withPlace(
        own.text === own.from.text ? own.from.xml : withMessage(own.from, own.text),
        id,
        parent,
      );
    }
    const said = { ref, dT: timeNow(), personId: personOf.get(own.name), id: own === root ? id : newId() };
    const tag = Object.entries({ ...said, parentId: parent }).reduce(
      (made, [name, value]) => withAttr(made, name, value),
      `<${prefix}threadedComment>`,
    );
    return putTogether({ tag, children: [messageText(own.text, prefix)] });
  });
  const old = messages.find(({ xml }) => attrOf(xml, 'parentId') === null) ?? messages[0];
  const texts = [root, ...all.filter((own) => own !== root)].map(({ text }) => text);
  return {
    xml: written.join(''),
    thread: {
      before: attrOf(old.xml, 'id'),
      after: id,
      noteText: (now) => noteText(now, [old, ...messages.filter((own) => own !== old)], texts),
    },
  };
}

const asItIs = (from: Message): Said => ({ name: from.name, text: from.text, from });

const isText = ({ name }: RawChild): boolean => name === 'text';

const messageText = (text: string, prefix: string): RawChild => ({
  name: 'text',
  xml: prefixed(textElement(text).replace(/^<t/, '<text').replace(/t>$/, 'text>'), prefix),
});

/** The message `xml` as the first one of its thread, or as a reply to `parent`. */
const withPlace = (xml: string, id: string, parent: string | undefined): string =>
  onTag(xml, (tag) => {
    const own = attrOf(tag, 'id') === null ? withAttr(tag, 'id', parent === undefined ? id : newId()) : tag;
    return attrOf(own, 'parentId') === (parent ?? null) ? own : withAttr(own, 'parentId', parent);
  });

/**
 * A message with another text. People mentioned in what stayed the same are
 * still mentioned. The links in it are kept with a check of the whole text,
 * which is another one now, so they go.
 */
function withMessage({ xml, text: old }: Message, text: string): string {
  const { tag, children } = takeApart(xml);
  let start = 0;
  while (start < Math.min(old.length, text.length) && old[start] === text[start]) start += 1;
  let end = old.length;
  const longer = text.length - old.length;
  while (end > start && end + longer > start && old[end - 1] === text[end + longer - 1]) end -= 1;
  const mention = (own: string): string | null => {
    const [from, length] = ['startIndex', 'length'].map((name) => Number(attrOf(own, name) ?? 0));
    if (from + length <= start) return own;
    return from >= end ? onTag(own, (open) => withAttr(open, 'startIndex', from + longer)) : null;
  };
  const kept = children.flatMap((child): RawChild[] => {
    if (isText(child)) return [messageText(text, prefixOf(tag))];
    if (child.name !== 'mentions') return child.name === 'extLst' ? [] : [child];
    const now = mapElements(child.xml, new Map([['mention', mention]]));
    return takeApart(now).children.length > 0 ? [{ name: child.name, xml: now }] : [];
  });
  return putTogether({ tag, children: kept });
}

const timeNow = (): string => new Date().toISOString().slice(0, 22);

function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `{${hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-').toUpperCase()}}`;
}

/**
 * The text of a thread's note: an introduction and the messages, each after a
 * line that says whether it is the comment or a reply. Those are in the
 * language of the program that wrote the file, so they are kept.
 */
function noteText(now: string, before: readonly Message[], after: readonly string[]): string {
  let intro = '[Threaded comment]\n\nComment:\n    ';
  let reply = '\nReply:\n    ';
  const own = labelsIn(
    now,
    before.map(({ text }) => text.trim()),
  );
  if (own) {
    intro = own.intro;
    reply = own.reply ?? reply;
  }
  return intro + after.join(reply);
}

/** What stands before the first of `texts` in `note`, and between the last two of them; null when one is not there. */
function labelsIn(note: string, texts: readonly string[]): { intro: string; reply?: string } | null {
  let next = note.trimEnd().length;
  let reply: string | undefined;
  for (let i = texts.length - 1; i >= 0; i--) {
    const { length } = texts[i];
    let at = next - length;
    const isHere = (): boolean => {
      const between = note.slice(at + length, next);
      return (
        note.startsWith(texts[i], at) &&
        /\s/.test(note[at - 1] ?? '\n') &&
        (i === texts.length - 1 ? between === '' : /^[ \t]*\n/.test(between))
      );
    };
    while (at >= 0 && !isHere()) at -= 1;
    if (at < 0) return null;
    if (i === texts.length - 2) reply = note.slice(at + length, next);
    next = at;
  }
  return { intro: note.slice(0, next), reply };
}
