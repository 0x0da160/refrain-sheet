// SPDX-License-Identifier: MIT
/** What every way to show a comparison has in common. */
import { number } from '../../app/commands/compare/wording';
import { t } from '../../app/i18n';
import type { ComparePreferences } from '../../app/prefs/compare';
import { linkButton } from '../components/button';
import { el } from '../dom';
import type { CompareSession, Fold } from './session';

/** One way to show a comparison, in the middle of its tab. */
export interface CompareBody {
  readonly element: HTMLElement;
  /** How far it is scrolled; kept when it is drawn again. */
  scroll: { top: number; left: number };
  /** Bring a change into the middle, marked as the one in front. */
  goTo(at: number): void;
  /** The room for it changed. */
  resize(): void;
}

/** What a body is drawn from and tells back to. */
export interface BodyContext {
  readonly session: CompareSession;
  readonly preferences: ComparePreferences;
  /** The comparison is at a phone's width. */
  readonly narrow: boolean;
  /** A change was pressed. */
  onPick(at: number): void;
  /** A change in a list was pressed: show it in the table. */
  onOpen(at: number): void;
  /** Folded rows were asked for. */
  onUnfold(fold: Fold): void;
}

/** The scrolling part of a body, reached with the keyboard. */
export const scrollRegion = (className: string, label: string): HTMLElement =>
  el('div', {
    className: `compare-view ${className}`,
    attrs: { tabindex: '0', role: 'region', 'aria-label': label },
  });

/** The line that stands for folded rows, and opens them. */
export const foldButton = ({ onUnfold }: BodyContext, fold: Fold): HTMLElement =>
  linkButton({
    label: t(fold.same ? 'compare.fold' : 'compare.fold.hidden', { n: number(fold.count) }),
    className: 'compare-fold',
    onClick: () => onUnfold(fold),
  });

/** The number of a row in its file, from 1; empty where the file does not have it. */
export const rowNumber = (row: number | null): HTMLElement =>
  el('span', { className: 'compare-number', text: row === null ? '' : String(row + 1) });
