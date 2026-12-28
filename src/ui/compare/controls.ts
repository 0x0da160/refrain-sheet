// SPDX-License-Identifier: MIT
/** The bars round a comparison: how it is shown, the two files, what was found, and the phone's bar. */
import { ArrowDown, ArrowLeftRight, ArrowUp, Layers, SlidersHorizontal, type IconNode } from 'lucide';
import { comparedSheet, writtenAs, type CompareAs } from '../../app/commands/compare/content';
import { t } from '../../app/i18n';
import {
  COMPARE_LAYOUTS,
  COMPARE_RANGES,
  type CompareLayout,
  type ComparePalette,
  type ComparePreferences,
  type CompareRange,
} from '../../app/prefs/compare';
import {
  comparedDocument,
  comparedName,
  type ComparedFile,
  type CompareSide,
} from '../../app/state/comparisons';
import { displayShortcut, isMacPlatform } from '../../app/shortcuts';
import { isWorkbook } from '../../core/editor-document';
import type { StepKind } from '../../core/compare/tables';
import { barButton, iconButton, linkButton, partButton } from '../components/button';
import { formSegments } from '../dialogs/form-layout';
import { el } from '../dom';
import { createIcon } from '../icon';
import { tooltipAttrs } from '../tooltip';
import { kindBadge } from './cells';
import type { CompareSession } from './session';
import { CHANGE_SIGNS, fileDifferences, kindName, number, remarksOn, type Remark } from './words';

/** What the bars and the settings ask the comparison to do. */
export interface CompareActions {
  compareAs(as: CompareAs): void;
  setPreferences(changes: Partial<ComparePreferences>): void;
  setFront(side: CompareSide): void;
  toggleKind(kind: StepKind): void;
  swap(): void;
  step(by: 1 | -1): void;
  openFile(side: CompareSide): void;
  openSettings(): void;
  follow(remark: Remark): void;
  showAllRemarks(): void;
}

/** The ways to show this comparison: text has no list of cells, and a phone no room for two tables. */
function layoutsOf(session: CompareSession, narrow: boolean): CompareLayout[] {
  return COMPARE_LAYOUTS.filter(
    (layout) => !(layout === 'list' && session.as === 'text') && !(layout === 'side' && narrow),
  );
}

/** The layout in use: the preferred one, or the nearest that this comparison has. */
export function layoutOf(
  session: CompareSession,
  preferences: ComparePreferences,
  narrow: boolean,
): CompareLayout {
  const wanted = narrow ? preferences.phoneLayout : preferences.layout;
  return layoutsOf(session, narrow).includes(wanted) ? wanted : 'one';
}

function layoutName(layout: CompareLayout, as: CompareAs, narrow: boolean): string {
  if (layout === 'one' && as === 'text') return t('compare.layout.oneText');
  return t(layout === 'list' && narrow ? 'compare.layout.cards' : `compare.layout.${layout}`);
}

/**
 * The choices that stand both in the bar and, on a phone, in the settings;
 * `place` keeps the two groups of radio buttons apart.
 */
export class CompareChoices {
  constructor(
    private readonly session: CompareSession,
    private readonly preferences: ComparePreferences,
    private readonly narrow: boolean,
    private readonly actions: CompareActions,
    private readonly place: string,
  ) {}

  /** As tables or as texts, for files that are both; else null. */
  as(): HTMLElement | null {
    const { ways, as } = this.session;
    if (ways.length < 2) return null;
    const names = ways.map((way) => [way, t(`compare.as.${way}`)] as const);
    return formSegments(t('compare.as'), `compare-as-${this.place}`, names, as, (way) =>
      this.actions.compareAs(way),
    );
  }

  layout(): HTMLElement {
    const { session, narrow, preferences } = this;
    const names = layoutsOf(session, narrow).map(
      (layout) => [layout, layoutName(layout, session.as, narrow)] as const,
    );
    return formSegments(
      t('compare.layout'),
      `compare-layout-${this.place}`,
      names,
      layoutOf(session, preferences, narrow),
      (layout) => this.actions.setPreferences(narrow ? { phoneLayout: layout } : { layout }),
    );
  }

  range(): HTMLElement {
    const names = COMPARE_RANGES.map((range): [CompareRange, string] => [range, t(`compare.range.${range}`)]);
    return formSegments(
      t('compare.range'),
      `compare-range-${this.place}`,
      names,
      this.preferences.range,
      (range) => this.actions.setPreferences({ range }),
    );
  }

  front(): HTMLElement {
    const names = (['left', 'right'] as const).map((side) => [side, t(`compare.${side}`)] as const);
    return formSegments(
      t('compare.front'),
      `compare-front-${this.place}`,
      names,
      this.session.front,
      (side) => this.actions.setFront(side),
    );
  }
}

/** Which change is in front, of how many. */
export const positionText = (session: CompareSession): string => {
  const stops = session.changeStops();
  const here = stops.indexOf(session.at);
  return `${here < 0 ? '–' : number(here + 1)} / ${number(stops.length)}`;
};

const position = (session: CompareSession): HTMLElement =>
  el('span', {
    className: 'compare-position',
    text: positionText(session),
    attrs: tooltipAttrs(t('compare.position')),
  });

/** The bar above a comparison, where there is room for it. */
export function controlBar(
  session: CompareSession,
  preferences: ComparePreferences,
  actions: CompareActions,
): HTMLElement {
  const choices = new CompareChoices(session, preferences, false, actions, 'bar');
  const layout = layoutOf(session, preferences, false);
  const as = choices.as();
  const go = (by: 1 | -1, icon: IconNode, name: string): HTMLElement =>
    iconButton({
      label: t(`compare.${name}`),
      tooltip: t(`compare.${name}.key`, {
        key: displayShortcut(by > 0 ? 'Alt+↓' : 'Alt+↑', isMacPlatform()),
      }),
      icon,
      attrs: { id: `compare-${name}` },
      onClick: () => actions.step(by),
    });
  return el(
    'div',
    { className: 'compare-bar', attrs: { role: 'toolbar', 'aria-label': t('compare.tools') } },
    [
      ...(as ? [as] : []),
      choices.layout(),
      ...(layout === 'flip' ? [choices.front()] : []),
      ...(layout === 'list' ? [] : [choices.range()]),
      barButton({
        label: t('compare.settings'),
        icon: SlidersHorizontal,
        attrs: { id: 'compare-settings', 'aria-haspopup': 'dialog' },
        onClick: () => actions.openSettings(),
      }),
      el('span', { className: 'compare-steps' }, [
        go(-1, ArrowUp, 'previous'),
        position(session),
        go(1, ArrowDown, 'next'),
      ]),
    ],
  );
}

/** How much of the end of a long name is never cut off. */
const NAME_END = 14;

/** A file name whose end stays readable: two compared files often differ only there. */
function shortenable(name: string): HTMLElement {
  const letters = Array.from(name);
  const end = letters.length > NAME_END * 2 ? letters.splice(-NAME_END) : [];
  return el('span', { className: 'compare-file-label' }, [
    el('span', { className: 'compare-file-start', text: letters.join('') }),
    el('span', { text: end.join('') }),
  ]);
}

function fileName(
  file: ComparedFile,
  side: CompareSide,
  palette: ComparePalette,
  actions: CompareActions,
): HTMLElement {
  const name = comparedName(file);
  const doc = comparedDocument(file);
  const written = writtenAs(file);
  const about: Node[] = [];
  if (isWorkbook(doc) && doc.sheets.length > 1) {
    about.push(el('span', { className: 'compare-file-sheet', text: comparedSheet(file)?.name ?? '' }));
  }
  if (written) {
    const text = [t(`encoding.${written.encoding}`), t(`compare.lineEndings.${written.lineEndings}`)];
    about.push(el('span', { className: 'compare-file-about', text: text.join(' · ') }));
  }
  const open = linkButton({
    label: name,
    className: 'compare-file-name',
    attrs: { id: `compare-file-${side}`, 'data-tooltip': t('compare.openFile', { name }) },
    onClick: () => actions.openFile(side),
  });
  open.querySelector('.button-label')?.replaceChildren(shortenable(name));
  return el('div', { className: `compare-file ${side}` }, [
    kindBadge(side === 'left' ? 'removed' : 'added', palette, t(`compare.${side}`)),
    open,
    ...about,
  ]);
}

/** The names of the two files, each above its side, with the button between them that swaps them. */
export function fileNames(
  { comparison }: CompareSession,
  { palette }: ComparePreferences,
  actions: CompareActions,
): HTMLElement {
  return el('div', { className: 'compare-files' }, [
    fileName(comparison.left, 'left', palette, actions),
    iconButton({
      label: t('compare.swap'),
      icon: ArrowLeftRight,
      attrs: { id: 'compare-swap' },
      onClick: () => actions.swap(),
    }),
    fileName(comparison.right, 'right', palette, actions),
  ]);
}

/** How many of each kind of change there are; pressing one shows or hides them. */
export function foundKinds(
  session: CompareSession,
  { palette }: ComparePreferences,
  actions: CompareActions,
): HTMLElement {
  const chips = CHANGE_SIGNS.filter(([kind]) => session.counts[kind] > 0).map(([kind]) => {
    const shown = !session.hidden.has(kind);
    const chip = barButton({
      label: t('compare.found', { kind: kindName(kind), n: number(session.counts[kind]) }),
      className: 'compare-kind',
      attrs: {
        id: `compare-kind-${kind}`,
        'aria-pressed': String(shown),
        'data-tooltip': t(shown ? 'compare.hideKind' : 'compare.showKind', { kind: kindName(kind) }),
      },
      onClick: () => actions.toggleKind(kind),
    });
    const badge = kindBadge(kind, palette);
    badge.setAttribute('aria-hidden', 'true');
    chip.prepend(badge);
    return chip;
  });
  const about = fileDifferences(session).map((text) =>
    el('span', { className: 'compare-file-difference', text }),
  );
  return el('div', { className: 'compare-found' }, [...chips, ...about]);
}

/** How many remarks show before the rest is asked for. */
const REMARKS_SHOWN = 2;

export function remarkLines(session: CompareSession, narrow: boolean, actions: CompareActions): HTMLElement {
  const remarks = remarksOn(session);
  const shown = session.allRemarks ? remarks.length : narrow ? 1 : REMARKS_SHOWN;
  const lines: HTMLElement[] = remarks.slice(0, shown).map((remark) => {
    const line = el('p', { className: 'compare-remark' }, [el('span', { text: remark.text })]);
    const { action } = remark;
    if (action) {
      line.append(
        linkButton({
          label: action.label,
          attrs: { id: `compare-remark-${action.run}` },
          onClick: () => actions.follow(remark),
        }),
      );
    }
    return line;
  });
  const more = remarks.length - lines.length;
  if (more > 0) {
    lines.push(
      linkButton({
        label: t('compare.moreRemarks', { n: more }),
        onClick: () => actions.showAllRemarks(),
      }),
    );
  }
  return el('div', { className: 'compare-remarks' }, lines);
}

/** The bar at the bottom of a phone, in place of the action bar for a file. */
export function phoneBar(
  session: CompareSession,
  layout: CompareLayout,
  actions: CompareActions,
): HTMLElement {
  const button = (name: string, label: string, icon: IconNode, onClick: () => void): HTMLElement => {
    const node = partButton('action-bar-button', { attrs: { id: `compare-phone-${name}` } }, [
      createIcon(icon, '', 20),
      el('span', { className: 'action-bar-label', text: label }),
    ]);
    node.addEventListener('click', onClick);
    return node;
  };
  const other: CompareSide = session.front === 'left' ? 'right' : 'left';
  return el(
    'div',
    { className: 'compare-phone-bar', attrs: { role: 'toolbar', 'aria-label': t('compare.tools') } },
    [
      button('previous', t('compare.previous'), ArrowUp, () => actions.step(-1)),
      position(session),
      button('next', t('compare.next'), ArrowDown, () => actions.step(1)),
      ...(layout === 'flip'
        ? [button('front', t(`compare.show.${other}`), Layers, () => actions.setFront(other))]
        : []),
      button('settings', t('compare.settings.phone'), SlidersHorizontal, () => actions.openSettings()),
    ],
  );
}
