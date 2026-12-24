// SPDX-License-Identifier: MIT
/**
 * Spreadsheet filtering: the import surface of the filter modules. The
 * shapes, bounds, validation and equality are in `model.ts` (which also
 * documents what each kind of condition means), the row matcher in
 * `match.ts`, the number/date/text readers in `values.ts`, and moving a
 * filter with inserted and deleted rows and columns in `shift.ts`; the rows
 * a filter hides are kept in `filtered-rows.ts`.
 */
export {
  FILTER_DATE_OPS,
  FILTER_NUMBER_OPS,
  FILTER_RANK_OPS,
  FILTER_TEXT_OPS,
  MAX_FILTER_CONDITIONS,
  MAX_FILTER_DAYS,
  MAX_FILTER_ROWS,
  MAX_FILTER_VALUES,
  filterDataTop,
  filtersEqual,
  maxFilterSpan,
  validateFilter,
  type ColumnFilter,
  type FilterCondition,
  type FilterDateOp,
  type FilterNumberOp,
  type FilterRankOp,
  type FilterSource,
  type FilterTextOp,
  type SheetFilter,
} from './model';
export { foldFilterText, parseFilterDate, parseFilterNumber } from './values';
export { compileFilter, computeHiddenRows } from './match';
export { filteredRowsOf, setFilteredRows } from './filtered-rows';
export { filterAfterRowBlocksDeleted, shiftFilter, shiftHiddenRows } from './shift';
