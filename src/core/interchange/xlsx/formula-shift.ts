// SPDX-License-Identifier: MIT
/**
 * A shared formula written out for another cell of its group, in the file's
 * own spelling: only the relative references move. Everything else, names,
 * table references and functions the app does not have included, stays as the
 * file has it.
 */
import {
  type CellRefEx,
  columnLabel,
  MAX_REF_COLUMN,
  parseRefEx,
  parseWholeColumnEx,
  refLabel,
} from '../../formula';
import { LAST_ROW } from './area';

const WORD = /[\p{L}\p{N}\p{M}_.\\$?]+/uy;
const NUMBER = /(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/y;
const ROW_SPAN = /(\$?)(\d+):(\$?)(\d+)(?![\p{L}\p{N}_.])/uy;
const COLUMN_SPAN = /(\$?[A-Za-z]{1,3}):(\$?[A-Za-z]{1,3})(?![\p{L}\p{N}_.\\$?([])/uy;

/** `index` moved by `by`, coming back in at the other side past the edge, as the format defines it. */
function moved(index: number, by: number, last: number): number {
  const count = last + 1;
  return (((index + by) % count) + count) % count;
}

/** The offset after the text, quoted name or bracketed part that starts at `i`. */
function endOfPart(src: string, i: number): number {
  const open = src[i];
  let depth = 0;
  for (let j = i + 1; j < src.length; j++) {
    const ch = src[j];
    if (open !== '[') {
      if (ch === open) {
        if (src[j + 1] !== open) {
          return j + 1;
        }
        j += 1;
      }
    } else if (ch === "'") {
      j += 1; // it escapes a bracket in a column's name
    } else if (ch === '[') {
      depth += 1;
    } else if (ch === ']') {
      if (depth === 0) {
        return j + 1;
      }
      depth -= 1;
    }
  }
  return src.length;
}

/** `src` (as in `<f>`, without a `=`), for a cell `rows` further down and `cols` further right. */
export function shiftStoredFormula(src: string, rows: number, cols: number): string {
  let out = '';
  let i = 0;
  const match = (re: RegExp): RegExpExecArray | null => {
    re.lastIndex = i;
    return re.exec(src);
  };
  const take = (length: number, text = src.slice(i, i + length)): void => {
    out += text;
    i += length;
  };
  while (i < src.length) {
    if (src[i] === '"' || src[i] === "'" || src[i] === '[') {
      take(endOfPart(src, i) - i);
      continue;
    }
    const rowSpan = match(ROW_SPAN);
    if (rowSpan) {
      const [all, fixedA, a, fixedB, b] = rowSpan;
      take(all.length, `${rowAt(fixedA, a, rows)}:${rowAt(fixedB, b, rows)}`);
      continue;
    }
    const columnSpan = match(COLUMN_SPAN);
    const [from, to] = [columnSpan?.[1], columnSpan?.[2]].map((label) => columnAt(label, cols));
    if (columnSpan && from && to) {
      take(columnSpan[0].length, `${from}:${to}`);
      continue;
    }
    const word = match(NUMBER) ?? match(WORD);
    if (!word) {
      take(1);
      continue;
    }
    const next = src[i + word[0].length];
    const ref = next === '(' || next === '!' || next === '[' ? null : parseRefEx(word[0]);
    take(word[0].length, ref ? cellAt(ref, rows, cols) : word[0]);
  }
  return out;
}

const rowAt = (fixed: string, row: string, by: number): string =>
  fixed ? `$${row}` : String(moved(Number(row) - 1, by, LAST_ROW) + 1);

function columnAt(label: string | undefined, by: number): string | null {
  const end = label === undefined ? null : parseWholeColumnEx(label);
  return end && (end.abs ? label! : columnLabel(moved(end.index, by, MAX_REF_COLUMN)));
}

function cellAt({ row, col, absRow, absCol }: CellRefEx, rows: number, cols: number): string {
  return refLabel(
    absRow ? row : moved(row, rows, LAST_ROW),
    absCol ? col : moved(col, cols, MAX_REF_COLUMN),
    absRow,
    absCol,
  );
}
