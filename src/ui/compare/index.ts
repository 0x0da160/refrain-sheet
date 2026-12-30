// SPDX-License-Identifier: MIT
/**
 * The tab that compares two files (Data > Compare Two Files…, or two files
 * dropped together). It takes the place of the sheet while a comparison is in
 * front (`ComparisonsState`), draws what its session holds, and changes
 * neither file.
 */
import type { Commands } from '../../app/commands';
import { t } from '../../app/i18n';
import { isPhoneWidth } from '../../app/phone-layout';
import {
  getComparePreferences,
  setComparePreferences,
  type ComparePreferences,
} from '../../app/prefs/compare';
import type { AppState } from '../../app/state';
import type { Comparison } from '../../app/state/comparisons';
import { sliceTimer } from '../../core/scheduler';
import { oneAtATime, textButton } from '../components/button';
import { emptyState } from '../components/empty-state';
import { clearChildren, el } from '../dom';
import { scrollRegion, type BodyContext, type CompareBody } from './body';
import { CardsView, ListView } from './changes-view';
import { controlBar, fileNames, foundKinds, layoutOf, phoneBar, positionText, remarkLines } from './controls';
import { overviewStrip } from './overview';
import { CompareSession } from './session';
import { CompareSettingsPanel, type SettingsActions } from './settings-panel';
import { TableView } from './table-view';
import { TextView } from './text-view';
import { describeChange, fileDifferences, verdict } from './words';

/** A comparison that takes longer than this says that it is working. */
const BUSY_AFTER_MS = 250;

export class CompareView {
  readonly element: HTMLElement;
  readonly settings: CompareSettingsPanel;
  private readonly sessions = new WeakMap<Comparison, CompareSession>();
  private session: CompareSession | null = null;
  private body: CompareBody | null = null;
  private readonly bodyBox = el('div', { className: 'compare-body' });
  private readonly status = el('div', { className: 'compare-status', attrs: { role: 'status' } });
  /** The width class the comparison was drawn for. */
  private narrow = false;
  private readonly actions: SettingsActions;

  constructor(
    private readonly state: AppState,
    private readonly commands: Commands,
  ) {
    this.element = el('section', { className: 'compare' });
    this.element.hidden = true;
    this.actions = this.buildActions();
    this.settings = new CompareSettingsPanel(this.actions, () => this.keepInView());
    window.addEventListener('keydown', (event) => this.onKeyDown(event));
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => this.onResize()).observe(this.bodyBox);
    }
  }

  /** Show the comparison in front, or nothing while a file or the home screen is. */
  refresh(): void {
    const comparison = this.state.comparisons.active;
    this.element.hidden = comparison === null;
    if (!comparison) {
      this.settings.close();
      this.session = null;
      this.body = null;
      clearChildren(this.element);
      clearChildren(this.bodyBox);
      return;
    }
    let session = this.sessions.get(comparison);
    if (!session) {
      session = new CompareSession(comparison);
      session.changedColumnsOnly = isPhoneWidth();
      this.sessions.set(comparison, session);
    }
    const appeared = this.session !== session;
    this.session = session;
    if (session.result === null || session.outdated) {
      void this.compute();
    } else {
      this.draw(!appeared);
    }
  }

  // ----- Comparing -----

  /** Compare again, and stay at the change that was in front where it still is one. */
  private async compute(): Promise<void> {
    const { session } = this;
    if (!session) return;
    const place = session.lineOf(session.at);
    if (session.outdated) session.forgetFiles();
    if (session.result === null) this.draw(false);
    this.element.setAttribute('aria-busy', 'true');
    const late = setTimeout(() => {
      if (this.session === session) this.status.textContent = t('compare.working');
    }, BUSY_AFTER_MS);
    let done = false;
    try {
      done = await session.compute(sliceTimer());
    } catch (err) {
      // A table too large for the memory left; the files themselves are untouched.
      console.error(err);
      clearChildren(this.bodyBox);
      this.bodyBox.append(emptyState(t('compare.failed')));
    } finally {
      clearTimeout(late);
    }
    if (!done || this.session !== session) return;
    this.element.removeAttribute('aria-busy');
    const at = place ? session.nearestTo(place) : -1;
    this.draw(true);
    if (at >= 0) this.goTo(at);
  }

  // ----- Drawing -----

  /** Draw everything again with the same button focused; with `stay`, scrolled to the same place. */
  private draw(stay: boolean): void {
    const { session } = this;
    if (!session) return;
    const preferences = getComparePreferences();
    this.narrow = isPhoneWidth();
    const focused = document.activeElement?.id ?? '';
    const { element, narrow, actions } = this;
    const layout = layoutOf(session, preferences, narrow);
    const scroll = stay && layout === element.dataset.layout ? this.body?.scroll : undefined;
    element.dataset.palette = preferences.palette;
    element.dataset.level = preferences.level;
    element.dataset.layout = layout;
    element.setAttribute('aria-label', t('compare.region'));
    clearChildren(element);
    element.append(
      ...(narrow ? [] : [controlBar(session, preferences, actions)]),
      fileNames(session, preferences, actions),
      foundKinds(session, preferences, actions),
      remarkLines(session, narrow, actions),
      this.bodyBox,
      this.status,
      ...(narrow ? [phoneBar(session, layout, actions)] : []),
    );
    this.drawBody(preferences);
    if (scroll && this.body) this.body.scroll = scroll;
    this.status.textContent = session.at >= 0 ? describeChange(session, session.at) : verdict(session);
    if (this.settings.isOpen) this.settings.render(session, preferences, narrow);
    if (focused !== '' && document.activeElement === document.body) {
      document.getElementById(focused)?.focus({ preventScroll: true });
    }
  }

  private drawBody(preferences: ComparePreferences): void {
    const { session, bodyBox, narrow } = this;
    clearChildren(bodyBox);
    this.body = null;
    if (!session?.result) return;
    if (session.changes === 0 && preferences.range !== 'all') {
      bodyBox.append(this.sameView(session));
      return;
    }
    const layout = layoutOf(session, preferences, narrow);
    const context: BodyContext = {
      session,
      preferences,
      narrow,
      onPick: (at) => this.pick(at),
      onOpen: (at) => {
        this.actions.setPreferences(narrow ? { phoneLayout: 'one' } : { layout: 'side' });
        this.goTo(at);
      },
      onUnfold: (fold) => {
        session.unfold(fold);
        this.draw(true);
        this.body?.element.focus({ preventScroll: true });
      },
    };
    const { result } = session;
    if (result.as === 'text') {
      this.body = new TextView(context, result.text, result.cells, layout === 'list' ? 'one' : layout);
    } else if (layout === 'list') {
      this.body = narrow ? new CardsView(context, result.table) : new ListView(context, result.table);
    } else {
      this.body = new TableView(context, result.table, layout);
    }
    bodyBox.append(this.body.element);
    if (layout !== 'list' && !narrow) {
      bodyBox.append(overviewStrip(session, (at) => this.goTo(at)));
    }
    this.body.resize();
  }

  /** No row differs: say what is the same and what is not, and what can be looked at. */
  private sameView(session: CompareSession): HTMLElement {
    const view = scrollRegion('compare-same', t('compare.result'));
    const differences = fileDifferences(session);
    view.append(el('h2', { className: 'compare-same-title', text: verdict(session) }));
    if (differences.length > 0) {
      view.append(
        el(
          'ul',
          {},
          differences.map((text) => el('li', { text })),
        ),
      );
    }
    const buttons = el('div', { className: 'button-row' });
    if (session.as === 'table' && session.ways.includes('text') && session.result?.identical === false) {
      buttons.append(
        textButton({ label: t('compare.seeAsText'), onClick: () => this.actions.compareAs('text') }),
      );
    }
    buttons.append(
      textButton({
        label: t('compare.seeRows'),
        onClick: () =>
          this.actions.setPreferences({
            range: 'all',
            // A list of the changes would be empty.
            ...(this.narrow ? { phoneLayout: 'one' } : { layout: 'side' }),
          }),
      }),
    );
    view.append(buttons);
    return view;
  }

  private onResize(): void {
    if (this.element.hidden || !this.session) return;
    if (isPhoneWidth() !== this.narrow) this.draw(false);
    else this.body?.resize();
  }

  /** Bring the change in front back into view after the view's size changed. */
  private keepInView(): void {
    const at = this.session?.at ?? -1;
    if (at < 0) return;
    this.body?.resize();
    this.body?.goTo(at);
  }

  // ----- Moving between the changes -----

  private onKeyDown(event: KeyboardEvent): void {
    const by = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    const { altKey, ctrlKey, metaKey, shiftKey, target } = event;
    if (!this.session || by === 0 || !altKey || ctrlKey || metaKey || shiftKey) return;
    // Alt with an arrow opens a list of choices.
    if (target instanceof HTMLSelectElement || document.querySelector('dialog[open]')) return;
    event.preventDefault();
    this.actions.step(by);
  }

  private goTo(at: number): void {
    this.pick(at);
    this.body?.goTo(at);
  }

  /** Put a change in front: marked, and told in words under the files. */
  private pick(at: number): void {
    const { session, element } = this;
    if (!session) return;
    session.at = at;
    for (const node of element.querySelectorAll('.at')) node.classList.remove('at');
    for (const node of element.querySelectorAll(`[data-at="${at}"]`)) node.classList.add('at');
    for (const node of element.querySelectorAll('.compare-position'))
      node.textContent = positionText(session);
    this.status.textContent = describeChange(session, at);
  }

  // ----- What the bars and the settings do -----

  /** Run `change` on the session in front, then draw or compare it again. */
  private change(change: (session: CompareSession) => void, again: 'draw' | 'compare'): void {
    const { session } = this;
    if (!session) return;
    change(session);
    if (again === 'compare') void this.compute();
    else this.redrawAtChange();
  }

  private redrawAtChange(): void {
    const at = this.session?.at ?? -1;
    this.draw(true);
    if (at >= 0) this.goTo(at);
  }

  private buildActions(): SettingsActions {
    const { comparisons } = this.state;
    return {
      compareAs: (as) =>
        this.change((session) => {
          session.as = as;
        }, 'compare'),
      setPreferences: (changes) => {
        setComparePreferences(changes);
        this.change((session) => session.touch(), 'ignoreStyle' in changes ? 'compare' : 'draw');
      },
      setFront: (side) =>
        this.change((session) => {
          session.front = side;
        }, 'draw'),
      toggleKind: (kind) => this.change((session) => session.toggleKind(kind), 'draw'),
      setChangedColumnsOnly: (on) =>
        this.change((session) => {
          session.changedColumnsOnly = on;
        }, 'draw'),
      setMatching: (changes) => this.change((session) => Object.assign(session, changes), 'compare'),
      setCompared: (column, compared) =>
        this.change((session) => {
          if (compared) session.skip.delete(column.id);
          else session.skip.add(column.id);
        }, 'compare'),
      setSheet: (side, id) =>
        this.change((session) => {
          session.comparison[side].sheetId = id;
          session.forgetFiles();
          session.resetMatching();
        }, 'compare'),
      swap: () => {
        const { session } = this;
        if (!session) return;
        session.forgetFiles();
        // Nothing of the old result fits the new sides.
        session.result = null;
        session.at = -1;
        comparisons.swap(session.comparison);
      },
      step: (by) => {
        const at = this.session?.neighbor(by) ?? -1;
        if (at >= 0) this.goTo(at);
      },
      openFile: (side) => {
        const { session } = this;
        const step = session?.steps[session.at];
        if (!session) return;
        const row = step ? session.fileRow(step, side) : null;
        void this.commands.compare.showFile(session.comparison, side, session.as === 'table' ? row : null);
      },
      openSettings: () => {
        if (!this.session) return;
        this.settings.render(this.session, getComparePreferences(), this.narrow);
        this.settings.open();
      },
      follow: ({ action, columns }) => {
        if (action?.run === 'style' || action?.run === 'moved') this.actions.toggleKind(action.run);
        else if (action?.run === 'header') this.actions.setMatching({ header: 'yes' });
        else {
          this.change((session) => {
            if (action?.run === 'unskip') session.skip.clear();
            else for (const column of columns ?? []) session.skip.add(column.id);
          }, 'compare');
        }
      },
      showAllRemarks: () =>
        this.change((session) => {
          session.allRemarks = true;
        }, 'draw'),
      exportCsv: oneAtATime(async () => {
        const { session } = this;
        if (session?.result) await this.commands.compare.exportCsv(session.comparison, session.result);
      }),
    };
  }
}
