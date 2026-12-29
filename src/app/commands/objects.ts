// SPDX-License-Identifier: MIT
import { isWorkbook } from '../../core/editor-document';
import type { RsfDocument } from '../../core/rsf/document';
import {
  isLineKind,
  isPositionLocked,
  nextObjectId,
  objectListsEqual,
  MAX_SHEET_OBJECTS,
  wholePixels,
  type SheetObject,
  type SheetObjectKind,
} from '../../core/workbook/sheet/objects';
import {
  imageSize,
  MAX_IMAGE_BYTES,
  type SheetImage,
  sniffImageType,
} from '../../core/workbook/sheet/images';
import { chartDataFromRows, chartDataToRows, dataRegionAround } from '../../core/workbook/chart/data';
import { hasPlaces } from '../../core/workbook/sheet/charts';
import { copyObjects, pasteObjects, type ObjectClip } from '../../core/workbook/object-clipboard';
import {
  arrangeBoxes,
  arrangementMinimum,
  nextGroupId,
  type Arrangement,
  type Box,
} from '../../core/workbook/object-arrange';
import { toSquares } from '../../core/workbook/grid-paper';
import type { AppState, Tab } from '../state';
import { isOneCell } from '../state/merged-cells';
import type { ShapeForm } from '../../core/workbook/shape';
import { pickImageFile } from '../file-access';
import { t } from '../i18n';
import { isPhonePortrait } from '../phone-layout';
import type { ConvertReason, GridViewPort, NotifyPort } from '../ports/ui-port';

/** The kinds Insert > Rectangle… makes (an image comes from a picture: {@link ObjectCommands.insertImage}). */
export type ShapeKind = Exclude<SheetObjectKind, 'image' | 'chart'>;

/** A new object's size, in px at 100% zoom. */
const DEFAULT_SIZE: Record<ShapeKind, { width: number; height: number }> = {
  rect: { width: 128, height: 72 },
  ellipse: { width: 96, height: 72 },
  line: { width: 128, height: 0 },
  arrow: { width: 128, height: 0 },
  text: { width: 160, height: 48 },
};
/** A new picture is shown at its own size, shrunk (never grown) to fit this box. */
const IMAGE_FIT = { width: 480, height: 360 };
/** A picture that states no size (some SVGs) starts at this size. */
const IMAGE_FALLBACK = { width: 240, height: 180 };

/** The fields that place an object; changing one is a move or resize. */
const GEOMETRY_KEYS = ['row', 'col', 'dx', 'dy', 'width', 'height', 'rotation', 'flipH', 'flipV'] as const;
/** The fields the list changes, allowed under either lock. */
const LIST_KEYS = ['hidden', 'lockPosition', 'lockEdit'] as const;

export type ObjectOrder = 'front' | 'back' | 'forward' | 'backward';

/** Where objects are on screen, from the grid (cell sizes live in the view). */
export interface ObjectGeometry {
  /** The top-left corner from the sheet's, in pixels at 100% zoom. */
  objectPosition(tab: Tab, o: SheetObject): { x: number; y: number };
  /** `o` moved so its top-left corner is at (`x`, `y`). */
  objectMovedTo(tab: Tab, o: SheetObject, x: number, y: number): SheetObject;
}

/**
 * Shapes over a spreadsheet worksheet (Insert > Rectangle…, the object
 * list, and moving, resizing and editing them on the grid). Every change is
 * one undoable history entry swapping the worksheet's object list (see
 * `src/core/workbook/sheet/objects.ts`), and every change goes through
 * {@link replace}, which enforces the two locks: 配置を固定 refuses moving
 * and resizing, 編集をロック also refuses editing and deleting.
 */
export class ObjectCommands {
  constructor(
    private readonly state: AppState,
    private readonly ui: NotifyPort & GridViewPort,
    private readonly ensureRsf: (tab: Tab, reason: ConvertReason) => Promise<RsfDocument | null>,
  ) {}

  /** Whether the active sheet can hold objects (a spreadsheet sheet; a CSV file is converted first). */
  canInsert(tab: Tab): boolean {
    const doc = tab.doc;
    return !isWorkbook(doc) || doc.activeSheet.kind === 'grid';
  }

  /** The active worksheet's objects, bottom to top (none on a CSV file). */
  objects(tab: Tab): readonly SheetObject[] {
    return isWorkbook(tab.doc) ? tab.doc.objects : [];
  }

  /** Insert a new shape at the active cell and select it. */
  async insert(tab: Tab, kind: ShapeKind, shape?: ShapeForm): Promise<boolean> {
    return this.place(tab, kind, () => ({
      ...DEFAULT_SIZE[kind],
      ...(shape ? { shape } : {}),
      ...(kind === 'text' ? { text: t('object.defaultText') } : {}),
    }));
  }

  /**
   * Insert a picture (a PNG, JPEG, WebP or SVG file's bytes, from Insert >
   * Image… or a paste) at the active cell and select it. Anything else, or
   * a picture over the size limit, is refused with a message.
   */
  async insertImage(tab: Tab, bytes: Uint8Array): Promise<boolean> {
    const image = this.asImage(bytes);
    if (!image) {
      return false;
    }
    return this.place(tab, 'image', (doc) => {
      const natural = imageSize(image) ?? IMAGE_FALLBACK;
      const scale = Math.min(1, IMAGE_FIT.width / natural.width, IMAGE_FIT.height / natural.height);
      return {
        image: doc.images.add(image),
        width: Math.max(1, Math.round(natural.width * scale)),
        height: Math.max(1, Math.round(natural.height * scale)),
      };
    });
  }

  /** The content of a file as a picture, or null, said to the user, when it is none a sheet can have. */
  asImage(bytes: Uint8Array): SheetImage | null {
    const type = sniffImageType(bytes);
    if (type && bytes.length <= MAX_IMAGE_BYTES) {
      return { type, bytes };
    }
    if (type) {
      this.refuseTooLarge();
    } else {
      this.ui.notify(t('object.image.unsupported'), 'warn');
    }
    return null;
  }

  /** Have the user choose a picture on their device; null when they do not, or it is none a sheet can have. */
  async pickImage(dom: Document): Promise<SheetImage | null> {
    const picked = await pickImageFile(dom, MAX_IMAGE_BYTES);
    if (picked === 'too-large') {
      this.refuseTooLarge();
    }
    return picked === null || picked === 'too-large' ? null : this.asImage(picked);
  }

  /** Say a picture is over the size limit. */
  refuseTooLarge(): void {
    this.ui.notify(t('object.image.tooLarge', { max: Math.round(MAX_IMAGE_BYTES / 1024 / 1024) }), 'warn');
  }

  /**
   * Insert a bar chart of the selected cells (or, when one cell is
   * selected, the filled block around it) and select it. Its range follows
   * the cells; the object list changes its type, range and look.
   */
  async insertChart(tab: Tab): Promise<boolean> {
    const doc = await this.ensureRsf(tab, 'command');
    if (!doc || doc.activeSheet.kind !== 'grid') {
      return false;
    }
    let range = this.state.selectedRange(tab) ?? { top: 0, left: 0, bottom: 0, right: 0 };
    if (isOneCell(tab, range)) {
      range = dataRegionAround(
        (r, c) => doc.getValue(r, c) !== '',
        range.top,
        range.left,
        doc.rowCount,
        doc.columnCount,
      );
    }
    if (
      range.top === range.bottom &&
      range.left === range.right &&
      doc.getValue(range.top, range.left) === ''
    ) {
      this.ui.notify(t('object.chart.noData'), 'warn');
      return false;
    }
    const source = { sheetId: doc.activeSheetId, ...range };
    // Beside the data, not over it: past the whole filled block the selection
    // is part of, not just past the selected columns, so a chart of the first
    // columns of a table does not cover the rest of it. A phone has no room
    // beside it on screen, so there it goes under the block, and the view
    // scrolls to its corner. The size stays 480 × 300 either way, so the file
    // does not depend on the device.
    const block = dataRegionAround(
      (r, c) => doc.getValue(r, c) !== '',
      range.top,
      range.left,
      doc.rowCount,
      doc.columnCount,
    );
    const phone = isPhonePortrait();
    const at = phone
      ? { row: Math.min(Math.max(range.bottom, block.bottom) + 1, doc.rowCount - 1), col: range.left }
      : { row: range.top, col: Math.min(Math.max(range.right, block.right) + 1, doc.columnCount - 1) };
    const size = { width: 480, height: 300 };
    const placed = await this.place(tab, 'chart', () => ({ ...size, chart: { type: 'bar', source } }), at);
    if (placed && phone) {
      this.ui.scrollObjectIntoView?.(tab, at.row, at.col, size.height);
    }
    return placed;
  }

  /** Add an object of `kind` near the active cell (fields from `fill`) and select it. */
  private async place(
    tab: Tab,
    kind: SheetObjectKind,
    fill: (doc: RsfDocument) => Pick<SheetObject, 'width' | 'height'> & Partial<SheetObject>,
    at?: { row: number; col: number },
  ): Promise<boolean> {
    const doc = await this.ensureRsf(tab, 'command');
    if (!doc || doc.activeSheet.kind !== 'grid') {
      return false;
    }
    const before = doc.objects;
    if (before.length >= MAX_SHEET_OBJECTS) {
      this.ui.notify(t('object.tooMany', { max: MAX_SHEET_OBJECTS }), 'warn');
      return false;
    }
    const cell = at ?? tab.selection ?? { row: 0, col: 0 };
    // Never on the pinned rows at the top: they are drawn over objects, so
    // the new object's top edge would be hidden behind them.
    const firstFreeRow = Math.min(this.ui.pinnedRowCount?.(tab) ?? 0, doc.rowCount - 1);
    const own = fill(doc);
    const n = before.filter((o) => o.kind === kind && o.shape === own.shape).length + 1;
    let object: SheetObject = {
      id: nextObjectId(before),
      name: `${t(own.shape ? `shape.${own.shape}` : `object.kind.${kind}`)} ${n}`,
      kind,
      row: Math.max(Math.min(cell.row, doc.rowCount - 1), firstFreeRow),
      col: Math.min(cell.col, doc.columnCount - 1),
      dx: 8,
      dy: isLineKind(kind) ? 10 : 4,
      ...own,
    };
    const square = doc.activeSheet.paper;
    if (square !== undefined) {
      object = this.onSquares(tab, object, square, at === undefined);
    }
    if (!this.replace(tab, [...before, object], 'history.insertObject')) {
      return false;
    }
    this.state.objectSelection.select(tab, [object.id]);
    return true;
  }

  /**
   * A new object on grid paper: in the corner of its square and a whole
   * number of squares in size (a line lies along the squares' edge). A text
   * box inserted over several selected squares covers them.
   */
  private onSquares(tab: Tab, o: SheetObject, square: number, atSelection: boolean): SheetObject {
    const range = atSelection ? this.state.selectedRange(tab) : null;
    const spans = o.kind === 'text' && range && (range.bottom > range.top || range.right > range.left);
    if (spans) {
      return {
        ...o,
        row: range.top,
        col: range.left,
        dx: 0,
        dy: 0,
        width: (range.right - range.left + 1) * square,
        height: (range.bottom - range.top + 1) * square,
      };
    }
    return {
      ...o,
      dx: 0,
      dy: 0,
      width: toSquares(o.width, square),
      height: isLineKind(o.kind) ? 0 : toSquares(o.height, square),
    };
  }

  /**
   * Replace the active worksheet's objects with `next` as one undoable entry.
   * Refused (with a message) when it would move, resize, edit or delete a
   * locked object; reordering, showing/hiding and the locks themselves are
   * always allowed.
   */
  replace(tab: Tab, changed: readonly SheetObject[], label: string): boolean {
    // Every edit leaves objects on whole pixels (see `wholePixels`).
    const next = changed.map(wholePixels);
    const doc = tab.doc;
    if (!isWorkbook(doc) || doc.activeSheet.kind !== 'grid') {
      return false;
    }
    const before = doc.objects;
    if (objectListsEqual(before, next)) {
      return false;
    }
    const refusal = lockRefusal(before, next);
    if (refusal) {
      this.ui.notify(t(refusal), 'warn');
      return false;
    }
    const sheetId = doc.activeSheetId;
    return this.state.pushEntry(tab, {
      label,
      sheetId,
      ops: [{ type: 'objects', before, after: next, sheetId }],
    });
  }

  /** The picked objects, bottom first. */
  selected(tab: Tab): SheetObject[] {
    const picked = new Set(this.state.objectSelection.selected(tab));
    return picked.size === 0 ? [] : this.objects(tab).filter(({ id }) => picked.has(id));
  }

  /** Change some objects (matched by id) in place, keeping the stacking order. */
  update(tab: Tab, changed: readonly SheetObject[], label: string): boolean {
    const byId = new Map(changed.map((o) => [o.id, o]));
    return this.replace(
      tab,
      this.objects(tab).map((o) => byId.get(o.id) ?? o),
      label,
    );
  }

  /** Delete the selected objects. */
  deleteSelected(tab: Tab): boolean {
    const picked = new Set(this.state.objectSelection.selected(tab));
    if (picked.size === 0) {
      return false;
    }
    const done = this.replace(
      tab,
      this.objects(tab).filter((o) => !picked.has(o.id)),
      'history.deleteObject',
    );
    if (done) {
      this.state.objectSelection.select(tab, []);
    }
    return done;
  }

  /** A copy of the selected objects, or null when none is selected. */
  copySelected(tab: Tab): ObjectClip | null {
    const doc = tab.doc;
    const picked = new Set(this.state.objectSelection.selected(tab));
    if (!isWorkbook(doc) || picked.size === 0) {
      return null;
    }
    return copyObjects(
      doc,
      doc.activeSheetId,
      doc.objects.filter((o) => picked.has(o.id)),
    );
  }

  /**
   * Paste copied objects onto the active sheet (a CSV file is converted
   * first), on top of the others, and select them: see `object-clipboard.ts`
   * for where they go and what a chart pasted into another file shows.
   */
  async paste(tab: Tab, clip: ObjectClip): Promise<boolean> {
    const doc = await this.ensureRsf(tab, 'command');
    if (!doc || doc.activeSheet.kind !== 'grid') {
      return false;
    }
    const before = doc.objects;
    if (before.length + clip.objects.length > MAX_SHEET_OBJECTS) {
      this.ui.notify(t('object.tooMany', { max: MAX_SHEET_OBJECTS }), 'warn');
      return false;
    }
    const pasted = pasteObjects(clip, {
      book: doc,
      sheetId: doc.activeSheetId,
      rowCount: doc.rowCount,
      columnCount: doc.columnCount,
      objects: before,
      images: doc.images,
      gridSheet: (id) => {
        const sheet = doc.sheetById(id);
        return sheet?.kind === 'grid' ? sheet : null;
      },
    });
    if (!this.replace(tab, [...before, ...pasted], 'history.pasteObjects')) {
      return false;
    }
    this.state.objectSelection.select(
      tab,
      pasted.map((o) => o.id),
    );
    return true;
  }

  /** Replace the data a chart keeps (not a range) with `rows` as {@link chartDataToRows} writes them. */
  setChartData(tab: Tab, id: string, rows: readonly (readonly string[])[]): boolean {
    const o = this.objects(tab).find((x) => x.id === id);
    // Beside cells of its own the data is only what these had when the file was saved.
    if (!o?.chart?.data || o.chart.series) {
      return false;
    }
    const { categories, series } = chartDataFromRows(rows, o.chart.type);
    // The rows say nothing of the number formats.
    const was = o.chart.data.series;
    const data = {
      categories,
      series: series.map((s, i) => ({
        ...s,
        ...(was[i]?.format ? { format: was[i].format } : {}),
        ...(was[i]?.xFormat ? { xFormat: was[i].xFormat } : {}),
      })),
    };
    return this.update(tab, [{ ...o, chart: { ...o.chart, data } }], 'history.editObject');
  }

  /**
   * Put the data a chart keeps into a new sheet after the active one and
   * point the chart at those cells, as one undoable step; the new sheet is
   * shown. Returns its name, or null.
   */
  chartDataToSheet(tab: Tab, id: string): string | null {
    const doc = tab.doc;
    const o = this.objects(tab).find((x) => x.id === id);
    const data = o?.chart?.data;
    if (!isWorkbook(doc) || !o?.chart || !data) {
      return null;
    }
    if (o.lockEdit) {
      this.ui.notify(t('object.locked.edit'), 'warn');
      return null;
    }
    const { type } = o.chart;
    const rows = chartDataToRows(data, type, (n) => t('chart.series', { n }));
    const chartSheet = doc.activeSheetId;
    const before = doc.objects;
    const name = doc.uniqueSheetName(t('object.chart.dataSheetName'));
    const sheet = this.state.addSheetFromValues(tab, name, rows, (added) => {
      const chart = {
        ...o.chart!,
        source: { sheetId: added.id, top: 0, left: 0, bottom: rows.length - 1, right: rows[0].length - 1 },
      };
      delete chart.data;
      delete chart.series;
      const places = hasPlaces(type) ? data.series[0]?.xFormat : undefined;
      const formats = data.series.flatMap(({ format }) =>
        type === 'bubble' ? [format, undefined] : [format],
      );
      [places, ...formats].forEach((format, col) => {
        for (let row = 1; format && row < rows.length; row++) {
          added.setStyle(row, col, { numberFormat: format });
        }
      });
      return [
        {
          type: 'objects',
          before,
          after: before.map((x) => (x.id === id ? { ...x, chart } : x)),
          sheetId: chartSheet,
        },
      ];
    });
    return sheet?.name ?? null;
  }

  /** The selected objects, bottom to top. */
  private picked(tab: Tab): SheetObject[] {
    const picked = new Set(this.state.objectSelection.selected(tab));
    return this.objects(tab).filter((o) => picked.has(o.id));
  }

  /** Whether the selection is two or more objects not already one group. */
  canGroup(tab: Tab): boolean {
    const picked = this.picked(tab);
    return picked.length >= 2 && !picked.every((o) => o.group !== undefined && o.group === picked[0].group);
  }

  /** Make the selected objects one group (leaving any group they were in). */
  group(tab: Tab): boolean {
    if (!this.canGroup(tab)) {
      return false;
    }
    const group = nextGroupId(this.objects(tab));
    return this.update(
      tab,
      this.picked(tab).map((o) => ({ ...o, group })),
      'history.groupObjects',
    );
  }

  /** Whether any selected object is in a group. */
  canUngroup(tab: Tab): boolean {
    return this.picked(tab).some((o) => o.group !== undefined);
  }

  /** Break up every group a selected object is in. */
  ungroup(tab: Tab): boolean {
    const groups = new Set(this.picked(tab).map((o) => o.group));
    const members = this.objects(tab).filter((o) => o.group !== undefined && groups.has(o.group));
    return (
      members.length > 0 &&
      this.update(
        tab,
        members.map(({ group: _, ...rest }) => rest),
        'history.ungroupObjects',
      )
    );
  }

  /**
   * How many things an arrangement moves: each whole selected group counts
   * once (it keeps its own layout), every other object alone.
   */
  private units(tab: Tab): SheetObject[][] {
    const picked = this.picked(tab);
    const all = this.objects(tab);
    const byGroup = new Map<string, SheetObject[]>();
    const units: SheetObject[][] = [];
    for (const o of picked) {
      const whole =
        o.group !== undefined && all.filter((x) => x.group === o.group).every((x) => picked.includes(x));
      if (!whole) {
        units.push([o]);
      } else if (!byGroup.has(o.group!)) {
        const unit = picked.filter((x) => x.group === o.group);
        byGroup.set(o.group!, unit);
        units.push(unit);
      }
    }
    return units;
  }

  canArrange(tab: Tab, how: Arrangement): boolean {
    return this.units(tab).length >= arrangementMinimum(how);
  }

  /** Line the selected objects up, or space them evenly, as one step. */
  arrange(tab: Tab, how: Arrangement, geometry: ObjectGeometry): boolean {
    const units = this.units(tab);
    if (units.length < arrangementMinimum(how)) {
      return false;
    }
    const boxes = units.map((unit): Box => {
      const corners = unit.map((o) => ({ ...geometry.objectPosition(tab, o), w: o.width, h: o.height }));
      const x = Math.min(...corners.map((c) => c.x));
      const y = Math.min(...corners.map((c) => c.y));
      return {
        x,
        y,
        w: Math.max(...corners.map((c) => c.x + c.w)) - x,
        h: Math.max(...corners.map((c) => c.y + c.h)) - y,
      };
    });
    const moved = arrangeBoxes(boxes, how).flatMap((to, i) =>
      units[i].map((o) => {
        const at = geometry.objectPosition(tab, o);
        const x = Math.max(0, at.x + to.x - boxes[i].x);
        const y = Math.max(0, at.y + to.y - boxes[i].y);
        return geometry.objectMovedTo(tab, o, x, y);
      }),
    );
    return this.update(tab, moved, 'history.moveObject');
  }

  /** Move the selected objects in the stacking order. */
  order(tab: Tab, order: ObjectOrder): boolean {
    const picked = new Set(this.state.objectSelection.selected(tab));
    return (
      picked.size > 0 && this.replace(tab, reorder(this.objects(tab), picked, order), 'history.objectOrder')
    );
  }

  /** Whether an order change would change anything. */
  canOrder(tab: Tab, order: ObjectOrder): boolean {
    const picked = new Set(this.state.objectSelection.selected(tab));
    const objects = this.objects(tab);
    return picked.size > 0 && !objectListsEqual(objects, reorder(objects, picked, order));
  }
}

/** The objects with `picked` moved to the top or bottom, or one step up or down. */
function reorder(objects: readonly SheetObject[], picked: Set<string>, order: ObjectOrder): SheetObject[] {
  const inPick = (o: SheetObject): boolean => picked.has(o.id);
  if (order === 'front') {
    return [...objects.filter((o) => !inPick(o)), ...objects.filter(inPick)];
  }
  if (order === 'back') {
    return [...objects.filter(inPick), ...objects.filter((o) => !inPick(o))];
  }
  const out = objects.slice();
  // One step: each picked object swaps with the unpicked neighbour above (or below) it.
  if (order === 'forward') {
    for (let i = out.length - 2; i >= 0; i--) {
      if (inPick(out[i]) && !inPick(out[i + 1])) {
        [out[i], out[i + 1]] = [out[i + 1], out[i]];
      }
    }
  } else {
    for (let i = 1; i < out.length; i++) {
      if (inPick(out[i]) && !inPick(out[i - 1])) {
        [out[i], out[i - 1]] = [out[i - 1], out[i]];
      }
    }
  }
  return out;
}

/** The message key for why `next` may not replace `before`, or null when the locks allow it. */
function lockRefusal(before: readonly SheetObject[], next: readonly SheetObject[]): string | null {
  const after = new Map(next.map((o) => [o.id, o]));
  for (const old of before) {
    const now = after.get(old.id);
    if (!now) {
      if (old.lockEdit) {
        return 'object.locked.edit';
      }
      continue;
    }
    if (now === old) {
      continue;
    }
    const moved = GEOMETRY_KEYS.some((key) => now[key] !== old[key]);
    if (moved && isPositionLocked(old)) {
      return old.lockEdit ? 'object.locked.edit' : 'object.locked.position';
    }
    const skip = new Set<string>([...GEOMETRY_KEYS, ...LIST_KEYS]);
    const keys = new Set([...Object.keys(old), ...Object.keys(now)]);
    const edited = [...keys].some(
      (key) =>
        !skip.has(key) &&
        // By value: a crop is an object.
        JSON.stringify((old as unknown as Record<string, unknown>)[key]) !==
          JSON.stringify((now as unknown as Record<string, unknown>)[key]),
    );
    if (edited && old.lockEdit) {
      return 'object.locked.edit';
    }
  }
  return null;
}
