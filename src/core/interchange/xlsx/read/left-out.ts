// SPDX-License-Identifier: MIT
/**
 * What a worksheet shows in other applications that the app has no place
 * for. None of it is read, and it stays in the file when changes are saved
 * into it: this only finds out that it is there, so that the user is told.
 */
import type { LossLog, XlsxImportLossKind } from '../losses';
import type { XlsxPackage } from '../package';
import { boolAttr, child, childrenOf, descend, descendants, numAttr, type XmlNode } from '../xml';

/** What the first versions of the format call the kinds of a form control, among the shapes of comments. */
const CONTROLS =
  /\sObjectType\s*=\s*["'](?:Button|Checkbox|Dialog|Drop|Edit|GBox|Label|List|Radio|Scroll|Spin)["']/g;

/** The elements `name` in or beside the elements `list` of the worksheet, each object once: a file may say it twice, for older applications. */
function objectsIn(parts: ReadonlyMap<string, readonly XmlNode[]>, list: string, name: string): XmlNode[] {
  const nodes = [...(parts.get(list) ?? []), ...(parts.get('AlternateContent') ?? [])];
  const byId = new Map<string, XmlNode>();
  for (const node of nodes.flatMap((own) => descendants(own, name))) {
    const id = node.attrs.shapeId ?? '';
    if (!byId.has(id)) byId.set(id, node);
  }
  return [...byId.values()];
}

export function tellLeftOut(
  losses: LossLog,
  pack: XlsxPackage,
  parts: ReadonlyMap<string, readonly XmlNode[]>,
  { name, path }: { name: string; path: string },
): void {
  const tell = (kind: XlsxImportLossKind, objects: readonly XmlNode[], count = objects.length): void => {
    const from = descendants(objects[0], 'from')[0];
    const at = (own: string): number => numAttr(child(from, own)?.text) ?? -1;
    losses.add(kind, name, at('row'), at('col'), count);
  };
  const controls = objectsIn(parts, 'controls', 'control');
  const shapes = parts.has('legacyDrawing') ? pack.partOfType(path, 'vmldrawing') : null;
  const older = shapes === null ? 0 : (pack.text(shapes)?.match(CONTROLS)?.length ?? 0);
  tell('control', controls, Math.max(controls.length, older));
  tell('embedded', objectsIn(parts, 'oleObjects', 'oleObject'));
  tell('background', parts.get('picture') ?? []);
  tell('headerPicture', parts.get('legacyDrawingHF') ?? []);

  const view = childrenOf(parts.get('sheetViews')?.[0], 'sheetView')[0]?.attrs ?? {};
  const isOther =
    boolAttr(view.rightToLeft) || boolAttr(view.showFormulas) || !boolAttr(view.showRowColHeaders, true);
  losses.add('sheetView', name, -1, -1, isOther ? 1 : 0);
}

/** Whether a picture has looks the app does not draw: another form than a rectangle, other colors, a shadow. */
export function isPictureOther(node: XmlNode): boolean {
  const props = child(node, 'spPr');
  const form = child(props, 'prstGeom')?.attrs.prst ?? 'rect';
  const isFilled = (name: string): boolean => (child(props, name)?.children.length ?? 0) > 0;
  const recolored = descend(node, 'blipFill', 'blip')?.children.some(({ name }) => name !== 'extLst');
  return (
    form !== 'rect' ||
    child(props, 'custGeom') !== undefined ||
    ['effectLst', 'effectDag', 'sp3d'].some(isFilled) ||
    recolored === true
  );
}
