// SPDX-License-Identifier: MIT
/**
 * The notes and threaded comments of a worksheet as the app's one comment
 * per cell. A thread becomes its messages one after another, each with its
 * author's name; the placeholder note older versions show for it is left out.
 */
import { MAX_COMMENT_LENGTH, normalizeCommentText } from '../../../workbook/cell/comment';
import { readArea } from '../area';
import type { LossLog } from '../losses';
import type { XlsxPackage } from '../package';
import { readRichString } from './strings';
import { child, childrenOf, descendants, type XmlNode, XmlScanner } from '../xml';

export interface ReadComment {
  row: number;
  col: number;
  text: string;
}

/** Read the comments of the worksheet part at `path`. */
export function readComments(pack: XlsxPackage, path: string, sheet: string, losses: LossLog): ReadComment[] {
  const found = new Map<string, string>();
  const notes = pack.partOfType(path, 'comments');
  if (notes) {
    readNotes(pack.text(notes) ?? '', found);
  }
  const threads = pack.partOfType(path, 'threadedcomment');
  if (threads) {
    readThreads(pack.xml(threads), authorNames(pack), found);
  }
  const out: ReadComment[] = [];
  for (const [ref, raw] of found) {
    const at = readArea(ref);
    const text = normalizeCommentText(raw);
    if (!at || !text) {
      continue;
    }
    if (raw.trim().length > MAX_COMMENT_LENGTH) {
      losses.add('comment', sheet, at.top, at.left);
    }
    out.push({ row: at.top, col: at.left, text });
  }
  return out;
}

function readNotes(xml: string, found: Map<string, string>): void {
  const scan = new XmlScanner(xml);
  let ref: string | null = null;
  while (scan.next()) {
    if (scan.closing) {
      continue;
    }
    if (scan.name === 'comment') {
      ref = scan.attr('ref');
    } else if (scan.name === 'text' && ref !== null) {
      found.set(ref, readRichString(scan).text);
      ref = null;
    }
  }
}

function readThreads(
  root: XmlNode | null,
  names: ReadonlyMap<string, string>,
  found: Map<string, string>,
): void {
  const threads = new Map<string, string[]>();
  for (const comment of childrenOf(root ?? undefined, 'threadedComment')) {
    const { ref, personId = '' } = comment.attrs;
    const text = child(comment, 'text')?.text ?? '';
    if (ref === undefined || text === '') {
      continue;
    }
    const name = names.get(personId);
    const lines = threads.get(ref) ?? [];
    lines.push(name ? `${name}: ${text}` : text);
    threads.set(ref, lines);
  }
  for (const [ref, lines] of threads) {
    found.set(ref, lines.join('\n'));
  }
}

/** The names of the people who wrote threaded comments, by their ids. */
export function authorNames(pack: XlsxPackage): Map<string, string> {
  const names = new Map<string, string>();
  const main = pack.partOfType('', 'officedocument') ?? 'xl/workbook.xml';
  for (const part of pack.partsOfType(main, 'person')) {
    for (const person of descendants(pack.xml(part) ?? undefined, 'person')) {
      if (person.attrs.id && person.attrs.displayName) {
        names.set(person.attrs.id, person.attrs.displayName);
      }
    }
  }
  return names;
}
