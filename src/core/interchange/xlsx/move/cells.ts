// SPDX-License-Identifier: MIT
/**
 * The cells of a worksheet part once rows, columns and worksheets changed
 * places: every row and cell where it is now, and every formula naming the
 * cells it named before. Formats, texts and stored results stay as the file
 * has them.
 */
import { columnLabel } from '../../../formula';
import { sliceTimer } from '../../../scheduler';
import { type Area, areaLabel, contains, readArea } from '../area';
import { areaAfter, AxisMap, isPushedOut, pointAfter } from '../axis-steps';
import type { FileFormula } from '../file-refs';
import { areaIn, type Moves } from './xml';
import { withAttr } from '../raw-xml';
import { columnOfRef } from '../read/sheet';
import { escapeXml, numAttr, XmlScanner } from '../xml';

/** What the caller is told of on the way. */
export interface CellNews {
  /** A formula that names something other than cells, which the app may read as other cells now. */
  indirect(row: number, col: number, formula: string): void;
  /** A cell with something in it that has no place left on the worksheet. */
  pushedOut(row: number, col: number): void;
}

/** A cell with the text of a formula that other cells share. */
interface Leader {
  /** Its tag without what makes it a shared one, and the formula's text. */
  tag: string;
  text: string;
  group: string;
  /** How far it was from the cell the file has the formula in, and where it is now. */
  offset: readonly [down: number, right: number];
  row: number;
  col: number;
  /** The range around it and those that share its formula, null while there are none. */
  shared: Area | null;
}

/** A shared formula of the file. */
interface Group {
  formula: FileFormula;
  row: number;
  col: number;
  /** Whether the change reaches any of the cells that share it. */
  reached: boolean;
  /** The latest cells that others can share the formula of now. */
  leaders: Leader[];
}

type Piece = string | Leader;

/** `pieces` as one text, where no leader in them may still come to share its formula. */
const settled = (pieces: Piece[]): string | Piece[] =>
  pieces.every((piece) => typeof piece === 'string') ? pieces.join('') : pieces;

/** A row where it is now. */
interface MovedRow {
  at: number;
  level: number;
  text: string | Piece[];
}

/** The cells that may lead at one time: one where nothing came in between, more around what did. */
const MAX_LEADERS = 4;

const leaderText = ({ tag, text, group, shared }: Leader): string =>
  shared ? `${withAttrs(tag, { t: 'shared', ref: areaLabel(shared), si: group })}${text}` : `${tag}${text}`;

const withAttrs = (tag: string, values: Readonly<Record<string, string | undefined>>): string =>
  Object.entries(values).reduce((now, [name, value]) => withAttr(now, name, value), tag);

export class CellMover {
  private readonly scan: XmlScanner;
  /** The text made so far of the current row. */
  private pieces: Piece[] = [];
  /** The offset up to which the current row is made. */
  private done = 0;
  private readonly groups = new Map<string, Group>();
  private nextGroup = -1;
  private readonly placed: boolean;
  /** The column each one of the file is now, filled as they are met. */
  private readonly cols = new Map<number, number | null>();

  constructor(
    private readonly src: string,
    /** The offset of the `<sheetData>` tag. */
    from: number,
    private readonly moves: Moves,
    private readonly news: CellNews,
    /** The ranges in the file of arrays that are filled anew: only the cell with the formula keeps its result. */
    private readonly spilled: readonly Area[],
    /** The rows, by their place in the file, that a filter hid which is gone. */
    private readonly unfiltered: Area | null = null,
  ) {
    this.scan = new XmlScanner(src, from);
    const { rows, cols } = moves.steps;
    this.placed = rows.length > 0 || cols.length > 0;
    this.changed = this.placed;
  }

  /** Whether any cell is another one now. */
  changed: boolean;

  /** The offset after the element. */
  get to(): number {
    return this.scan.to;
  }

  /** The `<sheetData>` element in pieces, or null when its cells are not in order, so that no place is certain. */
  async run(): Promise<string[] | null> {
    const { scan, src, moves } = this;
    scan.next();
    const head = src.slice(scan.from, scan.to);
    if (scan.empty) {
      return [head];
    }
    const rows: MovedRow[] = [];
    const pause = sliceTimer();
    let row = -1;
    while (scan.next() && !(scan.closing && scan.name === 'sheetData')) {
      if (scan.closing || scan.name !== 'row') {
        scan.skipElement();
        continue;
      }
      await pause();
      const at = scan.attr('r');
      const index = at === null ? row + 1 : Number(at) - 1;
      if (!Number.isInteger(index) || index <= row) {
        return null;
      }
      row = index;
      const now = pointAfter(moves.steps.rows, row, 'rows');
      const level = numAttr(scan.attr('outlineLevel')) ?? 0;
      this.pieces = [];
      if (!this.moveRow(row, now)) {
        return null;
      }
      if (now !== null) {
        rows.push({ at: now, level, text: settled(this.pieces) });
      }
    }
    if (!scan.closing) {
      return null; // the part ends inside its cells
    }
    rows.sort((a, b) => a.at - b.at);
    return [head, ...this.withGrouped(rows, head), src.slice(scan.from, scan.to)];
  }

  /** The rows' text, with new rows in the middle of a group belonging to it. */
  private withGrouped(rows: readonly MovedRow[], head: string): string[] {
    const prefix = head.slice(1, head.indexOf('sheetData'));
    const out: string[] = [];
    const isNew = AxisMap.after(this.moves.steps.rows);
    rows.forEach(({ at, level, text }, i) => {
      const above = i > 0 ? rows[i - 1] : null;
      for (let row = above && level > 0 && above.level === level ? above.at + 1 : at; row < at; row++) {
        if (isNew.at(row) < 0) out.push(`<${prefix}row r="${row + 1}" outlineLevel="${level}"/>`);
      }
      out.push(
        typeof text === 'string'
          ? text
          : text.map((piece) => (typeof piece === 'string' ? piece : leaderText(piece))).join(''),
      );
    });
    return out;
  }

  /** Copy what is between the last piece and `to`. */
  private copy(to: number): void {
    if (to > this.done) {
      this.pieces.push(this.src.slice(this.done, to));
    }
    this.done = to;
  }

  /** Move the row whose opening tag the scanner is at, to `now` or away, and step past it. */
  private moveRow(row: number, now: number | null): boolean {
    const { scan, src } = this;
    const { from, to, empty } = scan;
    const pushed = now === null && isPushedOut(this.moves.steps.rows, row, 'rows');
    this.done = from;
    if (this.placed && now !== null) {
      this.pieces.push(this.rowTag(src.slice(from, to), row, now));
      this.done = to;
    }
    if (empty) {
      this.copy(to);
      return true;
    }
    const cells: Array<{ col: number; pieces: Piece[] }> = [];
    let ordered = true;
    let col = -1;
    while (scan.next() && !(scan.closing && scan.name === 'row')) {
      if (scan.closing || scan.name !== 'c') {
        scan.skipElement();
        continue;
      }
      const ref = scan.attr('r');
      const at = ref === null ? col + 1 : columnOfRef(ref);
      if (at <= col) {
        return false;
      }
      col = at;
      const right = this.columnAfter(col);
      if (!this.moves.steps.cols.length) {
        this.moveCell(row, col, now, right, pushed);
        continue;
      }
      // Cells may change their order, so each is made on its own.
      const before = this.pieces;
      this.pieces = [];
      this.done = scan.from;
      this.moveCell(row, col, now, right, pushed);
      this.copy(scan.to);
      if (right !== null) {
        ordered &&= cells.length === 0 || cells[cells.length - 1].col < right;
        cells.push({ col: right, pieces: this.pieces });
      }
      this.pieces = before;
    }
    if (this.moves.steps.cols.length > 0) {
      if (!ordered) cells.sort((a, b) => a.col - b.col);
      for (const { pieces } of cells) this.pieces.push(...pieces);
      this.done = scan.from;
    }
    this.copy(scan.to);
    return scan.closing;
  }

  private rowTag(tag: string, row: number, now: number): string {
    const placed = now === row && attrIs(tag, 'r', String(row + 1)) ? tag : withAttr(tag, 'r', now + 1);
    const { unfiltered, moves } = this;
    const shown =
      unfiltered && unfiltered.top <= row && row <= unfiltered.bottom
        ? withAttr(placed, 'hidden', undefined)
        : placed;
    // The columns it names are optional.
    return moves.steps.cols.length > 0 ? withAttr(shown, 'spans', undefined) : shown;
  }

  private columnAfter(col: number): number | null {
    let now = this.cols.get(col);
    if (now === undefined) {
      now = pointAfter(this.moves.steps.cols, col, 'cols');
      this.cols.set(col, now);
    }
    return now;
  }

  // ----- Cells -----

  /** Move the cell whose opening tag the scanner is at; the scanner is left after it. */
  private moveCell(
    row: number,
    col: number,
    down: number | null,
    right: number | null,
    pushed: boolean,
  ): void {
    const { scan } = this;
    if (down !== null && right !== null) {
      const array = this.spilledAt(row, col);
      if (array && (row > array.top || col > array.left)) {
        this.clearCell(down, right);
        return;
      }
      this.moveTag(row, col, down, right);
    }
    const lost = pushed || (right === null && isPushedOut(this.moves.steps.cols, col, 'cols'));
    if (scan.empty) {
      return;
    }
    let holds = false;
    while (scan.next() && !(scan.closing && scan.name === 'c')) {
      if (scan.closing) {
        continue;
      }
      holds ||= scan.name === 'v' || scan.name === 'f' || scan.name === 'is';
      if (scan.name === 'f') {
        this.moveFormula(row, col, down, right);
      } else {
        scan.skipElement();
      }
    }
    if (lost && holds) {
      this.news.pushedOut(row, col);
    }
  }

  /** Give the cell whose opening tag the scanner is at the reference it has now. */
  private moveTag(row: number, col: number, down: number, right: number): void {
    const { scan, src } = this;
    const { from, to } = scan;
    if (!this.placed || (down === row && right === col && scan.attr('r'))) {
      return;
    }
    this.copy(from);
    const ref = `${columnLabel(right)}${down + 1}`;
    const known = ` r="${columnLabel(col)}${row + 1}"`;
    const at = src.indexOf(known, from);
    if (at > 0 && at < to) {
      this.pieces.push(src.slice(from, at), ` r="${ref}"`, src.slice(at + known.length, to));
    } else {
      this.pieces.push(withAttr(src.slice(from, to), 'r', ref));
    }
    this.done = to;
  }

  private spilledAt(row: number, col: number): Area | undefined {
    return this.spilled.find((area) => contains(area, row, col));
  }

  /** Leave only the format of the cell whose opening tag the scanner is at, which is at `down` and `right` now. */
  private clearCell(down: number, right: number): void {
    const { scan, src } = this;
    const { from, to } = scan;
    this.copy(from);
    const r = `${columnLabel(right)}${down + 1}`;
    const tag = withAttrs(src.slice(from, to), { r, t: undefined, cm: undefined, vm: undefined });
    this.pieces.push(tag.replace(/\s*\/?>$/, '/>'));
    scan.skipElement();
    this.done = scan.to;
  }

  /** Move the formula whose opening tag the scanner is at; the scanner is left after it. */
  private moveFormula(row: number, col: number, down: number | null, right: number | null): void {
    const { scan, src, moves } = this;
    const { from, to: tagTo, empty } = scan;
    const [kind, group, ref] = [scan.attr('t'), scan.attr('si'), scan.attr('ref')];
    let text = '';
    let textTo = tagTo;
    while (!empty && scan.next()) {
      text += scan.text();
      textTo = scan.from;
      if (scan.closing && scan.name === 'f') break;
    }
    const tag = src.slice(from, tagTo);
    if (kind === 'shared' && group !== null) {
      this.moveShared(group, text, tag, row, col, down, right, from);
      return;
    }
    if (down === null || right === null) {
      return;
    }
    let newTag = tag;
    const area = kind === 'array' || kind === 'dataTable' ? readArea(ref ?? undefined) : null;
    if (area && this.placed) {
      const own = { top: down, left: right, bottom: down, right };
      const now = areaLabel(this.spilledAt(row, col) ? own : (areaAfter(moves.steps, area) ?? area));
      newTag = areaLabel(area) === now ? tag : withAttr(tag, 'ref', now);
    }
    if (kind === 'dataTable') {
      newTag = this.inputCells(newTag);
    }
    const formula = moves.formulas.read(text, moves.home, row, col);
    const now = moves.formulas.move(formula, moves.home);
    if (formula.names.length > 0) {
      this.news.indirect(down, right, now);
    }
    if (newTag !== tag || now !== text) {
      this.changed = true;
      this.copy(from);
      this.pieces.push(newTag, now === text ? src.slice(tagTo, textTo) : escapeXml(now));
      this.done = textTo;
    }
  }

  /** The cells a what-if table puts its values into. */
  private inputCells(tag: string): string {
    const { rows, cols } = this.moves.steps;
    return ['r1', 'r2'].reduce((now, name, i) => {
      const cell = areaIn(now, name);
      if (!cell) {
        return now;
      }
      const row = pointAfter(rows, cell.top, 'rows');
      const col = pointAfter(cols, cell.left, 'cols');
      return row === null || col === null
        ? withAttr(now, `del${i + 1}`, 1)
        : withAttr(now, name, `${columnLabel(col)}${row + 1}`);
    }, tag);
  }

  /** A cell of a shared formula: it still shares one where it is a copy of it, and has its own otherwise. */
  private moveShared(
    id: string,
    text: string,
    tag: string,
    row: number,
    col: number,
    down: number | null,
    right: number | null,
    from: number,
  ): void {
    const { scan, moves } = this;
    if (text !== '') {
      const formula = moves.formulas.read(text, moves.home, row, col);
      const reached = this.placed || formula.text !== text || moves.formulas.reaches(formula, moves.home);
      this.groups.set(id, { formula, row, col, reached, leaders: [] });
    }
    const group = this.groups.get(id);
    if (down === null || right === null || !group) {
      return;
    }
    const { formula, leaders } = group;
    const offset = [row - group.row, col - group.col] as const;
    const move = (): string => moves.formulas.move(formula, moves.home, ...offset);
    if (formula.names.length > 0) {
      this.news.indirect(down, right, move());
    }
    if (!group.reached) {
      return;
    }
    this.changed = true;
    this.copy(from);
    this.done = scan.to;
    const plain = withAttrs(tag.replace(/\s*\/>$/, '>'), { t: undefined, ref: undefined, si: undefined });
    const end = `</${/^<([^\s/>]+)/.exec(tag)![1]}>`;
    const leader = leaders.find(
      (other) =>
        down >= other.row &&
        right >= other.col &&
        moves.formulas.staysCopy(formula, moves.home, other.offset, offset, [
          down - other.row,
          right - other.col,
        ]),
    );
    if (leader) {
      const { shared } = leader;
      leader.shared = {
        top: leader.row,
        left: leader.col,
        bottom: Math.max(shared?.bottom ?? down, down),
        right: Math.max(shared?.right ?? right, right),
      };
      this.pieces.push(`${withAttrs(plain, { t: 'shared', si: leader.group })}${end}`);
      return;
    }
    const next: Leader = {
      tag: plain,
      text: escapeXml(move()),
      group: leaders.length === 0 ? id : this.newGroup(),
      offset,
      row: down,
      col: right,
      shared: null,
    };
    this.pieces.push(next, end);
    leaders.unshift(next);
    leaders.splice(MAX_LEADERS);
  }

  /** An index no shared formula of the worksheet has. */
  private newGroup(): string {
    if (this.nextGroup < 0) {
      const used = [...this.src.matchAll(/\ssi\s*=\s*["'](\d+)["']/g)].map((match) => Number(match[1]));
      this.nextGroup = used.reduce((most, n) => Math.max(most, n + 1), 0);
    }
    return String(this.nextGroup++);
  }
}

const attrIs = (tag: string, name: string, value: string): boolean => tag.includes(` ${name}="${value}"`);
