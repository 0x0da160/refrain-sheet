// SPDX-License-Identifier: MIT
/**
 * The function registry: the single source of truth for every worksheet
 * function.
 *
 * One {@link FunctionDef} per function drives *all* of:
 *
 * - which names the parser accepts (anything else is `#NAME?`),
 * - argument-count validation,
 * - evaluation,
 * - the autocomplete popup,
 * - the offline help dialog's function table,
 * - the localized description key (`formula.fn.<NAME>` in `en.json` / `ja.json`).
 *
 * A function therefore cannot be implemented without being documented, or
 * documented without being implemented — `tests/app/formula-help.test.ts` asserts
 * exactly that, and the i18n parity test asserts both locales describe every
 * entry.
 *
 * ## Evaluation contract
 *
 * A function receives {@link FnArg} accessors, never pre-computed values. The
 * accessors are lazy and memoized, which is what lets `IF` and `IFERROR` skip
 * the branch they do not need — evaluating an unused branch could raise an
 * error the formula is specifically written to avoid.
 *
 * A function returns either a single {@link FormulaValue} or a
 * {@link ValueGrid}. Returning a grid makes the formula a **dynamic array**:
 * the workbook spills it across the worksheet (see `spill.ts`).
 *
 * Nothing here uses `eval`, `new Function`, the network, or the DOM, and a
 * regular expression from a formula runs through `SafePattern` alone.
 */

import type { FunctionCategory, FunctionDef } from './contract';
import { AGGREGATE_FUNCTIONS } from './aggregate';
import { ARITHMETIC_FUNCTIONS } from './arithmetic';
import { CALENDAR_FUNCTIONS } from './calendar';
import { CHARACTER_FUNCTIONS } from './characters';
import { CHOOSING_FUNCTIONS } from './choosing';
import { DISTRIBUTION_FUNCTIONS } from './distribution';
import { FINANCIAL_FUNCTIONS } from './financial';
import { FINDING_FUNCTIONS } from './finding';
import { FORECASTING_FUNCTIONS } from './forecasting';
import { GROUPING_FUNCTIONS } from './grouping';
import { INDEXING_FUNCTIONS } from './indexing';
import { INFORMATION_FUNCTIONS } from './information';
import { RANDOM_FUNCTIONS } from './random';
import { REFERENCE_FUNCTIONS } from './references';
import { RESHAPE_FUNCTIONS } from './reshape';
import { ROUNDING_FUNCTIONS } from './rounding';
import { LOGICAL_FUNCTIONS } from './logical';
import { MATH_FUNCTIONS } from './math';
import { LOOKUP_FUNCTIONS } from './lookup';
import { TEXT_FUNCTIONS } from './strings';
import { DATE_FUNCTIONS } from './dates';
import { STATISTICS_FUNCTIONS } from './statistics';
import { ARRAY_FUNCTIONS } from './arrays';
import { SUBTOTAL_FUNCTIONS } from './subtotal';
import { WORKDAY_FUNCTIONS } from './workdays';
import { CELL_FUNCTIONS } from './cells';
import { CHANCE_FUNCTIONS } from './chances';
import { COMPLEX_FUNCTIONS } from './complex';
import { COUPON_FUNCTIONS } from './coupons';
import { DATABASE_FUNCTIONS } from './database';
import { DEPRECIATION_FUNCTIONS } from './depreciation';
import { ENGINEERING_FUNCTIONS } from './engineering';
import { INTEREST_FUNCTIONS } from './interest';
import { LAMBDA_FUNCTIONS } from './lambdas';
import { MATRIX_FUNCTIONS } from './matrix';
import { NUMERAL_FUNCTIONS } from './numerals';
import { PATTERN_FUNCTIONS } from './patterns';
import { PROBABILITY_FUNCTIONS } from './probability';
import { REGRESSION_FUNCTIONS } from './regression';
import { SECURITY_FUNCTIONS } from './securities';
import { TRIGONOMETRY_FUNCTIONS } from './trigonometry';
import { WORDING_FUNCTIONS } from './wording';
import { XML_FUNCTIONS } from './xml';
import { olderNames } from './older-names';

export {
  type Area,
  type Areas,
  type FnArg,
  type FnContext,
  type FnResult,
  type FormulaBook,
  type FormulaCell,
  type FunctionCategory,
  type FunctionDef,
  type GridResult,
  isGrid,
  type LambdaValue,
  type Leaving,
  type RefArea,
} from './contract';

// ---------------------------------------------------------------------------
// The registry
// ---------------------------------------------------------------------------

/** Every definition, in the order the groups register them. */
const NEWER: readonly FunctionDef[] = [
  ...AGGREGATE_FUNCTIONS,
  ...SUBTOTAL_FUNCTIONS,
  ...CHOOSING_FUNCTIONS,
  ...LOGICAL_FUNCTIONS,
  ...INFORMATION_FUNCTIONS,
  ...MATH_FUNCTIONS,
  ...ROUNDING_FUNCTIONS,
  ...ARITHMETIC_FUNCTIONS,
  ...RANDOM_FUNCTIONS,
  ...LOOKUP_FUNCTIONS,
  ...INDEXING_FUNCTIONS,
  ...REFERENCE_FUNCTIONS,
  ...TEXT_FUNCTIONS,
  ...FINDING_FUNCTIONS,
  ...CHARACTER_FUNCTIONS,
  ...DATE_FUNCTIONS,
  ...CALENDAR_FUNCTIONS,
  ...WORKDAY_FUNCTIONS,
  ...STATISTICS_FUNCTIONS,
  ...DISTRIBUTION_FUNCTIONS,
  ...FINANCIAL_FUNCTIONS,
  ...ARRAY_FUNCTIONS,
  ...RESHAPE_FUNCTIONS,
  ...LAMBDA_FUNCTIONS,
  ...CELL_FUNCTIONS,
  ...TRIGONOMETRY_FUNCTIONS,
  ...MATRIX_FUNCTIONS,
  ...NUMERAL_FUNCTIONS,
  ...ENGINEERING_FUNCTIONS,
  ...COMPLEX_FUNCTIONS,
  ...PATTERN_FUNCTIONS,
  ...FORECASTING_FUNCTIONS,
  ...GROUPING_FUNCTIONS,
  ...PROBABILITY_FUNCTIONS,
  ...CHANCE_FUNCTIONS,
  ...REGRESSION_FUNCTIONS,
  ...INTEREST_FUNCTIONS,
  ...DEPRECIATION_FUNCTIONS,
  ...COUPON_FUNCTIONS,
  ...SECURITY_FUNCTIONS,
  ...DATABASE_FUNCTIONS,
  ...WORDING_FUNCTIONS,
  ...XML_FUNCTIONS,
];
const DEFS: readonly FunctionDef[] = [...NEWER, ...olderNames(NEWER)];

// ---------------------------------------------------------------------------
// Registry access
// ---------------------------------------------------------------------------

const BY_NAME = new Map<string, FunctionDef>();
for (const entry of DEFS) {
  BY_NAME.set(entry.name, entry);
}

/** Every function definition, sorted by name for stable help/autocomplete output. */
const FUNCTION_DEFS: readonly FunctionDef[] = DEFS.slice().sort((a, b) =>
  a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
);

/** Every supported function name, sorted. */
export const SUPPORTED_FUNCTIONS: readonly string[] = FUNCTION_DEFS.map((f) => f.name);

/** Look up a function by its already-upper-cased name. */
export function lookupFunction(name: string): FunctionDef | null {
  return BY_NAME.get(name) ?? null;
}

/** The display metadata the help dialog and autocomplete read. */
export interface FunctionInfo {
  name: string;
  signature: string;
  example: string;
  category: FunctionCategory;
  volatile?: boolean;
  dynamic?: boolean;
  olderNameOf?: string;
}

/**
 * Display metadata for every function. Kept as a separate, plain-data view so
 * the UI layer never holds a reference to an implementation closure.
 */
export const FUNCTION_INFOS: readonly FunctionInfo[] = FUNCTION_DEFS.map((entry) => ({
  name: entry.name,
  signature: entry.signature,
  example: entry.example,
  category: entry.category,
  ...(entry.volatile === true ? { volatile: true } : {}),
  ...(entry.dynamic === true ? { dynamic: true } : {}),
  ...(entry.olderNameOf === undefined ? {} : { olderNameOf: entry.olderNameOf }),
}));

/** Names of the functions marked volatile, for documentation and tests. */
export const VOLATILE_FUNCTIONS: readonly string[] = FUNCTION_DEFS.filter((f) => f.volatile).map(
  (f) => f.name,
);
