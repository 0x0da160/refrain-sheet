// SPDX-License-Identifier: MIT
/** The hyperlinks of a worksheet part as the app's links. */
import { placeTarget } from '../../../link-target';
import {
  type LinkGoal,
  MAX_LINK_TARGET,
  MAX_LINK_TIP,
  type SheetLink,
  tidyLinks,
} from '../../../workbook/sheet/links';
import { type Area, clipArea, readArea } from '../area';
import { readOperand } from '../cell-reader';
import type { FormulaScope } from './formula';
import type { Relationship } from '../package';

/** The attributes of a `hyperlink` element, by their names without a prefix. */
type HyperlinkAttrs = Readonly<{
  ref?: string;
  /** The relationship with the address. */
  id?: string;
  location?: string;
  tooltip?: string;
}>;

export interface LinkSource {
  /** The relationship of the worksheet part with this id. */
  relationship(id: string): Relationship | undefined;
  /** What places in the file may be named by. */
  scope: FormulaScope;
  rowCount: number;
  columnCount: number;
}

/** A link of the file: the cells it is for, and the one the app has for it, or null. */
export interface FileLink {
  readonly area: Area | null;
  readonly link: SheetLink | null;
}

/** The place `location` names, by the names the worksheets have in the app; as it is where that is not known. */
function placeNamed(location: string, scope: FormulaScope): string {
  const operand = readOperand(location, scope);
  return operand && 'area' in operand ? placeTarget(operand.area.sheet, operand.area) : `#${location}`;
}

/** Where a link of the file leads in the app, or null for one that leads nowhere. */
export function goalOf(
  { id, location = '', tooltip = '' }: HyperlinkAttrs,
  source: Pick<LinkSource, 'relationship' | 'scope'>,
): LinkGoal | null {
  const relationship = id === undefined ? undefined : source.relationship(id);
  const isLink = relationship?.external || relationship?.target.startsWith('#');
  const address = isLink ? relationship!.target : '';
  const place = location.replace(/^#/, '');
  const target =
    address === '' || address.startsWith('#')
      ? (place || address.slice(1)) && placeNamed(place || address.slice(1), source.scope)
      : place === '' || address.includes('#')
        ? address
        : `${address}#${place}`;
  if (target === '' || target.length > MAX_LINK_TARGET) {
    return null;
  }
  const tip = tooltip.slice(0, MAX_LINK_TIP);
  return tip === '' ? { target } : { target, tip };
}

/**
 * What each of the `hyperlink` elements is on a worksheet of the source's
 * size. Of links that share cells only the first is one in the app.
 */
export function readLinks(elements: readonly HyperlinkAttrs[], source: LinkSource): FileLink[] {
  const found = elements.map((attrs): FileLink => {
    const area = readArea(attrs.ref);
    const shown = area && clipArea(area, source.rowCount, source.columnCount);
    const goal = shown && goalOf(attrs, source);
    return { area, link: goal && { ...shown, ...goal } };
  });
  const links = found.flatMap(({ link }) => link ?? []);
  const kept = new Set(tidyLinks(links, source.rowCount, source.columnCount));
  return found.map(({ area, link }) => ({ area, link: link && kept.has(link) ? link : null }));
}
