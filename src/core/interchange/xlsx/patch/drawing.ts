// SPDX-License-Identifier: MIT
/**
 * Changes to the objects over a worksheet in its drawing part. Each object
 * the app got from the file is changed in the element it was read from, new
 * ones are added and deleted ones taken out. What the app does not show, such
 * as a diagram or a button, keeps its place among them.
 *
 * An anchor of the drawing holds one object or one group. It is made again
 * only when other objects are in its group than before.
 */
import type { ChartSpec } from '../../../workbook/sheet/charts';
import type { SheetObject } from '../../../workbook/sheet/objects';
import { boxOf, isOnSide } from '../read/drawing';
import { EMU } from '../read/shape';
import {
  around,
  type Box,
  groupXml,
  type ObjectParts,
  objectXml,
  Placement,
  turnedBox,
} from '../write/drawing';
import { emu } from '../write/shape';
import type { SheetSizes } from '../write/drawing';
import { attrOf, mapTags } from '../move/xml';
import { Fitting } from './fitting';
import {
  chartIn,
  isChanged,
  isMoved,
  isResized,
  isTurned,
  patchElement,
  placed,
  withCorners,
} from './object';
import { onChild, opened, putTogether, type RawChild, takeApart } from '../raw-xml';
import type { SheetGeometry } from '../sheet/geometry';
import { child, descend, numAttr, parseXml, tag as element, XmlScanner } from '../xml';

/** Where the element of each object is in the drawing, by the object's id (see `ReadObject.path`). */
export type ObjectPlaces = ReadonlyMap<string, string>;

/** Changed objects of a worksheet. */
export interface ObjectEdit {
  /** Those the file has, as the app has them. */
  before: readonly SheetObject[];
  now: readonly SheetObject[];
  /** Where those of the file are in its drawing. */
  places: ObjectPlaces;
  /** The ids that no longer stand for the objects of the file they belonged to. */
  gone: ReadonlySet<string>;
}

export interface DrawingContext {
  geometry: SheetGeometry;
  /** The sizes of the rows and columns as the app shows them. */
  shown: SheetSizes;
  strict: boolean;
  /** The parts of the objects that are new or have another picture or link, null for one that cannot be written. */
  parts: ReadonlyMap<SheetObject, ObjectParts | null>;
  /** Change the chart related to the drawing by an id; false when that cannot be done. */
  chart(id: string, before: ChartSpec, now: ChartSpec): boolean;
  lose(object: SheetObject): void;
}

export interface PatchedDrawing {
  xml: string;
  /** False when nothing is left in it. */
  isUsed: boolean;
  places: ObjectPlaces;
}

/** The elements of the drawing part `src` by the places that name them; empty when there is none. */
export function elementsIn(src: string): (place: string) => string {
  const known = new Map<string, readonly RawChild[]>();
  return (place) => {
    const steps = place.split('/');
    return steps.reduce((xml, step, depth) => {
      const around = steps.slice(0, depth).join('/');
      const children = known.get(around) ?? (xml === '' ? [] : takeApart(xml).children);
      known.set(around, children);
      return children[Number(step)]?.xml ?? '';
    }, src);
  };
}

/** An element whose content is taken apart as far as objects are in it. */
interface Branch {
  name: string;
  tag: string;
  children: Node[];
}
interface Leaf extends RawChild {
  /** The app's object it is. */
  id?: string;
}
type Node = Branch | Leaf;

const BRANCHES = new Set(['grpSp', 'AlternateContent', 'Choice', 'Fallback']);
/** What an anchor or a group holds besides objects. */
const FRAME = new Set(['from', 'to', 'ext', 'pos', 'clientData', 'nvGrpSpPr', 'grpSpPr', 'extLst']);

const isLeaf = (node: Node): node is Leaf => 'xml' in node;
const isGroup = (node: Node): node is Branch => node.name === 'grpSp' && !isLeaf(node);

/** Take the element `xml` apart; `whole` does so whatever it is. */
function expand({ name, xml }: RawChild, whole = false): Node {
  if (!whole && !BRANCHES.has(name)) {
    return { name, xml };
  }
  const { tag, children } = takeApart(xml);
  return { name, tag, children: children.map((own) => expand(own)) };
}

const isOver = (a: Box, b: Box): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

const render = (node: Node): string =>
  isLeaf(node)
    ? node.xml
    : putTogether({
        tag: node.tag,
        children: node.children.map((own) => ({ name: own.name, xml: render(own) })),
      });

/** An anchor of the file or a new one, with what stands before it. */
interface Anchor {
  gap: string;
  raw: RawChild;
  /** Set once something in it is an object of the app. */
  node: Branch | null;
  /** The objects it is there for, once that is settled. */
  unit: Unit | null;
}

/** An object on its own, or the objects of one group. */
interface Unit {
  objects: SheetObject[];
  grouped: boolean;
  anchor: Anchor | null;
}

/** An object's element and where it is. */
interface Found {
  leaf: Leaf;
  anchor: Anchor;
  /** Every element it is in, from the anchor on. */
  parents: Branch[];
  /** It stands in for something the app cannot read, so its content is not the user's to change. */
  isSpare: boolean;
}

/** The drawing part `src` with the changes of `edit`; null when it is not the drawing it seemed. */
export function patchDrawing(src: string, edit: ObjectEdit, ctx: DrawingContext): PatchedDrawing | null {
  const patcher = new DrawingPatcher(ctx);
  return patcher.read(src, edit.places) ? patcher.patch(edit) : null;
}

class DrawingPatcher {
  private head = '';
  private tail = '';
  private anchors: Anchor[] = [];
  private fitting!: Fitting;
  private readonly found = new Map<string, Found>();
  private readonly place: Placement;
  private readonly shown: Placement;
  /** The highest id an element of the drawing has. */
  private lastId = 1;

  constructor(private readonly ctx: DrawingContext) {
    const { cols, rows } = ctx.geometry;
    this.place = new Placement({ colWidth: (col) => cols.size(col), rowHeight: (row) => rows.size(row) });
    this.shown = new Placement(ctx.shown);
  }

  // ----- Reading -----

  read(src: string, places: ObjectPlaces): boolean {
    const scan = new XmlScanner(src);
    if (!scan.next()) {
      return false;
    }
    const root = src.slice(scan.from, scan.to);
    this.fitting = new Fitting(root, this.ctx.strict);
    let at = scan.to;
    if (scan.empty) {
      this.head = src.slice(0, scan.from) + opened(root);
      this.tail = `</${/^<([^\s/>]+)/.exec(root)![1]}>${src.slice(at)}`;
    } else {
      this.head = src.slice(0, at);
      while (scan.next() && !scan.closing) {
        const { name, from } = scan;
        scan.skipElement();
        const raw = { name, xml: src.slice(from, scan.to) };
        this.anchors.push({ gap: src.slice(at, from), raw, node: null, unit: null });
        at = scan.to;
      }
      this.tail = src.slice(at);
    }
    mapTags(src, (name, tag) => {
      if (name === 'cNvPr') this.lastId = Math.max(this.lastId, numAttr(attrOf(tag, 'id')) ?? 0);
      return tag;
    });
    return [...places].every(([id, path]) => this.find(id, path));
  }

  private find(id: string, path: string): boolean {
    const [index, ...steps] = path.split('/').map(Number);
    const anchor: Anchor | undefined = this.anchors[index];
    if (!anchor) {
      return false;
    }
    anchor.node ??= expand(anchor.raw, true) as Branch;
    const parents: Branch[] = [];
    let node: Node | undefined = anchor.node;
    for (const step of steps) {
      if (!node || isLeaf(node)) {
        return false;
      }
      parents.push(node);
      node = node.children[step];
    }
    if (!node || !isLeaf(node)) {
      return false;
    }
    node.id = id;
    const isSpare = parents.some(({ name }, i) => name === 'Fallback' && parents[i - 1].children.length > 1);
    this.found.set(id, { leaf: node, anchor, parents, isSpare });
    return true;
  }

  // ----- Changing -----

  patch({ before, now, gone }: ObjectEdit): PatchedDrawing {
    const known = new Map(before.map((object) => [object.id, object]));
    const left = new Set(now.map(({ id }) => id));
    const touched = new Set([...this.found.values()].map(({ anchor }) => anchor));
    const thinned = new Set<Anchor>();
    for (const [id, place] of this.found) {
      if (!left.has(id) || gone.has(id)) {
        detach(place);
        thinned.add(place.anchor);
        this.found.delete(id);
      }
    }
    const units = this.unitsOf(now);
    this.checkStacks(units, now);
    /** The elements of objects that are in another group than before, or in none. */
    const loose = new Map<string, string>();
    for (const object of now) {
      const place = this.found.get(object.id);
      if (place) this.patchContent(place, known.get(object.id)!, object);
    }
    for (const anchor of touched) {
      const own = [...this.found].filter(([, place]) => place.anchor === anchor);
      const unit = units.find(({ objects }) => objects.some(({ id }) => id === own[0]?.[0]));
      const isSame =
        unit?.objects.length === own.length &&
        own.every(([id]) => unit.objects.some((object) => object.id === id)) &&
        unit.grouped === anchor.node!.children.some(isGroup);
      if (unit && isSame && isStacked(own, unit.objects)) {
        unit.anchor = anchor;
        anchor.unit = unit;
        this.move(anchor, unit, known, thinned.has(anchor));
        continue;
      }
      for (const [id, place] of own) {
        loose.set(id, place.leaf.xml);
        detach(place);
      }
    }
    this.anchors = this.anchors.filter(
      ({ node }) => !node || node.children.some(({ name }) => !FRAME.has(name)),
    );
    for (const unit of units) {
      unit.anchor ??= this.made(unit, known, loose);
    }
    this.arrange(units.filter(({ anchor }) => anchor !== null));
    return this.result();
  }

  /** `now` as the anchors that are to hold it, bottom first. A group is where its first object is. */
  private unitsOf(now: readonly SheetObject[]): Unit[] {
    const groups = new Map<string, Unit>();
    return now.flatMap((object) => {
      const group = this.found.get(object.id)?.isSpare ? undefined : object.group;
      const known = group === undefined ? undefined : groups.get(group);
      if (known) {
        known.objects.push(object);
        return [];
      }
      const unit = { objects: [object], grouped: group !== undefined, anchor: null };
      if (group !== undefined) groups.set(group, unit);
      return [unit];
    });
  }

  /** A group is in one piece in the file: what lies between its objects and over or under one of them does not any more. */
  private checkStacks(units: readonly Unit[], now: readonly SheetObject[]): void {
    const at = new Map(now.map((object, i) => [object, i]));
    for (const { objects } of units) {
      const own = new Set(objects);
      const first = at.get(objects[0])!;
      for (const object of objects.slice(1)) {
        const box = this.shown.boxOf(object);
        const between = now.slice(first, at.get(object)).filter((other) => !own.has(other));
        if (between.some((other) => isOver(this.shown.boxOf(other), box))) this.ctx.lose(object);
      }
    }
  }

  private patchContent({ leaf, isSpare }: Found, before: SheetObject, now: SheetObject): void {
    const { ctx } = this;
    const isLocked = before.lockPosition !== now.lockPosition || before.lockEdit !== now.lockEdit;
    if (isLocked || (isSpare && isChanged(before, now))) {
      ctx.lose(now);
    }
    if (isSpare || !isChanged(before, now)) {
      return;
    }
    const parts = ctx.parts.get(now);
    if (parts === null) {
      ctx.lose(now);
    }
    leaf.xml = patchElement(leaf.xml, before, now, this.fitting, parts ?? null);
    if (before.chart && now.chart && before.chart !== now.chart) {
      const id = chartIn(leaf.xml);
      if (id === null || !ctx.chart(id, before.chart, now.chart)) ctx.lose(now);
    }
  }

  // ----- Places -----

  /** The box the format places `object` by, which cannot start before the first row or column. */
  private frameOf(object: SheetObject): Box {
    const { x, y } = turnedBox(this.place.boxOf(object), object.rotation ?? 0);
    if (Math.min(x, y) < 0) this.ctx.lose(object);
    return this.place.frameOf(object);
  }

  /** Have an anchor of the file and what is in it lie where the app has its objects now. */
  private move(
    anchor: Anchor,
    { objects, grouped }: Unit,
    known: ReadonlyMap<string, SheetObject>,
    thinned: boolean,
  ): void {
    const node = anchor.node!;
    const moved = objects.filter((object) => {
      const before = known.get(object.id)!;
      return isMoved(before, object) || isTurned(before, object);
    });
    if (moved.length === 0 && !(grouped && thinned)) {
      return;
    }
    if (!grouped) {
      const [object] = objects;
      const before = known.get(object.id)!;
      const { leaf } = this.found.get(object.id)!;
      leaf.xml = placed(leaf.xml, this.place.boxOf(object), before, object, this.fitting);
      const isUpright = [before, object].map(({ rotation }) => !isOnSide(rotation ?? 0));
      if (isMoved(before, object) || isUpright[0] !== isUpright[1]) {
        this.anchorAt(node, this.frameOf(object));
      }
      return;
    }
    const frame = boxOf(parseXml(render(node))!, this.ctx.geometry);
    if (!frame) {
      return;
    }
    const old = this.place.boxOf(frame);
    const step = moved.length === objects.length ? this.commonStep(objects, known) : null;
    if (step && !thinned) {
      this.anchorAt(node, { ...old, x: Math.max(0, old.x + step.x), y: Math.max(0, old.y + step.y) });
      return;
    }
    const boxes = new Map(moved.map((object) => [object.id, object]));
    for (const group of node.children.filter(isGroup)) {
      const now = this.reframe(group, old, boxes, known);
      setCorners(group, this.fitting, now, '');
      this.anchorAt(node, now);
    }
  }

  /** How far all of `objects` went as one, in the file's pixels; null when they did not go together. */
  private commonStep(
    objects: readonly SheetObject[],
    known: ReadonlyMap<string, SheetObject>,
  ): { x: number; y: number } | null {
    const steps = objects.map((object) => {
      const before = known.get(object.id)!;
      const isSame = !isResized(before, object) && !isTurned(before, object);
      const [from, to] = [this.shown.boxOf(before), this.shown.boxOf(object)];
      return isSame ? { before, object, from, x: to.x - from.x, y: to.y - from.y } : null;
    });
    const [first] = steps;
    const isOne =
      first !== null &&
      steps.every((step) => step && Math.abs(step.x - first.x) < 0.5 && Math.abs(step.y - first.y) < 0.5);
    if (!isOne) {
      return null;
    }
    // The cells of the outermost objects say where the group is.
    const all = steps.flatMap((step) => step ?? []);
    const leftmost = all.reduce((a, b) => (b.from.x < a.from.x ? b : a));
    const topmost = all.reduce((a, b) => (b.from.y < a.from.y ? b : a));
    return {
      x: this.place.boxOf(leftmost.object).x - this.place.boxOf(leftmost.before).x,
      y: this.place.boxOf(topmost.object).y - this.place.boxOf(topmost.before).y,
    };
  }

  /**
   * Place the objects `moved` in the group `node`, which filled `frame`, and
   * return the box around all that is in it now.
   */
  private reframe(
    node: Branch,
    frame: Box,
    moved: ReadonlyMap<string, SheetObject>,
    known: ReadonlyMap<string, SheetObject>,
  ): Box {
    const space = spaceOf(node, frame);
    const boxes: Box[] = [];
    for (const [i, own] of node.children.entries()) {
      if (FRAME.has(own.name)) {
        continue;
      }
      const object = isLeaf(own) && own.id !== undefined ? moved.get(own.id) : undefined;
      if (object && isLeaf(own)) {
        const box = space.within(this.place.boxOf(object));
        node.children[i] = Object.assign(own, {
          xml: placed(own.xml, box, known.get(object.id)!, object, this.fitting),
        });
        boxes.push(this.frameOf(object));
        continue;
      }
      const inside = innerBox(own);
      if (!inside) {
        continue;
      }
      const box = space.outside(inside);
      if (isGroup(own)) {
        const now = this.reframe(own, box, moved, known);
        setCorners(own, this.fitting, space.within(now), '');
        boxes.push(now);
      } else {
        boxes.push(box);
      }
    }
    const now = boxes.length > 0 ? around(boxes) : frame;
    setCorners(node, this.fitting, space.within(now), 'ch');
    return now;
  }

  /** Give the anchor `node` the box `frame`, in its own way. */
  private anchorAt(node: Branch, frame: Box): void {
    const { x, y, width, height } = frame;
    const size = element('xdr:ext', { cx: emu(width), cy: emu(height) });
    const made =
      node.name === 'twoCellAnchor'
        ? [this.place.corner('from', x, y), this.place.corner('to', x + width, y + height)]
        : node.name === 'absoluteAnchor'
          ? [element('xdr:pos', { x: emu(x), y: emu(y) }), size]
          : [this.place.corner('from', x, y), size];
    for (const xml of made) {
      const own = this.fitting.child(xml);
      const at = node.children.findIndex(({ name }) => name === own.name);
      if (at >= 0) node.children[at] = own;
    }
  }

  /** A new anchor for `unit`, with the elements its objects have in the file; null when none can be written. */
  private made(
    { objects, grouped }: Unit,
    known: ReadonlyMap<string, SheetObject>,
    loose: ReadonlyMap<string, string>,
  ): Anchor | null {
    const { place, fitting, ctx } = this;
    const written = objects.flatMap((object) => {
      const own = loose.get(object.id);
      const box = place.boxOf(object);
      if (own !== undefined) {
        return [{ object, xml: placed(own, box, known.get(object.id)!, object, fitting) }];
      }
      const parts = ctx.parts.get(object);
      if (!parts || object.lockPosition || object.lockEdit) {
        ctx.lose(object);
      }
      return parts ? [{ object, xml: objectXml(object, box, (this.lastId += 1), parts) }] : [];
    });
    if (written.length === 0) {
      return null;
    }
    const frame = around(written.map(({ object }) => this.frameOf(object)));
    const members = written.map(({ xml }) => xml);
    const id = grouped ? (this.lastId += 1) : 0;
    const content = grouped ? groupXml(frame, id, `Group ${id}`, members) : members[0];
    const raw = this.fitting.child(place.anchor(frame, content));
    // The objects are found again in the order they were written.
    const node = expand(raw, true) as Branch;
    const leaves = (grouped ? node.children.find(isGroup)! : node).children.filter(
      (own): own is Leaf => isLeaf(own) && !FRAME.has(own.name),
    );
    leaves.forEach((leaf, i) => (leaf.id = written[i].object.id));
    return { gap: '', raw, node, unit: null };
  }

  // ----- Order -----

  /** Put the anchors in the order of `units`, and leave the others where they are. */
  private arrange(units: readonly Unit[]): void {
    const kept = units.filter(({ anchor }) => this.anchors.includes(anchor!));
    const inOrder = kept.values();
    this.anchors = this.anchors.map((anchor) => {
      const unit = anchor.unit && inOrder.next().value;
      return unit ? { ...unit.anchor!, gap: anchor.gap, unit } : anchor;
    });
    const placeOf = (unit: Unit | undefined): number =>
      this.anchors.findIndex((anchor) => anchor.unit === unit);
    units.forEach((unit, i) => {
      if (kept.includes(unit)) {
        return;
      }
      const after = kept.length > 0 ? units.slice(i).find((own) => kept.includes(own)) : undefined;
      const at = i > 0 ? placeOf(units[i - 1]) + 1 : after ? placeOf(after) : this.anchors.length;
      this.anchors.splice(at, 0, { ...unit.anchor!, unit });
    });
  }

  private result(): PatchedDrawing {
    const places = new Map<string, string>();
    const visit = (node: Node, path: string): void => {
      if (isLeaf(node)) {
        if (node.id !== undefined) places.set(node.id, path);
      } else {
        node.children.forEach((own, i) => visit(own, `${path}/${i}`));
      }
    };
    this.anchors.forEach(({ node }, i) => node && visit(node, String(i)));
    const all = this.anchors.map(({ gap, raw, node }) => gap + (node ? render(node) : raw.xml));
    return { xml: this.head + all.join('') + this.tail, isUsed: this.anchors.length > 0, places };
  }
}

/** Take an object out of what it is in, along with a group or a choice that has nothing else. */
function detach({ leaf, parents }: Found): void {
  let gone: Node = leaf;
  for (const parent of [...parents].reverse()) {
    parent.children = parent.children.filter((own) => own !== gone);
    const isChoice =
      parent.name === 'Choice' || parent.name === 'Fallback' || parent.name === 'AlternateContent';
    if (!isChoice && parent.children.some(({ name }) => !FRAME.has(name))) {
      return;
    }
    gone = parent;
  }
}

// ----- Groups -----

/** Have the elements of a group be in the order of `objects`; false when that takes other groups inside it. */
function isStacked(
  own: ReadonlyArray<readonly [id: string, found: Found]>,
  objects: readonly SheetObject[],
): boolean {
  if (own.every(([id], i) => id === objects[i].id)) {
    return true;
  }
  const byId = new Map(own);
  const holder = own[0][1].parents[own[0][1].parents.length - 1];
  if (own.some(([, { parents }]) => parents[parents.length - 1] !== holder)) {
    return false;
  }
  const leaves = objects.map(({ id }) => byId.get(id)!.leaf);
  holder.children = holder.children.map((node) =>
    isLeaf(node) && node.id !== undefined && byId.has(node.id) ? leaves.shift()! : node,
  );
  return true;
}

/** The box in the `<a:xfrm>` of an object, a turned one's as it fills it, or of a group, in the space it is in. */
function innerBox(node: Node, space: '' | 'ch' = ''): Box | null {
  const props = isLeaf(node) ? node : node.children.find(({ name }) => name === 'grpSpPr');
  const root = props && isLeaf(props) ? parseXml(props.xml) : null;
  const xfrm = root && (descend(root, 'spPr', 'xfrm') ?? child(root, 'xfrm'));
  const off = child(xfrm ?? undefined, space === '' ? 'off' : 'chOff');
  const ext = child(xfrm ?? undefined, space === '' ? 'ext' : 'chExt');
  const px = (value: string | undefined): number => (numAttr(value) ?? 0) / EMU;
  if (!off || !ext) {
    return null;
  }
  const box = { x: px(off.attrs.x), y: px(off.attrs.y), width: px(ext.attrs.cx), height: px(ext.attrs.cy) };
  return isLeaf(node)
    ? turnedBox(box, ((((numAttr(xfrm?.attrs.rot) ?? 0) / 60_000) % 360) + 360) % 360)
    : box;
}

/** How the space inside the group `node` lies over the worksheet, where the group fills `frame`. */
function spaceOf(node: Node, frame: Box): { within(box: Box): Box; outside(box: Box): Box } {
  const own = innerBox(node, 'ch') ?? frame;
  const scaleX = own.width > 0 && frame.width > 0 ? frame.width / own.width : 1;
  const scaleY = own.height > 0 && frame.height > 0 ? frame.height / own.height : 1;
  return {
    within: ({ x, y, width, height }) => ({
      x: own.x + (x - frame.x) / scaleX,
      y: own.y + (y - frame.y) / scaleY,
      width: width / scaleX,
      height: height / scaleY,
    }),
    outside: ({ x, y, width, height }) => ({
      x: frame.x + (x - own.x) * scaleX,
      y: frame.y + (y - own.y) * scaleY,
      width: width * scaleX,
      height: height * scaleY,
    }),
  };
}

/** Set the box of a group, or with `ch` the space of what is in it. */
function setCorners(node: Branch, fitting: Fitting, box: Box, space: '' | 'ch'): void {
  const props = node.children.find(({ name }) => name === 'grpSpPr');
  if (props && isLeaf(props)) {
    props.xml = onChild(props.xml, ['xfrm'], 'xfrm', (known) => ({
      name: 'xfrm',
      xml: withCorners(known ?? fitting.fit('<a:xfrm/>'), box, fitting, space),
    }));
  }
}
