// SPDX-License-Identifier: MIT
/**
 * The changed cells of a workbook written into its `.xlsx` file: first
 * planned, worksheet by worksheet, so the user can be told what will not come
 * out as the app shows it, and then written.
 */
import { EMPTY_VALUE, type FormulaValue, isFormula, literalToValue } from '../../formula';
import { sliceTimer } from '../../scheduler';
import { dateTextSerial } from '../../workbook/cell-number-format';
import { type CellRect, formulaCellsReading } from '../../workbook/recalc-dependents';
import type { RsfDocument } from '../../workbook/rsf-document';
import type { Worksheet } from '../../workbook/worksheet';
import { type Area, clipArea, LAST_ROW } from './area';
import { arrayBlock } from './array-block';
import { literalFormulaValue } from './cell-input';
import { type CellMap, setCell } from './edit-collect';
import { formulaAt, StoredFormulas } from './formula-copies';
import { STORED_ERRORS } from './formula-write';
import { LossLog, XLSX_IMPORT_LOSSES, type XlsxEditLossKind } from './losses';
import type { ReadNumberFormat } from './number-format';
import { XlsxPackage } from './package';
import { MAX_CELL_TEXT } from './sheet-frame';
import { type ArrayRange, contains, overlaps, readLayout, type SheetLayout } from './sheet-layout';
import { type CellWrite, patchSheetPart } from './sheet-patch';
import { MAX_COL_INDEX } from './sheet-read';
import { readStyles } from './styles-read';
import { recalculatedOnOpening, removePart } from './workbook-patch';
import { type Book, readBook } from './workbook-read';
import { patchZip } from './zip-patch';

type Write = (format: number) => CellWrite;

/**
 * Formulas the file could not be given, so that it has their results only, by
 * worksheet id. The results are written again with every save.
 */
export type HeldCells = Map<string, CellMap<string>>;

/** A worksheet that changes: its part as the file has it, and what is to be written into it. */
interface SheetPlan {
  sheet: Worksheet;
  path: string;
  xml: string;
  layout: SheetLayout;
  writes: CellMap<Write>;
  /** Where formulas may come to something else now. */
  stale: Area[];
  formulas: StoredFormulas;
}

/** Changed ranges followed one by one; past this every formula is looked at instead. */
const MAX_TRACED = 2000;
const TRACE_BUDGET = 2_000_000;

/** Every cell the format has. */
const WHOLE: Area = { top: 0, left: 0, bottom: LAST_ROW, right: MAX_COL_INDEX };

export class EditWriter {
  /** The formulas the file only gets the results of. */
  readonly held: HeldCells = new Map();
  private readonly plans = new Map<Worksheet, SheetPlan>();
  /** The number format of each of the file's cell formats. */
  private readonly numbers: readonly ReadNumberFormat[];
  private readonly pause = sliceTimer();
  private readonly fileNames: ReadonlyMap<string, string>;

  private constructor(
    private readonly bytes: Uint8Array,
    private readonly pack: XlsxPackage,
    private readonly book: Book,
    private readonly doc: RsfDocument,
    private readonly losses: LossLog<XlsxEditLossKind>,
    /** Whether the file has formulas, or gets one. */
    private readonly hasFormulas: boolean,
    private readonly heldBefore: HeldCells,
  ) {
    const styles = pack.partOfType(book.path, 'styles') ?? 'xl/styles.xml';
    const { formats } = readStyles(pack.xml(styles), null, doc.displayLanguage);
    this.numbers = formats.map((format) => format.number);
    this.fileNames = new Map(
      doc.sheets.map((sheet, i) => [sheet.name.trim().toLowerCase(), book.sheets[i].fileName]),
    );
  }

  static open(
    bytes: Uint8Array,
    doc: RsfDocument,
    losses: LossLog<XlsxEditLossKind>,
    hasFormulas: boolean,
    held: HeldCells,
  ): EditWriter | null {
    const pack = XlsxPackage.open(bytes);
    const book = pack && readBook(pack, new LossLog(XLSX_IMPORT_LOSSES));
    return pack && book && typeof book !== 'string' && book.sheets.length === doc.sheets.length
      ? new EditWriter(bytes, pack, book, doc, losses, hasFormulas, held)
      : null;
  }

  // ----- Planning -----

  /** Work out what is written; false when a part of the file cannot be read as text. */
  async plan(edits: ReadonlyMap<Worksheet, CellMap<string>>): Promise<boolean> {
    for (const [sheet, cells] of edits) {
      const plan = await this.planOf(sheet);
      if (!plan) {
        return false;
      }
      for (const [row, line] of cells) {
        await this.pause();
        this.planRow(plan, row, line, cells);
      }
      this.clearArrays(plan, cells);
    }
    return this.planResults(edits);
  }

  private async planOf(sheet: Worksheet): Promise<SheetPlan | null> {
    const known = this.plans.get(sheet);
    if (known) {
      return known;
    }
    const { path } = this.book.sheets[this.doc.sheets.indexOf(sheet)];
    await this.pause();
    const xml = this.pack.source(path);
    if (xml === null) {
      return null;
    }
    const plan: SheetPlan = {
      sheet,
      path,
      xml,
      layout: readLayout(this.pack, path, xml),
      writes: new Map(),
      stale: [],
      formulas: new StoredFormulas(sheet, (name) => this.fileNames.get(name.trim().toLowerCase()) ?? null),
    };
    this.plans.set(sheet, plan);
    return plan;
  }

  /** Plan the changed cells of one row; `cells` are all of the worksheet's. */
  private planRow(
    plan: SheetPlan,
    row: number,
    line: ReadonlyMap<number, string>,
    cells: CellMap<string>,
  ): void {
    const { sheet, layout } = plan;
    const lose = (kind: XlsxEditLossKind, col: number): void => this.losses.add(kind, sheet.name, row, col);
    const here = (areas: readonly Area[]): Area[] => areas.filter((a) => a.top <= row && row <= a.bottom);
    const [heads, pivots, merged] = [layout.tableHeads, layout.pivots, layout.merged].map(here);
    // An array whose own cell is changed is gone; a part of any other is not the user's to change.
    const arrays = here(
      layout.arrays
        .filter(({ kind, area }) => kind === 'dataTable' || !cells.get(area.top)?.has(area.left))
        .map(({ area }) => area),
    );
    for (const [col, input] of line) {
      const inside = (areas: readonly Area[]): boolean => areas.some((area) => contains(area, row, col));
      if (row > LAST_ROW || col > MAX_COL_INDEX) {
        lose('outside', col);
      } else if (inside(arrays)) {
        lose('arrayPart', col);
      } else if (inside(heads)) {
        lose('tableHeader', col);
      } else if (inside(pivots)) {
        lose('pivotTable', col);
      } else {
        const hides = merged.some((a) => contains(a, row, col) && (a.top !== row || a.left !== col));
        if (hides && input !== '') {
          lose('merged', col);
        }
        setCell(plan.writes, row, col, this.contentOf(plan, row, col, input));
      }
    }
  }

  /** What the cell is to hold now that `input` is in it. */
  private contentOf(plan: SheetPlan, row: number, col: number, input: string): Write {
    const { doc } = this;
    const { sheet } = plan;
    if (input === '') {
      return this.filled(sheet, row, col);
    }
    if (!isFormula(input)) {
      return this.typed(sheet, row, col, input);
    }
    const literal = literalFormulaValue(input);
    if (literal) {
      return () => ({ kind: 'value', value: literal });
    }
    const value = this.cut(doc.evaluateInSheet(sheet, row, col));
    const stored = plan.formulas.at(row, col, input);
    if (stored === null) {
      return this.resultOnly(sheet, row, col, input, value);
    }
    const formula = formulaAt(stored, row);
    const block = arrayBlock(doc, sheet, row, col, () => formula);
    if (block && (block.bottom > row || block.right > col)) {
      if (!this.canFill(plan.layout, block)) {
        return this.resultOnly(sheet, row, col, input, value);
      }
      this.fill(plan, block);
    }
    return () => ({ kind: 'formula', formula, value, block });
  }

  /** The result of a formula the file cannot be given, which is news only the first time. */
  private resultOnly(sheet: Worksheet, row: number, col: number, input: string, value: FormulaValue): Write {
    if (this.heldBefore.get(sheet.id)?.get(row)?.get(col) !== input) {
      this.losses.add('formula', sheet.name, row, col);
    }
    const cells = this.held.get(sheet.id) ?? new Map<number, Map<number, string>>();
    setCell(cells, row, col, input);
    this.held.set(sheet.id, cells);
    return () => ({ kind: 'value', value });
  }

  /** Text as it was typed: a number when the app reads it as one, by the cell's format in the file. */
  private typed(sheet: Worksheet, row: number, col: number, input: string): Write {
    const read = literalToValue(input);
    const value = this.cut(read);
    if (value !== read) {
      this.losses.add('longText', sheet.name, row, col);
    }
    return (format) => {
      const number = this.numbers[format];
      if (number?.isText) {
        return { kind: 'value', value: this.cut({ type: 'string', value: input }) };
      }
      const serial = value.type === 'string' && number?.isDate ? dateTextSerial(value.value) : null;
      return { kind: 'value', value: serial === null ? value : { type: 'number', value: serial } };
    };
  }

  /** The value an array formula gives a cell with no input of its own, blank when none does. */
  private filled(sheet: Worksheet, row: number, col: number): Write {
    const value = this.doc.hasSpills(sheet.id)
      ? this.cut(this.doc.evaluateInSheet(sheet, row, col))
      : EMPTY_VALUE;
    return () => ({ kind: 'filled', value });
  }

  /** `value` no longer than a cell of the format can hold. */
  private cut(value: FormulaValue): FormulaValue {
    return value.type === 'string' && value.value.length > MAX_CELL_TEXT
      ? { type: 'string', value: value.value.slice(0, MAX_CELL_TEXT) }
      : value;
  }

  /** Whether the format allows an array over `block`: not over a table, merged cells, or another array. */
  private canFill({ tables, merged, pivots, arrays }: SheetLayout, block: Area): boolean {
    const others = arrays.flatMap(({ area }) =>
      area.top === block.top && area.left === block.left ? [] : [area],
    );
    return (
      block.bottom <= LAST_ROW &&
      block.right <= MAX_COL_INDEX &&
      ![...tables, ...merged, ...pivots, ...others].some((area) => overlaps(area, block))
    );
  }

  /** Have the cells of `area` that hold nothing of their own store what the array there gives them. */
  private fill({ sheet, writes }: SheetPlan, area: Area): void {
    const within = clipArea(area, sheet.rowCount, sheet.columnCount);
    for (let row = within?.top ?? 0; within && row <= within.bottom; row++) {
      for (let col = within.left; col <= within.right; col++) {
        const own = (row === area.top && col === area.left) || sheet.getValue(row, col) !== '';
        if (!own && !writes.get(row)?.has(col)) {
          setCell(writes, row, col, this.filled(sheet, row, col));
        }
      }
    }
  }

  /** The other cells of arrays whose own cell was changed no longer hold their part of the result. */
  private clearArrays(plan: SheetPlan, cells: CellMap<string>): void {
    for (const { kind, area } of plan.layout.arrays) {
      if (kind === 'array' && cells.get(area.top)?.has(area.left)) {
        this.fill(plan, area);
      }
    }
  }

  // ----- Results -----

  /** Find the formulas that read what is written, and the arrays among them. */
  private async planResults(edits: ReadonlyMap<Worksheet, CellMap<string>>): Promise<boolean> {
    for (const { sheet, ...area } of this.formulasReached(edits)) {
      const plan = await this.planOf(sheet);
      if (!plan) {
        return false;
      }
      plan.stale.push(area);
    }
    for (const plan of this.plans.values()) {
      for (const array of plan.layout.arrays) {
        await this.pause();
        this.planArray(plan, array);
      }
    }
    return true;
  }

  private formulasReached(edits: ReadonlyMap<Worksheet, CellMap<string>>): CellRect[] {
    const { doc } = this;
    const traced = !doc.sheets.some((sheet) => doc.hasSpills(sheet.id) || sheet.formulas.hasStrays);
    const changed = traced ? changedRects(edits) : null;
    const reached =
      changed && formulaCellsReading(changed, doc.sheets, (name) => doc.sheetByName(name), TRACE_BUDGET);
    return (
      reached ?? doc.sheets.flatMap((sheet) => (sheet.countFormulaCells() > 0 ? [{ sheet, ...WHOLE }] : []))
    );
  }

  /** The result of the formula at a cell, or null when the app does not have one the file could store. */
  private resultAt(sheet: Worksheet, row: number, col: number): FormulaValue | null {
    if (!sheet.contains(row, col) || !isFormula(sheet.getValue(row, col))) {
      return null;
    }
    const value = this.cut(this.doc.evaluateInSheet(sheet, row, col));
    return value.type === 'error' && (value.code === '#NAME?' || value.code in STORED_ERRORS) ? null : value;
  }

  /** An array of the file whose formula may come to another result: the cells it fills change with it. */
  private planArray(plan: SheetPlan, { kind, area, dynamic }: ArrayRange): void {
    const { sheet, layout, writes, stale } = plan;
    const { top, left } = area;
    if (kind !== 'array' || writes.get(top)?.has(left) || !stale.some((a) => contains(a, top, left))) {
      return;
    }
    const value = this.resultAt(sheet, top, left);
    if (!value) {
      return;
    }
    const spill = this.doc.spillAnchorAt(sheet.id, top, left);
    const own = spill?.row === top && spill.col === left;
    const block: Area = {
      top,
      left,
      bottom: own ? spill.bottom : top,
      right: own ? spill.right : left,
    };
    const resized = block.bottom !== area.bottom || block.right !== area.right;
    if (resized && dynamic && this.canFill(layout, block)) {
      setCell(writes, top, left, () => ({ kind: 'refilled', value, block }));
      this.fill(plan, area);
      this.fill(plan, block);
    } else {
      // An array of a fixed size keeps it, whatever the app shows.
      const { bottom, right } = area;
      this.fill(plan, {
        top,
        left,
        bottom: Math.min(bottom, block.bottom),
        right: Math.min(right, block.right),
      });
    }
  }

  // ----- Writing -----

  /** The file with everything planned written into it, or null when it is not the file it seemed. */
  async write(): Promise<Uint8Array | null> {
    const parts = new Map<string, Uint8Array | null>();
    let formulasMoved = false;
    for (const { sheet, path, xml, writes, stale } of this.plans.values()) {
      const patched = await patchSheetPart(xml, {
        cells: writes,
        stale,
        resultAt: (row, col) => this.resultAt(sheet, row, col),
      });
      if (!patched) {
        return null;
      }
      formulasMoved ||= patched.formulasMoved;
      if (patched.bytes) {
        parts.set(path.toLowerCase(), patched.bytes);
      }
    }
    if (parts.size === 0) {
      return this.bytes;
    }
    if (this.hasFormulas) {
      const book = this.pack.source(this.book.path);
      const changed = book && recalculatedOnOpening(book);
      if (!changed) {
        return null;
      }
      parts.set(this.book.path.toLowerCase(), new TextEncoder().encode(changed));
    }
    // The list of formula cells has to be exact, and is made again when it is missing.
    if (formulasMoved && !removePart(this.pack, this.book.path, 'calcchain', parts)) {
      return null;
    }
    return patchZip(this.bytes, parts);
  }
}

/** The changed cells as rectangles, or null when they are too many to follow one by one. */
function changedRects(edits: ReadonlyMap<Worksheet, CellMap<string>>): CellRect[] | null {
  const rects: CellRect[] = [];
  for (const [sheet, cells] of edits) {
    /** The last rectangle over each span of columns, which the next row may go on. */
    const open = new Map<string, CellRect>();
    for (const [row, line] of [...cells].sort((a, b) => a[0] - b[0])) {
      const cols = [...line.keys()].sort((a, b) => a - b);
      for (let i = 0; i < cols.length; i++) {
        const left = cols[i];
        while (cols[i + 1] === cols[i] + 1) i += 1;
        const key = `${left}:${cols[i]}`;
        const above = open.get(key);
        if (above?.bottom === row - 1) {
          above.bottom = row;
        } else {
          const rect = { sheet, top: row, bottom: row, left, right: cols[i] };
          open.set(key, rect);
          rects.push(rect);
        }
      }
      if (rects.length > MAX_TRACED) {
        return null;
      }
    }
  }
  return rects;
}
