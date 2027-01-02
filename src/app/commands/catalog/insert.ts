// SPDX-License-Identifier: MIT
/** Insert menu: shapes, pictures and charts over the sheet, the object list and order commands, tables, and links of cells. */
import type { ShapeForm } from '../../../core/workbook/shape';
import { ARRANGEMENTS, type Arrangement } from '../../../core/workbook/object-arrange';
import type { ObjectOrder, ShapeKind } from '../objects';
import { exportableObjects, exportObjectImage, type ObjectImageFormat } from '../object-export';
import { formattingBlocked } from './format';
import { inFileWithCells } from './needs-cells';
import {
  hasCellSelection,
  hasTab,
  oncePerPress,
  sceneOf,
  withTab,
  type CommandContext,
  type CommandSpec,
} from './types';

const shape = (kind: ShapeKind, form?: ShapeForm): CommandSpec =>
  oncePerPress(
    withTab(
      (ctx, tab) => ctx.parts.objects.insert(tab, kind, form),
      (ctx, tab) => ctx.parts.objects.canInsert(tab),
    ),
  );

const order = (to: ObjectOrder): CommandSpec =>
  withTab(
    (ctx, tab) => ctx.parts.objects.order(tab, to),
    (ctx, tab) => ctx.parts.objects.canOrder(tab, to),
  );

const arrange = (how: Arrangement): CommandSpec =>
  withTab(
    (ctx, tab) => {
      const geometry = ctx.commands.objectGeometry;
      if (geometry) ctx.parts.objects.arrange(tab, how, geometry);
    },
    (ctx, tab) => ctx.parts.objects.canArrange(tab, how),
  );

const saveImage = (format: ObjectImageFormat): CommandSpec =>
  oncePerPress(
    withTab(
      (ctx, tab) => {
        const port = ctx.commands.objectImages;
        return port ? exportObjectImage(ctx.state, ctx.ui, ctx.dom, tab, format, port) : false;
      },
      (ctx, tab) => exportableObjects(ctx.state, tab).length > 0,
    ),
  );

/** A CSV file's cells can be a table once it has been converted, which running the command offers. */
const tableBlocked = (ctx: CommandContext): string | null =>
  sceneOf(ctx.tab) === 'csv' ? null : formattingBlocked(ctx);

/** `object.alignLeft`, … `object.distributeVertically`. */
const ARRANGE_COMMANDS = Object.fromEntries(
  ARRANGEMENTS.map((how) => [`object.${how}`, arrange(how)]),
) as Record<`object.${Arrangement}`, CommandSpec>;

export const INSERT_COMMANDS = {
  'insert.rectangle': shape('rect'),
  'insert.ellipse': shape('ellipse'),
  // The rest of the forms are in the new shape's settings, which open beside the sheet.
  'insert.roundedRectangle': shape('rect', 'roundRect'),
  'insert.blockArrow': shape('rect', 'rightArrow'),
  'insert.balloon': shape('rect', 'wedgeRoundRectCallout'),
  'insert.line': shape('line'),
  'insert.arrow': shape('arrow'),
  'insert.textBox': shape('text'),
  'insert.image': oncePerPress(
    withTab(
      async (ctx, tab) => {
        const image = await ctx.parts.objects.pickImage(ctx.dom);
        if (image) {
          await ctx.parts.objects.insertImage(tab, image.bytes);
        }
      },
      (ctx, tab) => ctx.parts.objects.canInsert(tab),
    ),
  ),
  // The new chart is selected, so its settings open beside the sheet by
  // themselves (the objects panel follows the selection, D-53).
  // On a CSV tab it says that it needs an RSF spreadsheet, and offers to convert.
  'insert.sparklines': {
    enabled: hasCellSelection,
    run: ({ tab, parts }) => tab && parts.sparklines.open(tab),
  },
  'insert.chart': oncePerPress(
    withTab(
      (ctx, tab) => ctx.parts.objects.insertChart(tab),
      (ctx, tab) => ctx.parts.objects.canInsert(tab),
    ),
  ),
  // Clickable on a CSV tab too, like the next one: running it explains the needed conversion and offers it.
  'insert.table': {
    enabled: (ctx) => hasCellSelection(ctx) && tableBlocked(ctx) === null,
    disabledReason: tableBlocked,
    run: ({ tab, parts }) => tab && parts.tables.edit(tab),
  },
  'insert.names': inFileWithCells({
    enabled: hasTab,
    run: ({ tab, parts }) => tab && parts.names.open(tab),
  }),
  'insert.link': {
    enabled: (ctx) => hasCellSelection(ctx) && (!ctx.tab || ctx.parts.links.canEdit(ctx.tab)),
    run: ({ tab, parts }) => tab && parts.links.edit(tab),
  },
  'insert.openLink': withTab(
    ({ parts }, tab) => parts.links.open(tab),
    ({ parts }, tab) => parts.links.activeGoal(tab) !== null,
  ),
  'insert.removeLink': withTab(
    ({ parts }, tab) => parts.links.remove(tab),
    ({ parts }, tab) => parts.links.hasSelected(tab),
  ),
  'insert.objectList': inFileWithCells({
    run: (ctx) => {
      ctx.commands.panelActions?.openObjects();
    },
  }),
  'object.bringToFront': order('front'),
  'object.bringForward': order('forward'),
  'object.sendBackward': order('backward'),
  'object.sendToBack': order('back'),
  'object.group': withTab(
    (ctx, tab) => ctx.parts.objects.group(tab),
    (ctx, tab) => ctx.parts.objects.canGroup(tab),
  ),
  'object.ungroup': withTab(
    (ctx, tab) => ctx.parts.objects.ungroup(tab),
    (ctx, tab) => ctx.parts.objects.canUngroup(tab),
  ),
  ...ARRANGE_COMMANDS,
  'object.saveAsPng': saveImage('png'),
  'object.saveAsSvg': saveImage('svg'),
  'object.delete': withTab(
    (ctx, tab) => ctx.parts.objects.deleteSelected(tab),
    (ctx, tab) => ctx.state.objectSelection.selected(tab).length > 0,
  ),
} satisfies Record<string, CommandSpec>;
