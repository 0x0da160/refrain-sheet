// SPDX-License-Identifier: MIT
/**
 * Changes cells in a worksheet part and leaves the rest of its text as it is:
 * the result differs from the file only in the cells, row heights and settings
 * asked for, in the stored results of formulas that come to something else
 * now, and in what counts cells (the used range, a row's span).
 *
 * Rows without a change are stepped over, not read, so a change in a large
 * worksheet costs little more than finding its row.
 */
import { cellLabel } from '../../../formula';
import type { FormulaValue } from '../../../formula/value';
import { sliceTimer } from '../../../scheduler';
import { type Area, areaLabel, LAST_ROW, readArea } from '../area';
import type { FormatChange } from '../format-change';
import { serialFrom1904, serialIn1904 } from '../days-1904';
import { shiftStoredFormula } from '../formula-shift';
import { type ElementSpan, opened, prefixed, type Splice, withAttr } from '../raw-xml';
import { sameValue } from '../result-check';
import { textElement } from '../write/shared-strings';
import { eachLine, type RowVisibility } from '../hidden-change';
import { hidesOtherRows } from '../sheet/geometry';
import type { Outline } from '../outline';
import { type HeadChange, patchHead, withHidden, withOutline } from './sheet-head';
import { columnAfter, readRoot, scalarValue } from '../read/sheet';
import { cached, formulaCell, PICTURE, pictureCell, typeOf } from '../write/sheet';
import { attrs, boolAttr, escapeXml, numAttr, XmlScanner } from '../xml';

/** What a cell of the file is to hold. */
export type CellWrite =
  /** A value, blank included; `rich` is a text's parts with their own fonts, as the file writes them. */
  | { kind: 'value'; value: FormulaValue; rich?: string }
  /** A formula, as the format spells it, and its result; `block` is the range an array formula fills. */
  | { kind: 'formula'; formula: string; value: FormulaValue; block?: Area }
  /** The value an array formula of another cell gives this one. */
  | { kind: 'filled'; value: FormulaValue }
  /** The formula the cell has, an array formula that now fills `block`. */
  | { kind: 'refilled'; value: FormulaValue; block: Area };

/** What is to become of a cell. */
export interface CellEdit {
  /** What changes about its looks. */
  change?: FormatChange;
  /** What it is to hold, given the index of its format; absent when that stays. */
  content?: (format: number) => CellWrite;
  /** The same when only its looks change, for a text whose parts have fonts of their own in the file. */
  retext?: (format: number) => CellWrite;
}

export interface SheetPatch {
  /** The cells to write, by row and column. */
  readonly cells: ReadonlyMap<number, ReadonlyMap<number, CellEdit>>;
  /** The index of a cell's format with a change made to it. */
  formatWith(format: number, change: FormatChange): number;
  /** Whether the shared string at an index is made of parts with fonts of their own. */
  isRich(index: number): boolean;
  /** Rows given another height, in points; null has the application work it out. */
  readonly heights: ReadonlyMap<number, number | null>;
  /** The height the contents of a row need, in points, for a worksheet whose rows do not find their own. */
  heightNeeded(row: number): number;
  readonly head: HeadChange;
  /** The rows to hide and to show, when any are. */
  readonly rows: RowVisibility | null;
  /** Whether the app leaves a row out: asked for a row the file does not have. */
  isHidden(row: number): boolean;
  /** What stands after the cells now, when that changes; it starts at `from`. */
  readonly tail: { readonly from: number; readonly text: string } | null;
  /** Where formulas may come to another result than the file stores. */
  readonly stale: readonly Area[];
  /** What the formula of a cell in {@link stale} comes to, or null to leave its stored result. */
  resultAt(row: number, col: number): FormulaValue | null;
  /** The `vm` of a cell whose value stands for a picture of the file, or undefined for any other value. */
  pictureNumber(value: FormulaValue): number | undefined;
  /** Only for a file that counts its days from 1904: whether a format, by its index, shows the day. */
  readonly showsDay?: (format: number) => boolean;
  /** Told of each cell that gets another value than the file has for it, when someone asks. */
  readonly onValue?: (row: number, col: number) => void;
}

export interface PatchedSheet {
  /** What is replaced in the part; nothing when it stays as it is. */
  splices: readonly Splice[];
  /** Whether a cell got a formula that had none, or lost the one it had. */
  formulasMoved: boolean;
}

/** `src` with `patch` made to it, or null when its cells are not in order, so that no place is certain. */
export async function patchSheetPart(src: string, patch: SheetPatch): Promise<PatchedSheet | null> {
  const patcher = new SheetPatcher(src, patch);
  return (await patcher.run()) ? patcher.result() : null;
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
  /** Its text is in the cell and made of parts with fonts of their own. */
  richInline: boolean;
}

/** The cells that share a formula whose own cell was given another content. */
interface Orphans {
  row: number;
  col: number;
  text: string;
  cells: Array<{ row: number; col: number; formula: FormulaSpan }>;
}

type RowEdits = ReadonlyArray<readonly [number, CellEdit]>;

class SheetPatcher {
  private readonly scan: XmlScanner;
  private readonly splices: Splice[] = [];
  /** The offset after the root's start tag, and the elements before the cells. */
  private rootTo = 0;
  private readonly elements: ElementSpan[] = [];
  /** The namespace prefix of the part's elements with its colon, or nothing. */
  private prefix = '';
  /** The formats of columns the file gives one. */
  private readonly columns: Array<{ from: number; to: number; format: string }> = [];
  private dimension: { from: number; to: number } | null = null;
  /** The height of rows without one of their own, in points, when the file fixes it. */
  private fixedHeight: number | null = null;
  /** The file hides every row it does not have. */
  private othersHidden = false;
  /** The rows with something to write, and how many of them are done. */
  private rows: readonly number[] = [];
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
    const { tail } = this.patch;
    if (tail) {
      this.splice(tail.from, this.src.length, tail.text);
    }
    return true;
  }

  result(): PatchedSheet {
    // What is put in front of a cell was made before it.
    const { splices, formulasMoved } = this;
    return { splices, formulasMoved };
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
    return prefixed(xml, this.prefix);
  }

  // ----- Rows -----

  /** Go to `<sheetData>`, noting what is needed of the elements before it. */
  private findCells(): boolean {
    const { scan } = this;
    if (!readRoot(scan)) {
      return false;
    }
    const { elements } = this;
    this.rootTo = scan.to;
    while (scan.next()) {
      if (scan.closing) {
        if (scan.name === 'cols') elements[elements.length - 1].to = scan.to;
        continue;
      }
      if (scan.name === 'sheetData') {
        this.prefix = this.tag.slice(1, this.tag.indexOf('sheetData'));
        this.end = this.endOfPlainCells(scan.to);
        this.splices.push(...patchHead(this.src, elements, this.rootTo, this.prefix, this.patch.head));
        this.rows = this.rowsToWrite();
        return true;
      }
      const { name, from } = scan;
      if (scan.name === 'dimension') {
        this.dimension = { from: scan.from, to: scan.to };
      } else if (scan.name === 'sheetFormatPr') {
        this.othersHidden = hidesOtherRows(scan.allAttrs());
        this.fixedHeight = boolAttr(scan.attr('customHeight'))
          ? numAttr(scan.attr('defaultRowHeight'))
          : null;
      } else if (scan.name === 'col') {
        const format = scan.attr('style');
        const from = numAttr(scan.attr('min'));
        const to = numAttr(scan.attr('max'));
        if (format !== null && from !== null && to !== null) {
          this.columns.push({ from: from - 1, to: to - 1, format });
        }
      }
      if (name !== 'cols') {
        scan.skipElement();
      }
      if (name !== 'col') {
        elements.push({ name, from, to: scan.to });
      }
    }
    return false;
  }

  private rowsToWrite(): number[] {
    const { cells, heights, rows } = this.patch;
    const shown = this.othersHidden && rows ? eachLine(rows.show) : [];
    const grouped = this.outline ? [...this.outline.lines()].filter((row) => row <= LAST_ROW) : [];
    const known = [...cells.keys(), ...heights.keys(), ...(rows?.hide ?? []), ...shown, ...grouped];
    return [...new Set(known)].sort((a, b) => a - b);
  }

  /**
   * The offset of `</sheetData>` when nothing between `from` and there could
   * be taken for a row that is none (a comment, a CDATA section), and every
   * row has the prefix the cells' element has; otherwise -1.
   */
  private endOfPlainCells(from: number): number {
    const { src, prefix } = this;
    // One in a comment after the cells is found out below, by the comment.
    const end = src.lastIndexOf(`</${prefix}sheetData`);
    const plain = ['<!', '<?', prefix === '' ? ':row' : '<row'].every((text) => !this.has(text, from, end));
    return plain ? end : -1;
  }

  /** Whether `text` stands between two offsets. A search for a rare character is many times faster than one for `<`. */
  private has(text: string, from: number, to: number): boolean {
    const { src } = this;
    const rare = text.startsWith('<') ? text.slice(1) : text;
    const before = text.length - rare.length;
    for (let at = src.indexOf(rare[0], from); at >= 0 && at < to; at = src.indexOf(rare[0], at + 1)) {
      if (src.startsWith(text, at - before)) {
        return true;
      }
    }
    return false;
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
      if (this.rows[this.done] === row) {
        this.done += 1;
      }
      const changes = this.patch.cells.has(row) || this.patch.heights.has(row);
      if (!changes && this.staleHere.length === 0 && this.orphans.size === 0) {
        if (this.patch.rows || this.outline) {
          const { tag } = this;
          const now = this.shown(tag, row);
          if (now !== tag) this.splice(scan.from, scan.to, now);
        }
        this.skipRow();
      } else if (!this.patchRow(row, this.editsOf(row))) {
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

  /** The cells of `row` to write, from left to right. */
  private editsOf(row: number): RowEdits {
    return [...(this.patch.cells.get(row) ?? [])].sort((a, b) => a[0] - b[0]);
  }

  /** The rows to write that the file does not have, as far as they come before `before`. */
  private newRows(before: number): string {
    let out = '';
    for (; this.done < this.rows.length && this.rows[this.done] < before; this.done++) {
      const row = this.rows[this.done];
      const edits = this.editsOf(row);
      const cells = this.newCells(row, edits, null);
      const hidden = this.patch.isHidden(row);
      const own = this.withHeight(this.named(`<row${attrs({ r: row + 1 })}>`), row, false, edits);
      const grouped = this.outline ? withOutline(own, row, this.outline) : own;
      const tag = hidden ? withAttr(grouped, 'hidden', 1) : grouped;
      if (cells !== '') {
        out += tag + cells + this.named('</row>');
      } else if (grouped !== own || this.patch.heights.get(row) != null || hidden !== this.othersHidden) {
        out += `${tag.slice(0, -1)}/>`;
      }
    }
    return out;
  }

  /** The groups of the rows, when they are to be written. */
  private get outline(): Outline | null {
    return this.patch.head.outline?.rows ?? null;
  }

  /** The row's tag, hidden or shown and in the groups it is in now. */
  private shown(tag: string, row: number): string {
    const hidden = this.patch.rows?.now(row);
    const own = hidden === undefined ? tag : withHidden(tag, hidden, 'ht', 'customHeight');
    return this.outline ? withOutline(own, row, this.outline) : own;
  }

  /** The row's tag with the height it is given, or one that fits what `edits` make of its cells. */
  private withHeight(tag: string, row: number, custom: boolean, edits: RowEdits): string {
    const height = this.patch.heights.get(row);
    if (height != null) {
      return withAttr(withAttr(tag, 'ht', height), 'customHeight', 1);
    }
    const resized = edits.some(([, { change }]) => change?.wrap || change?.font?.fontSize !== undefined);
    if (height === undefined && (custom || !resized)) {
      return tag;
    }
    // Without a height the row finds its own, except where the file fixes it.
    const need = this.fixedHeight === null ? 0 : this.patch.heightNeeded(row);
    const tall = need > (this.fixedHeight ?? 0) ? need : undefined;
    return withAttr(withAttr(tag, 'ht', tall), 'customHeight', undefined);
  }

  /** Patch the row whose opening tag the scanner is at, and step past it. */
  private patchRow(row: number, writes: RowEdits): boolean {
    const { scan } = this;
    const { from, to, tag } = { from: scan.from, to: scan.to, tag: this.tag };
    const format = boolAttr(scan.attr('customFormat')) ? scan.attr('s') : null;
    const spans = scan.attr('spans');
    const custom = boolAttr(scan.attr('customHeight'));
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
        const at = columnAfter(col, scan.attr('r'));
        if (at <= col) {
          return false;
        }
        col = at;
        this.insert(scan.from, missing(col));
        const cell = this.readCell(row, col);
        if (writes[done]?.[0] === col) {
          this.edit(cell, writes[done][1]);
          done += 1;
        } else {
          this.keep(cell, cell.format);
        }
      }
      this.insert(scan.from, missing(Infinity));
    }
    const newTag = this.withHeight(this.shown(this.withSpans(tag, spans), row), row, custom, writes);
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

  /** `format` with `change` made to it, as the cell names it. */
  private formatWith(format: string | null, change: FormatChange | undefined): string | null {
    const index = Number(format) || 0;
    const now = change ? this.patch.formatWith(index, change) : index;
    return now === index ? format : String(now);
  }

  /** Cells of `row` the file does not have; those that say nothing the row or column does not are left out. */
  private newCells(row: number, edits: RowEdits, rowFormat: string | null): string {
    let out = '';
    for (const [col, { change, content: contentOf }] of edits) {
      const usual = rowFormat ?? this.columns.find((c) => c.from <= col && col <= c.to)?.format ?? null;
      const format = this.formatWith(usual, change);
      const content = contentOf?.(Number(format) || 0) ?? BLANK;
      if (content.kind === 'refilled') {
        continue;
      }
      if (content.kind !== 'formula' && content.value.type === 'empty' && format === usual) {
        continue;
      }
      out += this.cellText(row, col, format, content);
      this.patch.onValue?.(row, col);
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
    const value = this.inFile(content.value, format);
    const picture = this.patch.pictureNumber(value);
    if (content.kind === 'formula') {
      const block = content.block && areaLabel(content.block);
      return this.named(
        start +
          (picture === undefined
            ? formulaCell(content.formula, value, block, true)
            : pictureCell(picture, content.formula, block, true)),
      );
    }
    if (picture !== undefined) {
      return this.named(start + pictureCell(picture));
    }
    if (value.type === 'empty') {
      return this.named(`${start}/>`);
    }
    if (value.type === 'string' && content.kind === 'value') {
      return this.named(`${start} t="inlineStr"><is>${content.rich ?? textElement(value.value)}</is></c>`);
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
      richInline: false,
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
        scan.skipElement();
        cell.inline ||= name === 'is';
        cell.richInline ||= name === 'is' && /<(?:[^\s/>:]+:)?r[\s>]/.test(this.src.slice(from, scan.to));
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

  /** What the file stores for the cell, as the app has it; undefined when that is nothing, or a text kept elsewhere. */
  private storedValue({ type, value, inline, format }: CellSpan): FormulaValue | undefined {
    const { showsDay } = this.patch;
    const own =
      value && !inline && type !== 's' ? scalarValue(type, value.text, showsDay !== undefined) : null;
    return own?.type === 'number' && showsDay?.(Number(format) || 0)
      ? { type: 'number', value: serialFrom1904(own.value) }
      : (own ?? undefined);
  }

  /** The app's `value` as the file has it in a cell with `format`. */
  private inFile(value: FormulaValue, format: string | null): FormulaValue {
    return value.type === 'number' && this.patch.showsDay?.(Number(format) || 0)
      ? { type: 'number', value: serialIn1904(value.value) }
      : value;
  }

  /** The number in a cell that is another one in the file now that its format shows the day, or no longer does. */
  private recounted(cell: CellSpan, format: string | null): FormulaValue | null {
    const { showsDay } = this.patch;
    const isSame = !showsDay || showsDay(Number(cell.format) || 0) === showsDay(Number(format) || 0);
    const value = isSame ? undefined : this.storedValue(cell);
    return value?.type === 'number' ? value : null;
  }

  private edit(cell: CellSpan, { change, content, retext }: CellEdit): void {
    const format = this.formatWith(cell.format, change);
    const make = content ?? (retext && this.isRich(cell) ? retext : undefined);
    if (make) {
      this.write(cell, format, make(Number(format) || 0));
    } else {
      this.keep(cell, format);
    }
  }

  private isRich({ type, value, richInline }: CellSpan): boolean {
    return richInline || (type === 's' && value !== null && this.patch.isRich(Number(value.text)));
  }

  private write(cell: CellSpan, format: string | null, content: CellWrite): void {
    const { row, col, formula } = cell;
    if (content.kind === 'refilled') {
      if (formula) {
        const tag = this.src.slice(formula.from, formula.tagTo);
        this.splice(formula.from, formula.tagTo, withAttr(tag, 'ref', areaLabel(content.block)));
      }
      this.retag(cell, format, formula ? content.value : null);
      return;
    }
    const { value } = content;
    const stored = this.storedValue(cell);
    if (!stored || !sameValue(value, stored)) {
      this.patch.onValue?.(row, col);
    }
    if (content.kind !== 'formula' && !formula) {
      const blank = !cell.value && !cell.inline;
      if (value.type === 'empty' ? blank : content.kind === 'filled' && stored && sameValue(value, stored)) {
        this.retag(cell, format, null);
        return;
      }
    }
    if (formula?.kind === 'shared' && formula.group !== null && formula.text !== '') {
      this.orphans.set(formula.group, { row, col, text: formula.text, cells: [] });
    }
    this.formulasMoved ||= (formula !== null) !== (content.kind === 'formula');
    this.splice(cell.from, cell.to, this.cellText(row, col, format, content));
  }

  /** A cell whose content is not written: its formula may come to something else, or have lost the one it shares. */
  private keep(cell: CellSpan, format: string | null): void {
    const { row, col, formula } = cell;
    if (formula?.kind === 'shared' && formula.group !== null) {
      this.orphans.get(formula.group)?.cells.push({ row, col, formula });
    }
    let result: FormulaValue | null = null;
    if (formula && this.staleHere.some((area) => area.left <= col && col <= area.right)) {
      const value = this.patch.resultAt(row, col);
      const stored = this.storedValue(cell);
      result = value && !(stored && sameValue(value, stored)) ? value : null;
    }
    this.retag(cell, format, result);
  }

  /** Give a cell another format, and one with a formula `changed` for its stored result unless that is null. */
  private retag(cell: CellSpan, format: string | null, changed: FormulaValue | null): void {
    const { from, tagTo, formula, value } = cell;
    const own = changed ?? this.recounted(cell, format);
    const result = own && this.inFile(own, format);
    if (format === cell.format && !result) {
      return;
    }
    const tag = this.src.slice(from, tagTo);
    let newTag = format === cell.format ? tag : withAttr(tag, 's', Number(format) || undefined);
    if (result) {
      const picture = this.patch.pictureNumber(result);
      const stored = picture === undefined ? result : PICTURE;
      this.patch.onValue?.(cell.row, cell.col);
      newTag = withAttr(withAttr(newTag, 't', typeOf(stored)), 'vm', picture?.toString());
      const at = value ?? { from: formula!.to, to: formula!.to };
      this.splice(at.from, at.to, this.named(cached(stored)));
    }
    if (newTag !== tag) {
      this.splice(from, tagTo, newTag);
    }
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

const BLANK: CellWrite = { kind: 'value', value: { type: 'empty' } };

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
