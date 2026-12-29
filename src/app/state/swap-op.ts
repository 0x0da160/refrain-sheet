// SPDX-License-Identifier: MIT
import type { RsfDocument } from '../../core/rsf/document';
import type { Operation } from '../../core/workbook/history';
import { mergeSplitBySort } from '../../core/workbook/merged-cells';

/**
 * Apply an operation that swaps the workbook's defined names, or one of a worksheet's whole saved settings —
 * its filter, data-validation rules, conditional formats, sparklines, objects, print
 * area, merged cells, links, tables, blocks of pivot tables or hidden rows and columns — to its `before` or `after` value.
 */
export function applySwapOp(
  doc: RsfDocument,
  op: Extract<
    Operation,
    {
      type:
        | 'filter'
        | 'validations'
        | 'conditionalFormats'
        | 'sparklines'
        | 'objects'
        | 'printArea'
        | 'pageSetup'
        | 'merges'
        | 'links'
        | 'tables'
        | 'pivotBlocks'
        | 'hiddenLines'
        | 'lineGroups'
        | 'names';
    }
  >,
  direction: 'before' | 'after',
): void {
  const pick = <T>(swap: { before: T; after: T }): T => (direction === 'after' ? swap.after : swap.before);
  switch (op.type) {
    case 'names':
      doc.setNames(pick(op));
      return;
    case 'filter':
      doc.setFilterStateOn(op.sheetId, pick(op));
      return;
    case 'validations':
      doc.setValidationsOn(op.sheetId, pick(op));
      return;
    case 'conditionalFormats':
      doc.setConditionalFormatsOn(op.sheetId, pick(op));
      return;
    case 'sparklines':
      doc.setSparklinesOn(op.sheetId, pick(op));
      return;
    case 'objects':
      doc.setObjectsOn(op.sheetId, pick(op));
      return;
    case 'printArea':
      doc.setPrintAreaOn(op.sheetId, pick(op));
      return;
    case 'pageSetup':
      doc.setPageSetupOn(op.sheetId, pick(op));
      return;
    case 'links':
      doc.setLinksOn(op.sheetId, pick(op));
      return;
    case 'tables':
      doc.setTablesOn(op.sheetId, pick(op));
      return;
    case 'pivotBlocks':
      doc.setPivotBlocksOn(op.sheetId, pick(op));
      return;
    case 'hiddenLines':
      doc.setHiddenLinesOn(op.sheetId, op.axis, pick(op));
      return;
    case 'lineGroups':
      doc.setLineGroupsOn(op.sheetId, op.axis, pick(op));
      return;
    case 'merges': {
      doc.setMergesOn(op.sheetId, pick(op));
      // A sorted sheet shows its rows in another order, which would take these blocks apart.
      const sheet = op.sheetId === undefined ? doc.activeSheet : doc.sheetById(op.sheetId);
      if (sheet?.sort && mergeSplitBySort(sheet.merges, sheet.sort)) {
        sheet.sort = null;
      }
      return;
    }
  }
}
