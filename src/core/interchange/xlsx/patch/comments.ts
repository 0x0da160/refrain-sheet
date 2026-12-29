// SPDX-License-Identifier: MIT
/**
 * Changes to the comments of a worksheet in its `.xlsx` file: a text replaced
 * in its note, and a note taken out or added with the box it shows in. The
 * others keep their authors, fonts and boxes. A thread of comments that was
 * edited stays one (`threads.ts`), and its note says the same as it.
 */
import { cellLabel } from '../../../formula';
import { normalizeCommentText } from '../../../workbook/cell/comment';
import {
  commentElement,
  commentShape,
  commentShapes,
  commentsXml,
  NOTE_SHAPE_TYPE,
  SHAPE_NAMESPACES,
  type SheetComment,
} from '../write/comments';
import { hasShapes, withoutNotes } from '../move/drawing';
import { attrOf, innerText, mapElements, onTag, withText } from '../move/xml';
import type { PackagePatch } from './package';
import { pieceOf, prefixed, prefixOf, putTogether, relatedElement, takeApart, withAttr } from '../raw-xml';
import { textElement } from '../write/shared-strings';
import type { SheetTail } from '../sheet/tail';
import { authorNames } from '../read/comments';
import { readRichString } from '../read/strings';
import { type EditedThread, type EditedThreads, editThreads } from './threads';
import { XmlScanner } from '../xml';

const COMMENTS_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml';
const SHAPES_TYPE = 'application/vnd.openxmlformats-officedocument.vmlDrawing';

/** A cell with another comment, or with none any more. */
export interface CommentChange extends Omit<SheetComment, 'text'> {
  text: string | null;
}

export interface CommentsContext {
  patch: PackagePatch;
  /** The worksheet part, its root's start tag, and its place in the workbook (from 1). */
  path: string;
  root: string;
  sheet: number;
  /** The font of a new note. */
  font: string;
}

/** Make `changes` to the comments of a worksheet; `noThread` is told of the threads that become notes. */
export function patchComments(
  tail: SheetTail,
  changes: readonly CommentChange[],
  { patch, path, root, sheet, font }: CommentsContext,
  noThread: (row: number, col: number) => void,
): void {
  const pack = patch.view();
  const byRef = new Map(changes.map((change) => [cellLabel(change.row, change.col), change]));
  const unrelate = (part: string): void =>
    patch.unrelate(path, new Set(pack.rels(path).flatMap(({ id, target }) => (target === part ? [id] : []))));

  const threads = pack.partOfType(path, 'threadedcomment');
  let edited: EditedThreads = { xml: '', kept: new Map(), gone: new Set(), left: 0 };
  if (threads) {
    const texts = new Map([...byRef].map(([ref, { text }]) => [ref, text]));
    patch.edit(threads, (xml) => {
      edited = editThreads(xml, texts, authorNames(pack), normalizeCommentText);
      return edited.xml;
    });
    edited.gone.forEach((ref) => {
      const { text, row, col } = byRef.get(ref)!;
      if (text !== null) noThread(row, col);
    });
    if (edited.left === 0) unrelate(threads);
  }

  const notes = pack.partOfType(path, 'comments');
  let added = addedOf(byRef, edited);
  if (notes) {
    patch.edit(notes, (xml) => {
      const now = changedNotes(xml, byRef, edited, font);
      added = now.added;
      return now.xml;
    });
    if (!/<(?:[\w.-]+:)?comment\s/.test(patch.view().text(notes) ?? '')) unrelate(notes);
  } else if (added.length > 0) {
    const xml = commentsXml(added, font, patch.namespaces.spreadsheet);
    patch.add(patch.freePath('xl/comments', '.xml'), xml, COMMENTS_TYPE, path, 'comments');
  }

  const [drawing] = tail.all('legacyDrawing');
  const shapes = drawing === undefined ? null : pack.partOf(path, attrOf(drawing, 'id'));
  if (shapes && pack.has(shapes)) {
    const isGone = (row: number, col: number): boolean => byRef.get(cellLabel(row, col))?.text === null;
    patch.edit(shapes, (xml) => withBoxes(withoutNotes(xml, isGone), added));
    if (!hasShapes(patch.view().text(shapes) ?? '')) {
      unrelate(shapes);
      tail.set('legacyDrawing', []);
    }
  } else if (added.length > 0) {
    const part = patch.freePath('xl/drawings/vmldrawing', '.vml');
    const id = patch.add(part, commentShapes(added, sheet), SHAPES_TYPE, path, 'vmlDrawing');
    tail.set('legacyDrawing', [relatedElement(root, 'legacyDrawing', id, patch.namespaces.relationships)]);
  }
}

/**
 * The part `xml` with its notes changed, and the comments among `changes` it
 * had no note for. The note of a thread names it, and repeats what it says.
 */
function changedNotes(
  xml: string,
  changes: ReadonlyMap<string, CommentChange>,
  threads: EditedThreads,
  font: string,
): { xml: string; added: SheetComment[] } {
  const missing = new Map(changes);
  let made = false;
  const authors = /<(?:[\w.-]+:)?authors[\s>/]/.test(xml) ? authorsIn(xml) : [];
  const blank = authors.includes('') ? authors.indexOf('') : authors.length;
  const noteOf = (comment: SheetComment, prefix: string): string => {
    made = true;
    return prefixed(commentElement(comment, font, blank), prefix);
  };
  const list = (own: string): string => {
    const { tag, children } = takeApart(own);
    const now = children.flatMap((child) => {
      const ref = attrOf(child.xml, 'ref')?.toUpperCase() ?? '';
      const change = child.name === 'comment' ? changes.get(ref) : undefined;
      if (!change) {
        return [child];
      }
      missing.delete(ref);
      const { text, ...cell } = change;
      if (text === null) {
        return [];
      }
      const thread = threads.kept.get(ref);
      if (thread) {
        return [{ ...child, xml: noteOfThread(child.xml, thread) }];
      }
      const wasThread = threads.gone.has(ref);
      return [
        {
          ...child,
          xml: wasThread ? noteOf({ ...cell, text }, prefixOf(tag)) : withNoteText(child.xml, text),
        },
      ];
    });
    const added = addedOf(missing, threads).map((comment) => ({
      name: 'comment',
      xml: noteOf(comment, prefixOf(tag)),
    }));
    return putTogether({ tag, children: [...now, ...added] });
  };
  const listed = mapElements(xml, new Map([['commentList', list]]));
  const named = [...threads.kept.values()].filter(({ before, after }) => before !== null && before !== after);
  const ids = new Map(named.map(({ before, after }) => [`tc=${before}`, `tc=${after}`]));
  const author = (own: string): string => {
    const { tag, children } = takeApart(own);
    const now = children.map((child) => {
      const id = ids.get(innerText(child.xml));
      return id === undefined ? child : { ...child, xml: withText(child.xml, id) };
    });
    const none = { name: 'author', xml: prefixed('<author></author>', prefixOf(tag)) };
    return putTogether({ tag, children: made && blank === authors.length ? [...now, none] : now });
  };
  const isSame = ids.size === 0 && !(made && blank === authors.length);
  return {
    xml: isSame ? listed : mapElements(listed, new Map([['authors', author]])),
    added: addedOf(missing, threads),
  };
}

/** The comments among `changes` that are to have a note; a thread that never had one does without. */
const addedOf = (changes: ReadonlyMap<string, CommentChange>, { kept }: EditedThreads): SheetComment[] =>
  [...changes].flatMap(([ref, { text, ...cell }]) =>
    text === null || kept.has(ref) ? [] : [{ ...cell, text }],
  );

const GUID = /^\{[\w-]+\}$/;

function noteOfThread(xml: string, { before, after, noteText }: EditedThread): string {
  const own = pieceOf(xml, 'text');
  const now = withNoteText(xml, noteText(own === null ? '' : textOf(own)));
  return before !== null && GUID.test(before)
    ? onTag(now, (tag) => tag.replaceAll(before, () => after))
    : now;
}

function authorsIn(xml: string): string[] {
  let names: string[] = [];
  mapElements(
    xml,
    new Map([
      [
        'authors',
        (own) => {
          names = takeApart(own).children.map((author) => innerText(author.xml));
          return own;
        },
      ],
    ]),
  );
  return names;
}

/** The note `xml` with another text: the parts it starts with that stay the same keep their fonts. */
function withNoteText(xml: string, text: string): string {
  const note = takeApart(xml);
  const own = note.children.find(({ name }) => name === 'text');
  const prefix = prefixOf(note.tag);
  const runs = own ? takeApart(own.xml).children.filter(({ name }) => name === 'r') : [];
  let kept = 0;
  let rest = text;
  for (; rest !== '' && kept < runs.length; kept++) {
    const part = textOf(runs[kept].xml);
    if (part === '' || !rest.startsWith(part)) break;
    rest = rest.slice(part.length);
  }
  const parts = runs.slice(0, kept);
  if (rest !== '') {
    // What differs from the start is not the author's name in bold, but the text after it.
    const like = runs[kept === 0 ? runs.length - 1 : Math.min(kept, runs.length - 1)];
    const look = like && takeApart(like.xml).children.find(({ name }) => name === 'rPr');
    const written = prefixed(textElement(rest), prefix);
    parts.push({
      name: 'r',
      xml: like ? `<${prefix}r>${look?.xml ?? ''}${written}</${prefix}r>` : written,
    });
  }
  const now = { name: 'text', xml: putTogether({ tag: `<${prefix}text>`, children: parts }) };
  const children = own
    ? note.children.map((child) => (child === own ? now : child))
    : [now, ...note.children];
  return putTogether({ tag: note.tag, children });
}

function textOf(run: string): string {
  const scan = new XmlScanner(run);
  scan.next();
  return readRichString(scan).text;
}

const LAST_SHAPE = /_x0000_s(\d{1,9})/g;
const SHAPE_BLOCKS = /(<(?:[\w.-]+:)?idmap\s[^<>]*?data\s*=\s*["'])([^"']*)/;

/** A `vmlDrawing` part with the boxes of `comments` added. */
function withBoxes(xml: string, comments: readonly SheetComment[]): string | null {
  const end = xml.lastIndexOf('</');
  if (comments.length === 0) {
    return xml;
  }
  if (end < 0) {
    return null;
  }
  let id = 1024;
  for (const [, known] of xml.matchAll(LAST_SHAPE)) id = Math.max(id, Number(known));
  const shapes = comments.map((comment) => commentShape(comment, (id += 1), id % 1024));
  const type = /\sid\s*=\s*["']_x0000_t202["']/.test(xml) ? '' : NOTE_SHAPE_TYPE;
  const now = `${xml.slice(0, end)}${type}${shapes.join('')}${xml.slice(end)}`;
  // Shape ids come in blocks of 1024, and the part lists the ones it uses.
  const listed = now.replace(SHAPE_BLOCKS, (_, before: string, data: string) => {
    const blocks = new Set(data.split(',').flatMap((block) => (block.trim() === '' ? [] : [Number(block)])));
    for (let own = id - comments.length + 1; own <= id; own++) blocks.add(Math.floor(own / 1024));
    return `${before}${[...blocks].join(',')}`;
  });
  return onTag(listed, (tag) =>
    Object.entries(SHAPE_NAMESPACES).reduce((made, [name, value]) => withAttr(made, name, value), tag),
  );
}
