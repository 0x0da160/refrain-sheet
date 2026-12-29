// SPDX-License-Identifier: MIT
/**
 * The objects over a worksheet that the user changed, written into its `.xlsx`
 * file: the drawing part, which is made or taken out with them, and the parts
 * of their pictures and charts.
 */
import type { RsfDocument } from '../../../rsf/document';
import { type ChartSource, type ChartSpec, sourcesOf } from '../../../workbook/sheet/charts';
import type { SheetImage } from '../../../workbook/sheet/images';
import type { SheetObject } from '../../../workbook/sheet/objects';
import type { Worksheet } from '../../../workbook/worksheet';
import { chartFrom1904, chartIn1904, newChartIn1904 } from '../chart/days-1904';
import { patchChart } from '../chart/patch';
import { chartXml } from '../chart/write';
import { elementsIn, type ObjectEdit, type ObjectPlaces, patchDrawing, type PatchedDrawing } from './drawing';
import { NO_DRAWING, type ObjectParts, type SheetSizes } from '../write/drawing';
import { PICTURE_ENDINGS } from '../write/pictures';
import { attrOf, mapElements } from '../move/xml';
import { Fitting } from './fitting';
import { chartIn, relationsIn } from './object';
import { PackagePatch } from './package';
import { isBound, relatedElement } from '../raw-xml';
import type { SheetGeometry } from '../sheet/geometry';
import type { SheetTail } from '../sheet/tail';
import { XML_DECLARATION } from '../xml';
import { linkTarget } from '../write/links';

export interface ObjectContext {
  patch: PackagePatch;
  tail: SheetTail;
  doc: RsfDocument;
  /** The worksheet's part, and the start tag of its root. */
  path: string;
  root: string;
  geometry: SheetGeometry;
  /** The sizes of the rows and columns as the app shows them. */
  shown: SheetSizes;
  pictures: PictureParts;
  /** The name in the file of a worksheet, by its id. */
  sheetName(id: string): string | null;
  /** The file counts its days from 1904. */
  date1904: boolean;
  lose(object: SheetObject): void;
  loseLink(object: SheetObject): void;
}

const DRAWING_TYPE = 'application/vnd.openxmlformats-officedocument.drawing+xml';
const CHART_TYPE = 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml';

/** Write `edit` into the parts of `ctx.patch`, and return where each object is in the drawing now. */
export async function patchObjects(edit: ObjectEdit, ctx: ObjectContext): Promise<ObjectPlaces> {
  const { tail, path, root } = ctx;
  // Tried on a copy first, so that nothing is left of it when it fails.
  const patch = new PackagePatch(ctx.patch.base, ctx.patch);
  const [element] = tail.all('drawing');
  let relation = element === undefined ? null : attrOf(element, 'id');
  const known = relation === null ? null : patch.view().partOf(path, relation);
  const drawing = known ?? patch.freePath('xl/drawings/drawing', '.xml');
  if (known === null) {
    const blank = XML_DECLARATION + new Fitting('', patch.isStrict).fit(NO_DRAWING);
    relation = patch.add(drawing, blank, DRAWING_TYPE, path, 'drawing');
  }
  const src = patch.view().source(drawing);
  const lost = new Set<SheetObject>();
  const made = src === null ? null : await changedDrawing(src, drawing, edit, { ...ctx, patch, lost });
  if (src === null || !made || patch.failed) {
    const before = new Map(edit.before.map((object) => [object.id, object]));
    edit.now.filter((object) => before.get(object.id) !== object).forEach(ctx.lose);
    return edit.places;
  }
  if (made.isUsed) {
    patch.set(drawing, made.xml);
    const left = relationsIn(made.xml);
    patch.unrelate(drawing, new Set([...relationsIn(src)].filter((id) => !left.has(id))));
    if (known === null) {
      tail.set('drawing', [relatedElement(root, 'drawing', relation!, patch.namespaces.relationships)]);
    }
  } else {
    patch.unrelate(path, new Set([relation!]));
    tail.set('drawing', []);
  }
  ctx.patch.adopt(patch);
  lost.forEach(ctx.lose);
  return made.places;
}

/** The drawing part `src` with the changes, once the parts it needs are added; null when it cannot be changed. */
async function changedDrawing(
  src: string,
  drawing: string,
  edit: ObjectEdit,
  ctx: ObjectContext & { lost: Set<SheetObject> },
): Promise<PatchedDrawing | null> {
  const { patch, doc, geometry, shown, sheetName, date1904, lost } = ctx;
  const { before, now: objects, places, gone } = edit;
  const known = new Map(before.map((object) => [object.id, object]));
  const parts = new Map<SheetObject, ObjectParts | null>();
  for (const object of objects) {
    const old = places.has(object.id) && !gone.has(object.id) ? known.get(object.id) : undefined;
    const isNew = !old || (object.kind === 'image' && old.image !== object.image);
    const isRelinked = !old || JSON.stringify(old.link) !== JSON.stringify(object.link);
    if (isNew || isRelinked) {
      const own = isNew ? await partsOf(object, drawing, ctx) : {};
      parts.set(object, own && { ...own, ...linkOf(object, drawing, ctx) });
    }
  }
  const strict = patch.isStrict;
  const isShared = sharedCharts(src);
  const made = patchDrawing(src, edit, {
    geometry,
    shown,
    strict,
    parts,
    chart: (id, was, now) => {
      const part = isShared(id) ? null : patch.view().partOf(drawing, id);
      return part !== null && changeChart(part, was, now, { patch, doc, sheetName, date1904 });
    },
    lose: (object) => lost.add(object),
  });
  return made && isBound(made.xml) ? made : null;
}

/** Tells which charts the drawing part `src` shows in more than one place, so that a change to one is a change to all. */
function sharedCharts(src: string): (id: string) => boolean {
  const once = new Set<string>();
  const again = new Set<string>();
  const count = (tag: string): string => {
    const id = attrOf(tag, 'id') ?? '';
    (once.has(id) ? again : once).add(id);
    return tag;
  };
  mapElements(src, new Map([['chart', count]]));
  return (id) => again.has(id);
}

type ChartsContext = Pick<ObjectContext, 'patch' | 'doc' | 'sheetName' | 'date1904'>;

/** Have the chart part `part`, which is `before`, be `now`; false when it cannot. */
function changeChart(
  part: string,
  before: ChartSpec,
  now: ChartSpec,
  { patch, doc, sheetName, date1904 }: ChartsContext,
): boolean {
  const src = patch.view().source(part);
  if (src === null) {
    return false;
  }
  const xml = date1904 ? chartFrom1904(src) : src;
  const patched = (bare: boolean): string | null =>
    patchChart(xml, before, now, {
      fresh: chartXml(doc, now, sheetName, bare),
      sheetOf: ({ sheetId }: ChartSource): Worksheet | null => doc.sheetById(sheetId),
      strict: patch.isStrict,
      language: doc.displayLanguage,
    });
  // Most charts that did not change go on naming the cells they show, which takes no values to see.
  const own = before === now && patched(true) === xml ? xml : patched(false);
  if (own === xml) {
    return true;
  }
  if (own === null || !isBound(own)) {
    return false;
  }
  patch.set(part, date1904 ? chartIn1904(own) : own);
  return true;
}

/**
 * Have the charts among `objects`, those of the worksheet part `path`, name
 * the cells they show in the app. The references in the file go their own way
 * when a row is put before the first one of them.
 */
export function followCharts(
  objects: readonly SheetObject[],
  places: ObjectPlaces | undefined,
  { path, lose, ...ctx }: ChartsContext & Pick<ObjectContext, 'path' | 'lose'>,
): void {
  const charts = objects.filter(({ id, chart }) => chart && sourcesOf(chart).length > 0 && places?.has(id));
  const pack = ctx.patch.view();
  const drawing = charts.length > 0 ? pack.partOfType(path, 'drawing') : null;
  const src = drawing && pack.source(drawing);
  if (drawing === null || src === null) {
    return;
  }
  const isShared = sharedCharts(src);
  const elementAt = elementsIn(src);
  for (const object of charts) {
    const id = chartIn(elementAt(places!.get(object.id)!));
    const part = id === null || isShared(id) ? null : pack.partOf(drawing, id);
    if (part !== null && !changeChart(part, object.chart!, object.chart!, ctx)) lose(object);
  }
}

/** Relate the drawing to where a click on `object` leads. */
function linkOf(object: SheetObject, drawing: string, ctx: ObjectContext): Pick<ObjectParts, 'link'> {
  const { patch, doc, sheetName, loseLink } = ctx;
  const target = object.link && linkTarget(object.link, (name) => sheetName(doc.sheetByName(name)?.id ?? ''));
  if (target === null) loseLink(object);
  return target ? { link: patch.relateLink(drawing, target) } : {};
}

/** Add the parts an object needs, or null when it cannot be written. */
async function partsOf(
  object: SheetObject,
  drawing: string,
  { patch, doc, pictures, sheetName, date1904 }: ObjectContext,
): Promise<ObjectParts | null> {
  if (object.kind === 'chart') {
    const xml = object.chart ? chartXml(doc, object.chart, sheetName) : null;
    if (xml === null) {
      return null;
    }
    const counted = date1904 ? newChartIn1904(xml) : xml;
    const own = XML_DECLARATION + new Fitting('', patch.isStrict).fit(counted);
    return {
      chart: patch.add(patch.freePath('xl/charts/chart', '.xml'), own, CHART_TYPE, drawing, 'chart'),
    };
  }
  if (object.kind !== 'image') {
    return {};
  }
  const picture = object.image === undefined ? null : await pictures.partsOf(object.image, patch);
  const related = (part: string): string => {
    const rel = patch
      .view()
      .rels(drawing)
      .find(({ type, target }) => type === 'image' && target === part);
    return rel?.id ?? patch.relate(drawing, part, 'image');
  };
  return (
    picture && {
      picture: {
        bitmap: related(picture.bitmap),
        ...(picture.svg === undefined ? {} : { svg: related(picture.svg) }),
      },
    }
  );
}

/** The parts of a picture: a bitmap, and the drawing it is of. */
interface PictureFiles {
  bitmap: string;
  svg?: string;
}

const isSame = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && a.every((byte, i) => byte === b[i]);

/** Draws a picture of a type the format does not have as PNG; null when it cannot. */
export type DrawPng = (image: SheetImage) => Promise<Uint8Array | null>;

/** The pictures of a workbook as parts of its file, each there once. */
export class PictureParts {
  private readonly made = new Map<string, PictureFiles>();
  /** The pictures that the drawings of the file show, and those behind the cells. */
  private inFile: PictureFiles[] | null = null;

  constructor(
    private readonly images: RsfDocument['images'],
    /** The parts of the worksheets in the file. */
    private readonly sheets: readonly string[],
    private readonly toPng: DrawPng,
  ) {}

  /** The parts of the picture `id`, which are added to `patch` unless the file has them; null when it cannot. */
  async partsOf(id: string, patch: PackagePatch): Promise<PictureFiles | null> {
    const image = this.images.get(id);
    if (!image) {
      return null;
    }
    const pack = patch.view();
    const known = this.made.get(id) ?? this.found(image, patch);
    if (known && [known.bitmap, known.svg ?? known.bitmap].every((part) => pack.has(part))) {
      return known;
    }
    const ending = PICTURE_ENDINGS[image.type];
    const bytes = ending ? image.bytes : await this.toPng(image);
    if (!bytes) {
      return null;
    }
    const files: PictureFiles = { bitmap: patch.freePath('xl/media/image', `.${ending ?? 'png'}`) };
    patch.addPart(files.bitmap, bytes, ending ? image.type : 'image/png');
    if (image.type === 'image/svg+xml') {
      files.svg = patch.freePath('xl/media/image', '.svg');
      patch.addPart(files.svg, image.bytes, image.type);
    }
    this.made.set(id, files);
    return files;
  }

  /** The parts that hold `image` in the file already. */
  private found({ type, bytes }: SheetImage, patch: PackagePatch): PictureFiles | undefined {
    const pack = patch.view();
    this.inFile ??= this.sheets.flatMap((sheet) => [
      ...pack.partsOfType(sheet, 'image').map((bitmap) => ({ bitmap })),
      ...pack.partsOfType(sheet, 'drawing').flatMap((drawing) =>
        blipsIn(pack.text(drawing) ?? '').flatMap(({ bitmap, svg }) => {
          const [part, own] = [pack.partOf(drawing, bitmap), pack.partOf(drawing, svg)];
          return part === null ? [] : [{ bitmap: part, ...(own === null ? {} : { svg: own }) }];
        }),
      ),
    ]);
    const isVector = type === 'image/svg+xml';
    return this.inFile.find(({ bitmap, svg }) => {
      const read = isVector === (svg !== undefined) ? pack.read(svg ?? bitmap, bytes.length) : null;
      return read?.ok === true && isSame(read.bytes, bytes);
    });
  }
}

/** The relationship ids of the pictures in the drawing part `xml`. */
function blipsIn(xml: string): Array<{ bitmap: string | null; svg: string | null }> {
  const out: Array<{ bitmap: string | null; svg: string | null }> = [];
  const blip = (own: string): string => {
    let svg: string | null = null;
    mapElements(own, new Map([['svgBlip', (inner) => ((svg = attrOf(inner, 'embed')), inner)]]));
    out.push({ bitmap: attrOf(own, 'embed'), svg });
    return own;
  };
  mapElements(xml, new Map([['blip', blip]]));
  return out;
}
