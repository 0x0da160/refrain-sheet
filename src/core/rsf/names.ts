// SPDX-License-Identifier: MIT
/**
 * The file's `names` key in `.rsf` (knowledge/formats/rsf/json-document.md):
 * the defined names formulas use, `{ "name": "Sales", "formula":
 * "=Data!$B$2:$B$90" }`, with `sheet` (a worksheet's id) for the own name of
 * one worksheet, a `comment`, and `hidden`. Like every key in the codec, a
 * known key with the wrong shape fails the whole file.
 */
import { isFormula, MAX_FORMULA_LENGTH } from '../formula';
import { isNameText } from '../formula/names';
import { MAX_NAME_COMMENT, MAX_NAMES, nameKeyOn, type WorkbookName } from '../workbook/names';

/** The file's defined names; absent or empty when it has none. */
export interface RsfNameList {
  names?: readonly WorkbookName[];
}

type Fail = (reason?: 'too-large') => never;

/**
 * The document version of a file with defined names: to a reader that does not
 * know them, every formula that uses one would be `#NAME?`.
 */
export const NAMES_VERSION = 4;

interface NameJson {
  [key: string]: string | true;
}

/** The file's `names` key, left out when it has none. */
export function namesToJson({ names = [] }: RsfNameList): { names?: NameJson[] } {
  if (names.length === 0) {
    return {};
  }
  return {
    names: names.slice(0, MAX_NAMES).map(({ name, formula, sheetId, comment, hidden }) => ({
      name,
      formula,
      ...(sheetId === null ? {} : { sheet: sheetId }),
      ...(comment ? { comment } : {}),
      ...(hidden ? { hidden: true as const } : {}),
    })),
  };
}

/** Reads the file's `names`: each well-formed, of a worksheet of the file where it names one, and none twice. */
export function namesFromJson(
  value: unknown,
  sheets: ReadonlyArray<{ id: string }>,
  fail: Fail,
): RsfNameList {
  if (value === undefined) {
    return {};
  }
  if (!Array.isArray(value)) {
    return fail();
  }
  if (value.length > MAX_NAMES) {
    return fail('too-large');
  }
  const ids = new Set(sheets.map(({ id }) => id));
  const names = value.map((raw: unknown): WorkbookName => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      return fail();
    }
    const { name, formula, sheet, comment, hidden } = raw as { [key: string]: unknown };
    if (
      typeof name !== 'string' ||
      !isNameText(name) ||
      typeof formula !== 'string' ||
      !isFormula(formula) ||
      formula.length > MAX_FORMULA_LENGTH ||
      (sheet !== undefined && (typeof sheet !== 'string' || !ids.has(sheet))) ||
      (comment !== undefined && (typeof comment !== 'string' || comment.length > MAX_NAME_COMMENT)) ||
      (hidden !== undefined && typeof hidden !== 'boolean')
    ) {
      return fail();
    }
    return {
      name,
      formula,
      sheetId: sheet ?? null,
      ...(comment ? { comment } : {}),
      ...(hidden ? { hidden } : {}),
    };
  });
  if (new Set(names.map(({ name, sheetId }) => nameKeyOn(name, sheetId))).size < names.length) {
    return fail();
  }
  return names.length > 0 ? { names } : {};
}
