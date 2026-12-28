// SPDX-License-Identifier: MIT
/** The pieces every way to show a comparison draws: the sign of a change, and a value with its difference. */
import { compareWords, type Stretch } from '../../core/compare/lines';
import { withInvisibleShown, withSpacesShown } from '../../core/compare/loose';
import type { Step, StepKind } from '../../core/compare/tables';
import type { CompareLevel, ComparePalette } from '../../app/prefs/compare';
import type { CompareSide } from '../../app/state/comparisons';
import { t } from '../../app/i18n';
import { el } from '../dom';
import type { CompareSession } from './session';
import { CHANGE_SIGNS, kindName } from './words';

const SIGNS = new Map<StepKind, string>(CHANGE_SIGNS);

/** The badge a kind of change is drawn on outside the comparison itself, by the colours chosen. */
const BADGES: Record<ComparePalette, Partial<Record<StepKind, string>>> = {
  greenRed: { changed: 'warning', added: 'success', removed: 'danger', moved: 'info' },
  blueOrange: { added: 'info', removed: 'warning' },
};

/** `text` on the badge of `kind`: its sign, or the name of the file whose rows have that colour. */
export const kindBadge = (
  kind: StepKind,
  palette: ComparePalette,
  text = SIGNS.get(kind) ?? '',
): HTMLElement => el('span', { className: `badge badge-${BADGES[palette][kind] ?? 'outlined'}`, text });

/** The sign of a kind of change, in its colour. */
export const kindSign = (kind: StepKind): HTMLElement =>
  el('span', {
    className: `compare-sign ${kind}`,
    text: SIGNS.get(kind) ?? '',
    attrs: { 'aria-hidden': 'true' },
  });

/** The sign of one row, named for screen readers; a changed row that moved too says both. */
export function stepSign(session: CompareSession, step: Step): HTMLElement {
  const kind = session.shownKind(step);
  if (kind === 'same') {
    return el('span', { className: 'compare-sign same' });
  }
  const alsoMoved = step.moved && kind !== 'moved' && !session.hidden.has('moved');
  const name = alsoMoved ? t('compare.kind.andMoved', { kind: kindName(kind) }) : kindName(kind);
  return el('span', {
    className: `compare-sign ${kind}`,
    text: (SIGNS.get(kind) ?? '') + (alsoMoved ? (SIGNS.get('moved') ?? '') : ''),
    attrs: { role: 'img', 'aria-label': name, 'data-tooltip': name },
  });
}

function stretchNodes(stretches: readonly Stretch[], side: CompareSide): Node[] {
  return stretches.map(({ text, same }) =>
    same
      ? document.createTextNode(text)
      : el('mark', { className: `compare-word ${side}`, text: withInvisibleShown(text) }),
  );
}

/** One line of two texts, with the words marked that the other does not have. */
export function lineNodes(left: string, right: string, side: CompareSide, cells: boolean): Node[] {
  return stretchNodes(compareWords(left, right, cells)[side], side);
}

/** A value of a changed cell: its words marked, or its spaces drawn when only the writing differs. */
export function cellNodes(
  left: string,
  right: string,
  side: CompareSide,
  isValue: boolean,
  level: CompareLevel,
): Node[] {
  const value = side === 'left' ? left : right;
  return isValue && level === 'text'
    ? stretchNodes(compareWords(left, right)[side], side)
    : [document.createTextNode(withSpacesShown(value))];
}
