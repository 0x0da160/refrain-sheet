// SPDX-License-Identifier: MIT
/**
 * Changes cells in a worksheet part and leaves the rest of its text as it is:
 * the result differs from the file only in the cells asked for, in the stored
 * results of formulas that come to something else now, and in what counts
 * cells (the used range, a row's span).
 *
 * Rows without a change are stepped over, not read, so a change in a large
 * worksheet costs little more than finding its row.
 */
import { cellLabel } from '../../formula';
import type { FormulaValue } from '../../formula/value';
import { sliceTimer } from '../../scheduler';
import { type Area, LAST_ROW, readArea } from './area';
import { shiftStoredFormula } from './formula-shift';
import { XmlSink } from './package-write';
import { sameValue } from './result-check';
import { textElement } from './shared-strings-write';
import { areaLabel } from './sheet-frame';
import { columnOfRef, readRoot, scalarValue } from './sheet-read';
import { cached, formulaCell, typeOf } from './sheet-write';
import { attrs, boolAttr, escapeXml, numAttr, XmlScanner } from './xml';

/** What a cell of the file is to hold. */
export type CellWrite =
  /** A value, blank included. */
  | { kind: 'value'; value: FormulaValue }
  /** A formula, as the format spells it, and its result; `block` is the range an array formula fills. */
  | { kind: 'formula'; formula: string; value: FormulaValue; block?: Area }
  /** The value an array formula of another cell gives this one. */
  | { kind: 'filled'; value: FormulaValue }
  /** The formula the cell has, an array formula that now fills `block`. */
  | { kind: 'refilled'; value: FormulaValue; block: Area };

export interface SheetPatch {
  /** The cells to write, by row and column; each is asked for with the index of the cell's format. */
  readonly cells: ReadonlyMap<number, ReadonlyMap<number, (format: number) => CellWrite>>;
  /** Where formulas may come to another result than the file stores. */
  readonly stale: readonly Area[];
  /** What the formula of a cell in {@link stale} comes to, or null to leave its stored result. */
  resultAt(row: number, col: number): FormulaValue | null;
}

export interface PatchedSheet {
  /** The new part, or null when nothing in it changed. */
  bytes: Uint8Array | null;
  /** Whether a cell got a formula that had none, or lost the one it had. */
  formulasMoved: boolean;
}

/** `src` with `patch` made to it, or null when its cells are not in order, so that no place is certain. */
export async function patchSheetPart(src: string, patch: SheetPatch): Promise<PatchedSheet | null> {
  const patcher = new SheetPatcher(src, patch);
  return (await patcher.run()) ? patcher.result() : null;
}

interface Splice {
  from: number;
  to: number;
  text: string;
}

interface FormulaSpan {
  from: number;
  /** The offset after its opening tag, and after the whole element. */
  tagTo: number;
  to: number;
  kind: string | null;
  /** The shared formula's index. */
  group: string | null;
  text: string;
  /** Calculated every time, as the file says. */
  always: boolean;
}

/** A cell of the file and where its parts are. */
interface CellSpan {
  row: number;
  col: number;
  from: number;
  /** The offset after its opening tag, and after the whole cell. */
  tagTo: number;
  to: number;
  type: string;
  format: string | null;
  formula: FormulaSpan | null;
  value: { from: number; to: number; text: string } | null;
  inline: boolean;
}

/** The cells that share a formula whose own cell was given another content. */
interface Orphans {
  row: number;
  col: number;
  text: string;
  cells: Array<{ row: number; col: number; formula: FormulaSpan }>;
}

type RowWrites = ReadonlyArray<readonly [number, (format: number) => CellWrite]>;

/** A start tag with `name` set to `value`, or without it when that is undefined. */
function withAttr(tag: string, name: string, value: string | undefined): string {
  const known = new RegExp(`\\s${name}\\s*=\\s*(?:"[^"]*"|'[^']*')`).exec(tag);
  const text = value === undefined ? '' : attrs({ [name]: value });
  if (known) {
    return tag.slice(0, known.index) + text + tag.slice(known.index + known[0].length);
  }
  const end = tag.endsWith('/>') ? tag.length - 2 : tag.length - 1;
  return tag.slice(0, end) + text + tag.slice(end);
}

/** A self-closing tag as an opening one. */
const opened = (tag: string): string => tag.replace(/\s*\/>$/, '>');

class SheetPatcher {
  private readonly scan: XmlScanner;
  private readonly splices: Splice[] = [];
  /** The namespace prefix of the part's elements with its colon, or nothing. */
  private prefix = '';
  /** The formats of columns the file gives one. */
  private readonly columns: Array<{ from: number; to: number; format: string }> = [];
  private dimension: { from: number; to: number } | null = null;
  /** The rows with cells to write, and how many of them are done. */
  private readonly rows: readonly number[];
  private done = 0;
  /** What of {@link SheetPatch.stale} starts further down, and what the current row is in. */
  private readonly stale: Area[];
  private staleDone = 0;
  private staleHere: Area[] = [];
  private readonly orphans = new Map<string, Orphans>();
  /** Where the cells end, when rows can be found by their tag alone; -1 when every tag is to be read. */
  private end = -1;
  private formulasMoved = false;
  /** The range of the cells added. */
  private added: Area | null = null;

  constructor(
    private readonly src: string,
    private readonly patch: SheetPatch,
  ) {
    this.scan = new XmlScanner(src);
    this.rows = [...patch.cells.keys()].sort((a, b) => a - b);
    this.stale = [...patch.stale].sort((a, b) => a.top - b.top);
  }

  async run(): Promise<boolean> {
    const { scan } = this;
    if (!this.findCells()) {
      return false;
    }
    if (scan.empty) {
      const rows = this.newRows(LAST_ROW + 1);
      if (rows !== '') {
        this.splice(scan.from, scan.to, `${opened(this.tag)}${rows}</${this.prefix}sheetData>`);
      }
    } else if (!(await this.patchRows())) {
      return false;
    }
    this.adoptOrphans();
    this.growDimension();
    return true;
  }

  result(): PatchedSheet {
    const { src, splices, formulasMoved } = this;
    if (splices.length === 0) {
      return { bytes: null, formulasMoved };
    }
    // Those at one place stay in the order they were made: what is put in front of a cell comes before it.
    splices.sort((a, b) => a.from - b.from);
    const sink = new XmlSink('');
    let at = 0;
    for (const { from, to, text } of splices) {
      sink.push(src.slice(at, from));
      sink.push(text);
      at = to;
    }
    sink.push(src.slice(at));
    return { bytes: sink.bytes(), formulasMoved };
  }

  private splice(from: number, to: number, text: string): void {
    this.splices.push({ from, to, text });
  }

  /** The current tag as the file writes it. */
  private get tag(): string {
    return this.src.slice(this.scan.from, this.scan.to);
  }

  /** XML of this app's own making with the part's prefix on its elements. */
  private named(xml: string): string {
    return this.prefix === '' ? xml : xml.replace(/<(\/?)/g, `<$1${this.prefix}`);
  }

  // ----- Rows -----

  /** Go to `<sheetData>`, noting what is needed of the elements before it. */
  private findCells(): boolean {
    const { scan } = this;
    if (!readRoot(scan)) {
      return false;
    }
    while (scan.next()) {
      if (scan.closing) {
        continue;
      }
      if (scan.name === 'sheetData') {
        this.prefix = this.tag.slice(1, this.tag.indexOf('sheetData'));
        this.end = this.endOfPlainCells(scan.to);
        return true;
      }
      if (scan.name === 'dimension') {
        this.dimension = { from: scan.from, to: scan.to };
      } else if (scan.name === 'col') {
        const format = scan.attr('style');
        const from = numAttr(scan.attr('min'));
        const to = numAttr(scan.attr('max'));
        if (format !== null && from !== null && to !== null) {
          this.columns.push({ from: from - 1, to: to - 1, format });
        }
      }
      if (scan.name !== 'cols') {
        scan.skipElement();
      }
    }
    return false;
  }

  /**
   * The offset of `</sheetData>` when nothing between `from` and there could
   * be taken for a row that is none (a comment, a CDATA section), and every
   * row has the prefix the cells' element has; otherwise -1.
   */
  private endOfPlainCells(from: number): number {
    const { src, prefix } = this;
    const end = src.indexOf(`</${prefix}sheetData`, from);
    const plain = ['<!', '<?', prefix === '' ? ':row' : '<row'].every((text) => {
      const at = src.indexOf(text, from);
      return at < 0 || at > end;
    });
    return plain ? end : -1;
  }

  private async patchRows(): Promise<boolean> {
    const { scan } = this;
    const pause = sliceTimer();
    let row = -1;
    while (scan.next()) {
      if (scan.closing) {
        if (scan.name === 'sheetData') {
          this.insert(scan.from, this.newRows(LAST_ROW + 1));
          return true;
        }
        continue;
      }
      if (scan.name !== 'row') {
        scan.skipElement();
        continue;
      }
      await pause();
      const at = scan.attr('r');
      const index = at === null ? row + 1 : Number(at) - 1;
      if (!Number.isInteger(index) || index <= row) {
        return false;
      }
      row = index;
      this.insert(scan.from, this.newRows(row));
      this.staleHere = this.staleIn(row);
      const writes = this.rows[this.done] === row ? this.patch.cells.get(row) : undefined;
      if (writes) {
        this.done += 1;
      }
      if (!writes && this.staleHere.length === 0 && this.orphans.size === 0) {
        this.skipRow();
      } else if (!this.patchRow(row, writes ? inOrder(writes) : [])) {
        return false;
      }
    }
    return false; // the part ends inside its cells
  }

  private insert(at: number, text: string): void {
    if (text !== '') {
      this.splice(at, at, text);
    }
  }

  private skipRow(): void {
    const { scan, src, end } = this;
    if (scan.empty) {
      return;
    }
    if (end < 0) {
      scan.skipElement();
      return;
    }
    const next = src.indexOf(`<${this.prefix}row`, scan.to);
    scan.seek(next < 0 || next > end ? end : next);
  }

  private staleIn(row: number): Area[] {
    const { stale } = this;
    const here = this.staleHere.filter((area) => area.bottom >= row);
    for (; this.staleDone < stale.length && stale[this.staleDone].top <= row; this.staleDone++) {
      if (stale[this.staleDone].bottom >= row) {
        here.push(stale[this.staleDone]);
      }
    }
    return here;
  }

  /** The rows to write that the file does not have, as far as they come before `before`. */
  private newRows(before: number): string {
    let out = '';
    for (; this.done < this.rows.length && this.rows[this.done] < before; this.done++) {
      const row = this.rows[this.done];
      const cells = this.newCells(row, inOrder(this.patch.cells.get(row)!), null);
      out += cells === '' ? '' : this.named(`<row${attrs({ r: row + 1 })}>`) + cells + this.named('</row>');
    }
    return out;
  }

  /** Patch the row whose opening tag the scanner is at, and step past it. */
  private patchRow(row: number, writes: RowWrites): boolean {
    const { scan } = this;
    const { from, to, tag } = { from: scan.from, to: scan.to, tag: this.tag };
    const format = boolAttr(scan.attr('customFormat')) ? scan.attr('s') : null;
    const spans = scan.attr('spans');
    const before = this.added;
    this.added = null;
    let done = 0;
    let content: string | null = null;
    /** The cells to write that the file does not have, as far as they come before `col`. */
    const missing = (col: number): string => {
      const start = done;
      while (done < writes.length && writes[done][0] < col) done += 1;
      return done === start ? '' : this.newCells(row, writes.slice(start, done), format);
    };
    if (scan.empty) {
      content = missing(Infinity);
    } else {
      let col = -1;
      for (;;) {
        if (!scan.next()) {
          return false;
        }
        if (scan.closing) {
          if (scan.name === 'row') break;
          continue;
        }
        if (scan.name !== 'c') {
          scan.skipElement();
          continue;
        }
        const ref = scan.attr('r');
        const at = ref === null ? col + 1 : columnOfRef(ref);
        if (at <= col) {
          return false;
        }
        col = at;
        this.insert(scan.from, missing(col));
        const cell = this.readCell(row, col);
        if (writes[done]?.[0] === col) {
          this.write(cell, writes[done][1](Number(cell.format) || 0));
          done += 1;
        } else {
          this.keep(cell);
        }
      }
      this.insert(scan.from, missing(Infinity));
    }
    const newTag = this.withSpans(tag, spans);
    if (content) {
      this.splice(from, to, `${opened(newTag)}${content}${this.named('</row>')}`);
    } else if (newTag !== tag) {
      this.splice(from, to, newTag);
    }
    this.added = joined(before, this.added);
    return true;
  }

  /** The row's tag with the range of columns it names reaching to the cells added. */
  private withSpans(tag: string, spans: string | null): string {
    const span = /^\s*(\d+):(\d+)\s*$/.exec(spans ?? '');
    if (!this.added || spans === null) {
      return tag;
    }
    if (!span) {
      return withAttr(tag, 'spans', undefined); // several ranges: it is optional, so it goes
    }
    const from = Math.min(Number(span[1]), this.added.left + 1);
    const to = Math.max(Number(span[2]), this.added.right + 1);
    return from === Number(span[1]) && to === Number(span[2]) ? tag : withAttr(tag, 'spans', `${from}:${to}`);
  }

  private growDimension(): void {
    const { dimension, added, src } = this;
    if (!dimension || !added) {
      return;
    }
    const tag = src.slice(dimension.from, dimension.to);
    const scan = new XmlScanner(tag);
    const known = scan.next() ? readArea(scan.attr('ref') ?? '') : null;
    const area = known && joined(known, added);
    if (area && areaLabel(area) !== areaLabel(known)) {
      this.splice(dimension.from, dimension.to, withAttr(tag, 'ref', areaLabel(area)));
    }
  }

  // ----- Cells -----

  /** Cells of `row` the file does not have; blank ones are left out. */
  private newCells(row: number, writes: RowWrites, rowFormat: string | null): string {
    let out = '';
    for (const [col, contentOf] of writes) {
      const format = rowFormat ?? this.columns.find((c) => c.from <= col && col <= c.to)?.format ?? null;
      const content = contentOf(Number(format) || 0);
      if (content.kind === 'refilled' || (content.kind !== 'formula' && content.value.type === 'empty')) {
        continue;
      }
      out += this.cellText(row, col, format, content);
      this.formulasMoved ||= content.kind === 'formula';
      this.added = joined(this.added, { top: row, left: col, bottom: row, right: col });
    }
    return out;
  }

  private cellText(
    row: number,
    col: number,
    format: string | null,
    content: Exclude<CellWrite, { kind: 'refilled' }>,
  ): string {
    const start = `<c${attrs({ r: cellLabel(row, col), s: Number(format) || undefined })}`;
    const { value } = content;
    if (content.kind === 'formula') {
      const block = content.block && areaLabel(content.block);
      return this.named(start + formulaCell(content.formula, value, block, true));
    }
    if (value.type === 'empty') {
      return this.named(`${start}/>`);
    }
    if (value.type === 'string' && content.kind === 'value') {
      return this.named(`${start} t="inlineStr"><is>${textElement(value.value)}</is></c>`);
    }
    return this.named(`${start}${attrs({ t: typeOf(value) })}>${cached(value)}</c>`);
  }

  /** The cell whose tag the scanner is at; the scanner is left after it. */
  private readCell(row: number, col: number): CellSpan {
    const { scan } = this;
    const cell: CellSpan = {
      row,
      col,
      from: scan.from,
      tagTo: scan.to,
      to: scan.to,
      type: scan.attr('t') ?? 'n',
      format: scan.attr('s'),
      formula: null,
      value: null,
      inline: false,
    };
    if (scan.empty) {
      return cell;
    }
    while (scan.next() && !(scan.closing && scan.name === 'c')) {
      const { from, to: tagTo, name } = scan;
      if (name === 'f') {
        const [kind, group, always] = [scan.attr('t'), scan.attr('si'), boolAttr(scan.attr('ca'))];
        const text = this.elementText();
        cell.formula = { from, tagTo, to: scan.to, kind, group, text, always };
      } else if (name === 'v') {
        const text = this.elementText();
        cell.value = { from, to: scan.to, text };
      } else {
        cell.inline ||= name === 'is';
        scan.skipElement();
      }
    }
    cell.to = scan.to;
    return cell;
  }

  /** The text of the element the scanner is at, which is left at its end. */
  private elementText(): string {
    const { scan } = this;
    if (scan.empty) {
      return '';
    }
    const { name } = scan;
    let text = '';
    while (scan.next()) {
      text += scan.text();
      if (scan.closing && scan.name === name) {
        break;
      }
    }
    return text;
  }

  /** What the file stores for the cell; undefined when that is nothing, or a text kept elsewhere. */
  private storedValue({ type, value, inline }: CellSpan): FormulaValue | undefined {
    return value && !inline && type !== 's' ? (scalarValue(type, value.text, false) ?? undefined) : undefined;
  }

  private write(cell: CellSpan, content: CellWrite): void {
    const { row, col, formula } = cell;
    if (content.kind === 'refilled') {
      if (formula) {
        const tag = this.src.slice(formula.from, formula.tagTo);
        this.splice(formula.from, formula.tagTo, withAttr(tag, 'ref', areaLabel(content.block)));
        this.storeResult(cell, content.value);
      }
      return;
    }
    if (content.kind !== 'formula' && !formula) {
      const stored = this.storedValue(cell);
      const { value } = content;
      const blank = !cell.value && !cell.inline;
      if (value.type === 'empty' ? blank : content.kind === 'filled' && stored && sameValue(value, stored)) {
        return;
      }
    }
    if (formula?.kind === 'shared' && formula.group !== null && formula.text !== '') {
      this.orphans.set(formula.group, { row, col, text: formula.text, cells: [] });
    }
    this.formulasMoved ||= (formula !== null) !== (content.kind === 'formula');
    this.splice(cell.from, cell.to, this.cellText(row, col, cell.format, content));
  }

  /** A cell that is not written: its formula may come to something else, or have lost the one it shares. */
  private keep(cell: CellSpan): void {
    const { row, col, formula } = cell;
    if (!formula) {
      return;
    }
    if (formula.kind === 'shared' && formula.group !== null) {
      this.orphans.get(formula.group)?.cells.push({ row, col, formula });
    }
    if (this.staleHere.some((area) => area.left <= col && col <= area.right)) {
      const value = this.patch.resultAt(row, col);
      const stored = this.storedValue(cell);
      if (value && !(stored && sameValue(value, stored))) {
        this.storeResult(cell, value);
      }
    }
  }

  /** Give a formula cell another stored result. */
  private storeResult({ from, tagTo, formula, value }: CellSpan, result: FormulaValue): void {
    const tag = this.src.slice(from, tagTo);
    const newTag = withAttr(tag, 't', typeOf(result));
    if (newTag !== tag) {
      this.splice(from, tagTo, newTag);
    }
    const at = value ?? { from: formula!.to, to: formula!.to };
    this.splice(at.from, at.to, this.named(cached(result)));
  }

  /**
   * Cells that shared the formula of a cell that has another content now:
   * the first of them takes the formula over for the others, as the format's
   * own applications write it. That one has to be the top left cell of what
   * is left; where it is not, each cell gets a formula of its own.
   */
  private adoptOrphans(): void {
    for (const [group, { row, col, text, cells }] of this.orphans) {
      const [first] = cells;
      const area = cells.reduce<Area | null>(
        (sum, cell) => joined(sum, { top: cell.row, left: cell.col, bottom: cell.row, right: cell.col }),
        null,
      );
      const shares = cells.length > 1 && first.row === area!.top && first.col === area!.left;
      for (const { row: r, col: c, formula } of shares ? [first] : cells) {
        const own = formula.text === '' ? shiftStoredFormula(text, r - row, c - col) : formula.text;
        const shared = shares ? { t: 'shared', ref: areaLabel(area!), si: group } : {};
        const tag = `<f${attrs({ ...shared, ca: formula.always })}>${escapeXml(own)}</f>`;
        this.splice(formula.from, formula.to, this.named(tag));
      }
    }
  }
}

const inOrder = (writes: ReadonlyMap<number, (format: number) => CellWrite>): RowWrites =>
  [...writes].sort((a, b) => a[0] - b[0]);

/** The range around both. */
function joined(a: Area | null, b: Area | null): Area | null {
  return a && b
    ? {
        top: Math.min(a.top, b.top),
        left: Math.min(a.left, b.left),
        bottom: Math.max(a.bottom, b.bottom),
        right: Math.max(a.right, b.right),
      }
    : (a ?? b);
}
