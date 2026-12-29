// SPDX-License-Identifier: MIT
/**
 * The formulas of an imported worksheet, each translated once.
 *
 * A column of 100,000 formulas is usually one formula filled down, and
 * translating it for every row is most of the work of reading it. Here the
 * first of such a run is translated, and so is the second, which has to come
 * out as the first one's translation written for its own row; from then on
 * only the row numbers change. A formula the second one does not agree with
 * is translated cell by cell.
 */
import { shiftFormulaRefs } from '../../formula';
import { compileTemplate, type FormulaTemplate, templateSource } from '../../formula/template';
import { type FormulaScope, type FormulaTranslation, translateFormula } from './read/formula';
import { withOneCells } from './one-cell';
import type { RawFormula } from './read/sheet';

/** One formula and its copies further down the column. */
class Fill {
  /** How a copy is written: `first` until one is seen, `same` when it is the file's own text. */
  private copies: 'first' | 'same' | 'template' | 'each' = 'first';
  private template: FormulaTemplate | null = null;
  /** The row of the last copy. */
  private last: number;

  constructor(
    private readonly row: number,
    private readonly result: FormulaTranslation,
    /** The formula as the file writes it, with its `=`. */
    private readonly text: string | null = null,
  ) {
    this.last = row;
  }

  /** The copy at `row`, which the file writes as `text`; `translate` works it out on its own. */
  at(row: number, text: string | null, translate: () => FormulaTranslation): FormulaTranslation {
    const copied = this.last === row - 1;
    this.last = row;
    if (this.copies === 'same' && text !== null) {
      return { ok: true, src: text, copied };
    }
    if (this.copies === 'template') {
      const src = this.written(row);
      if (src !== null) {
        return { ok: true, src, copied };
      }
    }
    const own = translate();
    if (this.copies === 'first') {
      this.copies = this.compare(row, text, own);
    }
    return own;
  }

  private compare(row: number, text: string | null, own: FormulaTranslation): 'same' | 'template' | 'each' {
    if (!own.ok || !this.result.ok) {
      return 'each';
    }
    this.template = compileTemplate(this.result.src);
    if (!this.template.parsed.ok || this.written(row) !== own.src) {
      return 'each';
    }
    return own.src === text && this.result.src === this.text ? 'same' : 'template';
  }

  private written(row: number): string | null {
    const shift = row - this.row;
    return this.template && shift >= 0 && shift <= this.template.maxShift
      ? templateSource(this.template, shift)
      : null;
  }
}

interface SharedFormula {
  row: number;
  col: number;
  result: FormulaTranslation;
  /** Its copies, by column. */
  fills: Map<number, Fill>;
}

/** {@link translateFormula} for a formula not marked as an array formula. */
export function translatePlain(
  text: string,
  scope: FormulaScope,
  row: number,
  col: number,
): FormulaTranslation {
  const whole = translateFormula(text, scope, row, col);
  if (!whole.ok || !(whole.several || whole.src.includes(':'))) {
    return whole;
  }
  return { ...whole, src: withOneCells(whole.src, row, col, whole.named ? scope.kept : undefined) };
}

export class FormulaReader {
  private readonly shared = new Map<string, SharedFormula>();
  /** The run being read in each column. */
  private readonly columns: Fill[] = [];

  constructor(private readonly scope: FormulaScope) {}

  /** The formula of the cell at `row`, `col` as the app writes it. */
  read(formula: RawFormula, row: number, col: number): FormulaTranslation {
    const key = formula.kind === 'shared' ? formula.sharedIndex : null;
    if (key !== null && formula.text === '') {
      return this.copyOfShared(key, row, col);
    }
    const isArray = formula.kind === 'array';
    const result = (isArray ? translateFormula : translatePlain)(formula.text, this.scope, row, col);
    if (key !== null) {
      this.shared.set(key, { row, col, result, fills: new Map() });
    }
    return result;
  }

  /**
   * The ordinary formula `text` (with its `=`). `filled` says it is the last
   * one read here for its column, copied down to `row`.
   */
  readFilled(text: string, filled: boolean, row: number, col: number): FormulaTranslation {
    const translate = (): FormulaTranslation => translatePlain(text.slice(1), this.scope, row, col);
    const fill = this.columns[col];
    if (filled && fill) {
      return fill.at(row, text, translate);
    }
    const result = translate();
    this.columns[col] = new Fill(row, result, text);
    return result;
  }

  private copyOfShared(key: string, row: number, col: number): FormulaTranslation {
    const shared = this.shared.get(key);
    if (!shared) {
      return { ok: false, reason: 'unsupported' };
    }
    const { result } = shared;
    if (!result.ok) {
      return result;
    }
    const translate = (): FormulaTranslation => ({
      ok: true,
      src: shiftFormulaRefs(result.src, row - shared.row, col - shared.col),
    });
    const fill = shared.fills.get(col);
    if (fill) {
      return fill.at(row, null, translate);
    }
    const own = translate();
    shared.fills.set(col, new Fill(row, own));
    return own;
  }
}
