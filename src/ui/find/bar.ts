// SPDX-License-Identifier: MIT
import { Search } from 'lucide';
import type { Commands } from '../../app/commands';
import { t } from '../../app/i18n';
import type { AppState, Tab } from '../../app/state';
import { isWorkbook, type EditorDocument } from '../../core/editor-document';
import { PatternTooSlow } from '../../core/pattern';
import { compileQuery, replaceAllInValue, type CompiledQuery, type SearchScope } from '../../core/search';
import type { Direction, Nearest, Place, SearchRun, Stop } from '../../core/search-run';
import { oneAtATime, setButtonLabel, textButton } from '../components/button';
import { formCheck, formField } from '../dialogs/form-layout';
import {
  buildSidePanelChrome,
  type SidePanelChrome,
  hideDockedPanel,
  showDockedPanel,
} from '../dialogs/side-panel';
import { el, focusOnOpen, setText } from '../dom';
import type { Grid } from '../grid';
import { isComposingKey } from '../ime';
import { setTooltip } from '../tooltip';
import { paintFindHighlights, type SourceFindView } from './occurrences';
import { FindResults } from './results';
import { FindSearch } from './search';
import { SearchedText } from './searched-text';
import { FindStrip, findStripStatus } from './strip';
import { findWords, replacedWords, type FindWords } from './words';

export type { SourceFindView } from './occurrences';

/** How long after the last key a search starts. */
const TYPING_MS = 120;
/** The search starts this many rows above the selected one, so the rows on the screen come first. */
const ROWS_ABOVE = 50;

/** What is searched, and for what: once any of it is another, the search starts over. */
interface Question {
  readonly tab: Tab | null;
  readonly doc: EditorDocument | null;
  readonly revision: number;
  /** The text, how it is matched, the scope, and which view a Markdown worksheet shows. */
  readonly how: string;
}

/** What the last action came to. It is said until the next one, or until the search starts over. */
interface Outcome {
  /** In place of the count: what Replace All did. */
  readonly count?: () => string;
  /** Why nothing was replaced. */
  readonly error?: () => string;
  /** Why Replace moved on without replacing. */
  readonly notice?: () => string;
  /** The move went round, past the end or the start. */
  readonly wrapped?: Direction;
}

/**
 * Find: the small bar above the table that Ctrl+F opens (`FindStrip`,
 * design system D-53), and the Find & Replace panel it widens into. The bar
 * and the panel share one query, its options and its matches; one of them
 * is shown at a time.
 *
 * Find & Replace panel: one dockable side panel (the same `.side-panel`
 * chrome and docking as the comments and Filter/Sort panels) that holds both
 * the find and the replace fields. Normal and regex search with match counts
 * updated as you type, Find Next/Previous with wrap-around, Find All with a
 * clickable result list, and atomic Replace All. Invalid regular expressions
 * never crash the app; the compilation error is shown inline.
 *
 * **Reading.** A search reads every row, however many there are, beside
 * whatever else the user does (`FindSearch`). A long one says how far it is and
 * can be stopped and gone on with (`words.ts`). Next, Previous and Replace need
 * not wait for it: they only read the rows on their way.
 *
 * **Scope.** An RSF workbook can be searched one worksheet at a time (the
 * default — the sheet you are looking at) or across every worksheet in
 * workbook order. Plain CSV is a single-sheet document, so the selector is
 * disabled there with a localized explanation. In workbook scope, Next and
 * Previous activate the worksheet a match lives on before revealing it, and
 * the status line names that worksheet; going round past the last match to the
 * first, or back, is announced explicitly, so crossing a worksheet boundary is
 * never silent.
 *
 * **Source-text worksheets.** A Markdown, JSON, YAML or plain-text worksheet
 * is one cell holding its whole text, so its matches are listed per
 * occurrence: each is selected in that worksheet's editor, and Replace changes
 * the occurrence that is selected. Grid cells keep one match per cell.
 *
 * A Markdown worksheet that shows its formatted view stays in it, and the text
 * it shows is what is searched, marked and replaced (`SearchedText`).
 *
 * **Highlights.** While the panel is open, every match's text is painted where
 * it is shown: inside the editor of a source-text worksheet, in the text of a
 * grid sheet's matching cells, and in the Find All rows. The current match
 * stands out. Closing the panel removes them.
 *
 * **What is searched.** Always the cell *input*: the formula expression for a
 * formula cell, never its calculated result. A replacement can therefore only
 * rewrite text the user actually typed — it can never overwrite a computed
 * value with a literal. For the same reason, a formula cell's result or a
 * number-formatted value is not highlighted.
 *
 * **Staleness.** Every action first compares what was searched with what there
 * is now, down to the document's revision, and searches again when they differ.
 * A match carries its worksheet's stable id, never an index or a name, and a
 * listed one is looked up again before it is gone to. A worksheet renamed,
 * reordered, or deleted after a search can therefore never send navigation to
 * the wrong place.
 *
 * Jumping to a match (Next/Previous or a result row) is a view change only —
 * never a document mutation — so it is never pushed onto the undo history.
 */
export class FindBar {
  readonly element: HTMLElement;
  /** The small find bar above the table; the shell puts it there. */
  readonly strip: FindStrip;
  private readonly chrome: SidePanelChrome;
  private readonly findInput = el('input', { className: 'find-input', attrs: { type: 'text' } });
  private readonly replaceInput = el('input', { className: 'replace-input', attrs: { type: 'text' } });
  private readonly caseBox = el('input', { attrs: { type: 'checkbox' } });
  private readonly regexBox = el('input', { attrs: { type: 'checkbox' } });
  private readonly scopeSelect = el('select', { className: 'find-scope' }, [
    el('option', { attrs: { value: 'sheet' } }),
    el('option', { attrs: { value: 'workbook' } }),
  ]);
  private readonly countEl = el('p', {
    className: 'find-count',
    attrs: { role: 'status', 'aria-live': 'polite' },
  });
  private readonly errorEl = el('p', { className: 'find-error', attrs: { role: 'alert' } });
  /** How far the reading is: not a live region, since it changes several times a second. */
  private readonly progressEl = el('span', { className: 'dialog-note' });
  private readonly stopButton: HTMLButtonElement;
  private readonly results = new FindResults((stop) => this.goTo(stop));
  /** Every translatable node: re-labelled on a locale change. */
  private readonly labels: Array<{ node: HTMLElement; key: string }> = [];
  private readonly text: SearchedText;
  private readonly search = new FindSearch({ report: () => this.draw(), outdated: () => this.schedule() });
  private asked: Question | null = null;
  private query: CompiledQuery = compileQuery({ text: '', matchCase: false, regex: false });
  /** The match last gone to: with more to go to, the next move goes past what is selected. */
  private current: Stop | null = null;
  private outcome: Outcome | null = null;
  /** True once Find All was pressed: the list then tracks the query live. */
  private listing = false;
  private painted = { found: null as SearchRun | null, current: null as Stop | null, isOld: () => false };
  private timer: number | undefined;
  /** Text was typed in the small bar: the search that follows goes to the first match from the selection on. */
  private jumps = false;

  constructor(
    private readonly state: AppState,
    private readonly commands: Commands,
    private readonly grid: Grid,
    private readonly sourceViews: readonly SourceFindView[] = [],
  ) {
    this.text = new SearchedText(commands);
    this.stopButton = textButton({
      label: '',
      small: true,
      className: 'find-stop',
      onClick: () => this.stopOrGoOn(),
    });
    this.element = el('div', { className: 'side-panel find-panel', attrs: { role: 'search' } });
    this.chrome = buildSidePanelChrome(this.element, {
      icon: Search,
      title: t('find.panelTitle'),
      closeLabel: t('find.close'),
      onClose: () => this.close(),
    });
    this.element.append(this.chrome.heading, this.panelBody(), this.chrome.resizeHandle);
    this.element.setAttribute('aria-labelledby', this.chrome.titleId);
    this.element.hidden = true;
    this.strip = new FindStrip({
      input: (text) => {
        this.findInput.value = text;
        this.schedule(true);
      },
      next: (direction) => this.next(direction),
      expand: () => this.open(true),
      close: () => this.close(true),
    });
    this.relabel();
    for (const view of sourceViews) {
      view.onFindSurfaceChange = () => this.refresh();
    }

    this.findInput.addEventListener('input', () => this.schedule());
    for (const option of [this.caseBox, this.regexBox, this.scopeSelect]) {
      option.addEventListener('change', () => this.schedule());
    }
    const onKey = (target: HTMLElement, key: string, run: (event: KeyboardEvent) => void): void =>
      target.addEventListener('keydown', (event) => {
        if (event.key === key && !isComposingKey(event)) {
          event.preventDefault();
          run(event);
        }
      });
    onKey(this.findInput, 'Enter', (event) => this.next(event.shiftKey ? -1 : 1));
    onKey(this.replaceInput, 'Enter', () => this.replaceCurrent());
    onKey(this.element, 'Escape', () => this.close());

    // A move that waits for its rows must not lead away from what the user turns to meanwhile.
    const turnAway = ({ target }: Event): void => {
      if (![this.element, this.strip.element].some((mine) => mine.contains(target as Node | null))) {
        this.search.dropMove();
      }
    };
    document.addEventListener('pointerdown', turnAway, true);
    document.addEventListener(
      'keydown',
      (event) => ['Shift', 'Control', 'Alt', 'Meta'].includes(event.key) || turnAway(event),
      true,
    );
  }

  /** The panel's form, and under it what was found. */
  private panelBody(): HTMLElement {
    const text = <T extends HTMLElement>(node: T, key: string): T => {
      this.labels.push({ node, key });
      return node;
    };
    const button = (key: string, className: string, onClick: () => void, primary = false) => {
      const node = textButton({ label: '', className, primary, onClick });
      text(node.querySelector<HTMLElement>('.button-label')!, key);
      return node;
    };
    const field = (key: string, control: HTMLElement): HTMLElement => {
      const node = formField('', control);
      text(node.querySelector<HTMLElement>('.form-field-label')!, key);
      return node;
    };
    const check = (key: string, box: HTMLInputElement): HTMLElement => {
      const node = formCheck(box, '');
      node.lastElementChild!.replaceWith(text(el('span'), key));
      return node;
    };
    return el('div', { className: 'dialog-body form-layout find-panel-body' }, [
      field('find.find', this.findInput),
      el('div', { className: 'button-row find-actions' }, [
        button('find.prev', 'find-prev', () => this.next(-1)),
        button('find.next', 'find-next', () => this.next(1), true),
        button('find.findAll', 'find-all', () => this.findAll()),
      ]),
      field('find.replace', this.replaceInput),
      el('div', { className: 'button-row find-actions' }, [
        button('find.replaceOne', 'find-replace', () => this.replaceCurrent()),
        button('find.replaceAll', 'find-replace-all', this.replaceAllOnce),
      ]),
      el('div', { className: 'form-choices form-choices-inline' }, [
        check('find.matchCase', this.caseBox),
        check('find.regex', this.regexBox),
      ]),
      field('find.scope', this.scopeSelect),
      this.countEl,
      el('div', { className: 'find-progress', attrs: { hidden: '' } }, [this.progressEl, this.stopButton]),
      this.errorEl,
      this.results.note,
      this.results.element,
    ]);
  }

  /**
   * Open (or re-focus) the panel. `replaceMode` puts the caret in the replace
   * field once there is something to find; both fields are always shown.
   */
  open(replaceMode: boolean): void {
    const wasOpen = !this.element.hidden;
    this.strip.hide();
    if (!wasOpen) {
      showDockedPanel(this.element);
    }
    const target = replaceMode && this.findInput.value !== '' ? this.replaceInput : this.findInput;
    if (focusOnOpen(this.element, target)) {
      target.select();
    }
    this.schedule();
  }

  /** Ctrl+F: the small bar, or the panel's find field while the panel is open. */
  find(): void {
    if (!this.element.hidden) {
      this.open(false);
      return;
    }
    this.strip.open(this.findInput.value);
    this.schedule();
  }

  /** Close the bar or the panel; `restoreFocus` (Esc or the bar's ×) puts the keyboard back. */
  close(restoreFocus = false): void {
    if (!this.isOpen) {
      return;
    }
    window.clearTimeout(this.timer);
    this.jumps = false;
    this.outcome = null;
    this.search.clear();
    this.strip.hide(restoreFocus);
    if (!this.element.hidden) {
      hideDockedPanel(this.element);
    }
    this.activeSource()?.findSurface.endFind?.();
    this.draw(true);
    this.state.emit('view');
  }

  get isOpen(): boolean {
    return !this.element.hidden || this.strip.isOpen;
  }

  /** Re-translate labels (locale change) and search again what changed (document change). */
  refresh(): void {
    this.relabel();
    this.updateScopeAvailability();
    if (this.isOpen) {
      this.schedule();
    }
  }

  private relabel(): void {
    this.strip.relabel();
    this.chrome.relabel(t('find.panelTitle'), t('find.close'));
    for (const { node, key } of this.labels) {
      node.textContent = t(key);
    }
    this.findInput.placeholder = t('find.find');
    this.replaceInput.placeholder = t('find.replace');
    this.scopeSelect.options[0].textContent = t('find.scope.sheet');
    this.scopeSelect.options[1].textContent = t('find.scope.workbook');
  }

  /**
   * Workbook scope exists only for RSF workbooks; a plain CSV is a single-sheet
   * byte-preserving document, so the control is disabled with a localized
   * explanation rather than silently missing.
   */
  private updateScopeAvailability(): void {
    const inWorkbook = isWorkbook(this.state.activeTab?.doc);
    this.scopeSelect.disabled = !inWorkbook;
    setTooltip(this.scopeSelect, inWorkbook ? '' : t('find.scope.csvOnly'));
    if (!inWorkbook) {
      this.scopeSelect.value = 'sheet';
    }
  }

  /** The effective scope (never `workbook` for a plain CSV document). */
  private get scope(): SearchScope {
    return this.scopeSelect.value === 'workbook' && isWorkbook(this.state.activeTab?.doc)
      ? 'workbook'
      : 'sheet';
  }

  /** The active worksheet's stable id; '' for a CSV document. */
  private get sheetId(): string {
    const doc = this.state.activeTab?.doc;
    return isWorkbook(doc) ? doc.activeSheetId : '';
  }

  /** The source-text view showing the active worksheet, or null when the worksheet is a grid. */
  private activeSource(): SourceFindView | null {
    return this.sourceViews.find((view) => view.active) ?? null;
  }

  private compile(): CompiledQuery {
    return compileQuery({
      text: this.findInput.value,
      matchCase: this.caseBox.checked,
      regex: this.regexBox.checked,
    });
  }

  // ----- Searching -----

  /** Search shortly, once typing pauses. `jump` (typing in the bar): then go to the first match from the selection on. */
  private schedule(jump = false): void {
    this.jumps ||= jump;
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.ask();
      if (this.jumps) {
        this.move(1);
      }
      this.jumps = false;
      this.draw(true);
    }, TYPING_MS);
  }

  /** Search at once, for an action that must not go by what was typed before. */
  private searchNow(): void {
    // Typed text still waiting to commit is part of the text being searched.
    this.activeSource()?.flushCommit();
    this.ask();
  }

  /** Start the search over, unless it is the one asked for. */
  private ask(): void {
    this.updateScopeAvailability();
    const { asked } = this;
    const question = this.question();
    const { tab, doc, revision } = question;
    const isAsked =
      asked?.tab === tab && asked.doc === doc && asked.revision === revision && asked.how === question.how;
    if (!isAsked) {
      this.asked = question;
      this.query = this.compile();
      this.outcome = null;
    }
    const { query } = this;
    if (!tab || !doc || !query.ok) {
      this.search.clear();
      this.current = null;
      return;
    }
    if (isAsked && this.search.found) {
      return;
    }
    const row = this.activeSource() ? 0 : Math.max(0, (tab.selection?.row ?? 0) - ROWS_ABOVE);
    this.search.start(
      this.text.sheets(doc, this.scope),
      query,
      { sheetId: this.sheetId, row, col: 0, past: false },
      () => this.state.activeTab?.doc === doc && doc.revisionCounter === revision,
    );
    // The match being shown stays the current one while it is there and selected.
    const { current } = this;
    this.current =
      current && asked?.tab === tab && this.isSelected(current) ? this.search.found!.again(current) : null;
  }

  private question(): Question {
    const tab = this.state.activeTab;
    const doc = tab?.doc ?? null;
    const how = [
      this.scope === 'workbook' || this.sheetId,
      this.text.isFormatted,
      this.caseBox.checked,
      this.regexBox.checked,
      this.findInput.value,
    ];
    return { tab, doc, revision: doc?.revisionCounter ?? 0, how: JSON.stringify(how) };
  }

  private stopOrGoOn(): void {
    if (this.search.reading) {
      this.search.stop();
    } else {
      this.search.goOn();
    }
    this.draw();
  }

  /**
   * Find All: list every matching cell. The list then follows the query as it
   * changes, until the panel closes or the query is cleared.
   */
  findAll(): void {
    if (!this.isOpen) {
      this.open(false);
    }
    this.listing = true;
    this.outcome = null;
    this.searchNow();
    this.search.goOn();
    this.draw();
  }

  // ----- Moving -----

  /** Go to the next or previous match, round the end or the start and across worksheets. */
  next(direction: Direction): void {
    if (!this.isOpen) {
      this.find();
      return;
    }
    this.searchNow();
    this.move(direction);
    this.draw();
  }

  /**
   * Go to the nearest match from what is selected on. `notice` explains *why*
   * when the caller did not just mean to move (Replace was pressed off a match):
   * this keeps that case visibly distinct from an ordinary Next/Previous.
   */
  private move(direction: Direction, notice?: () => string): void {
    const tab = this.state.activeTab;
    this.outcome = null;
    if (tab && this.search.found) {
      this.search.go(this.place(tab), direction, (nearest) => this.arrive(nearest, direction, notice));
    }
  }

  private arrive(nearest: Nearest | null, direction: Direction, notice?: () => string): void {
    if (nearest) {
      this.outcome = { notice, wrapped: nearest.wrapped ? direction : undefined };
      this.show(nearest.stop);
    }
  }

  /** Where a move starts: at what is selected, or past it once a match was gone to. */
  private place(tab: Tab): Place {
    const { sheetId, jumps } = this;
    this.jumps = false;
    const source = this.activeSource();
    if (!source) {
      const { row, col } = tab.selection ?? { row: 0, col: 0 };
      return { sheetId, row, col, past: !jumps && tab.selection !== null && this.current !== null };
    }
    const range = source.findSurface.findSelection;
    return {
      sheetId,
      row: 0,
      col: 0,
      // While a word is typed, the match found for its start is still selected: look for the whole word there too.
      range: jumps ? { start: range.start, end: range.start } : range,
      past: !jumps && this.current !== null && this.isSelected(this.current),
    };
  }

  /** Whether a match is what is selected: its cell, or its text in the worksheet's editor. */
  private isSelected({ sheet, row, col, ranges: [range] }: Stop): boolean {
    if (sheet.id !== this.sheetId) {
      return false;
    }
    const source = this.activeSource();
    if (source) {
      const { start, end } = source.findSurface.findSelection;
      return range.start === start && range.end === end;
    }
    const selection = this.state.activeTab?.selection;
    return selection?.row === row && selection.col === col;
  }

  /** Select a match, on its worksheet, and bring it into view. */
  private show(stop: Stop): void {
    const tab = this.state.activeTab;
    if (!tab) {
      return;
    }
    const { sheet, row, col, ranges } = stop;
    this.current = stop;
    if (isWorkbook(tab.doc) && tab.doc.activeSheetId !== sheet.id) {
      this.state.setActiveSheet(tab, sheet.id);
    }
    // Paint first: the source editor scrolls to the mark painted as current.
    this.paint();
    if (sheet.oneText) {
      this.activeSource()?.findSurface.revealMatch(ranges[0].start, ranges[0].end);
    } else {
      this.grid.reveal(row, col);
    }
  }

  /** Go to a listed match, if it is still there: what is listed can be older than the last edit. */
  private goTo(stop: Stop): void {
    this.outcome = null;
    this.searchNow();
    const now = this.search.found?.again(stop);
    if (now) {
      this.show(now);
    }
    this.draw();
  }

  // ----- Replacing -----

  /**
   * Replace the match the sheet has selected, then move on: the one occurrence
   * in a source-text worksheet, or every match in the selected grid cell.
   */
  private replaceCurrent(): void {
    this.outcome = null;
    this.searchNow();
    const tab = this.state.activeTab;
    if (tab && this.query.ok) {
      const source = this.activeSource();
      if (source) {
        this.replaceOccurrence(tab, source);
      } else {
        this.replaceInCell(tab);
      }
    }
    this.draw();
  }

  /**
   * Off a match there is nothing to replace: say so explicitly rather than
   * moving the selection exactly as a successful replace would, which reads as
   * a silent no-op edit.
   */
  private moveWithoutReplacing(): void {
    this.move(1, () => t('find.notOnMatch'));
  }

  private replaceInCell(tab: Tab): void {
    const { doc, selection } = tab;
    if (!selection || selection.row >= doc.rowCount || selection.col >= doc.fieldCount(selection.row)) {
      this.moveWithoutReplacing();
      return;
    }
    const { row, col } = selection;
    const value = doc.getValue(row, col);
    let replaced;
    try {
      replaced = replaceAllInValue(value, this.query, this.replaceInput.value);
    } catch (err) {
      if (!(err instanceof PatternTooSlow)) {
        throw err;
      }
      this.outcome = { error: () => t('find.replaceTooSlow') };
      return;
    }
    if (replaced.count === 0) {
      this.moveWithoutReplacing();
    } else if (this.write(tab, row, col, value, replaced.value)) {
      this.search.go({ sheetId: this.sheetId, row, col, past: true }, 1, (next) => this.arrive(next, 1));
    }
  }

  /**
   * Replace the occurrence the editor has selected, then select the next one: in
   * a formatted Markdown worksheet, only the text it shows there changes. A
   * selection that is not a match is not replaced: the find moves to the next
   * match and says so, the same as a grid cell that is not a match.
   */
  private replaceOccurrence(tab: Tab, { findSurface }: SourceFindView): void {
    const { doc } = tab;
    const here = (): readonly Stop[] | null => this.search.found?.occurrencesIn(this.sheetId) ?? null;
    if (!here()) {
      // Of the whole file, other worksheets are read first: start over with this one.
      this.asked = null;
      this.ask();
    }
    const { start, end } = findSurface.findSelection;
    const hit = here()?.find(({ ranges: [range] }) => range.start === start && range.end === end);
    if (!hit || !isWorkbook(doc)) {
      this.moveWithoutReplacing();
      return;
    }
    const { sheet } = hit;
    const rest = sheet.getValue(0, 0).length - end;
    const replaced = this.text.replaced(doc.activeSheet, hit, this.query, this.replaceInput.value);
    if (!this.write(tab, 0, 0, doc.getValue(0, 0), replaced)) {
      return;
    }
    // The next occurrence after the replaced one, which ends as far from the end of the text as before
    // (Markdown typed as the replacement shows less text than it has); past the last, wrap to the first.
    const after = sheet.getValue(0, 0).length - rest;
    const stops = here() ?? [];
    const next = stops.find(({ ranges: [range] }) => range.start >= after);
    if (stops.length > 0) {
      this.arrive({ kind: 'stop', stop: next ?? stops[0], wrapped: !next }, 1);
    }
  }

  /** Write a replaced value and search the document as it is now. False when that was refused, which has been said. */
  private write(tab: Tab, row: number, col: number, value: string, replaced: string): boolean {
    // editCell reports an unchanged value as false, so only a real change is checked for refusal.
    if (replaced !== value && !this.state.editCell(tab, row, col, replaced, 'history.replaceCell')) {
      return false;
    }
    this.ask();
    return true;
  }

  private readonly replaceAllOnce = oneAtATime(() => this.replaceAll());

  private async replaceAll(): Promise<void> {
    // Typed text still waiting to commit joins the document first, so it is replaced too.
    this.activeSource()?.flushCommit();
    const query = this.compile();
    if (!query.ok) {
      return;
    }
    const isWhole = this.scope === 'workbook';
    let report;
    this.search.pause();
    try {
      report = await this.commands.replaceAll(query, this.replaceInput.value, this.scope);
    } finally {
      this.search.resume();
    }
    if (!this.isOpen) {
      return;
    }
    this.ask();
    this.outcome = report.tooSlow
      ? { error: () => t('find.replaceTooSlow') }
      : { count: () => replacedWords(report, isWhole) };
    this.draw(true);
  }

  // ----- Showing -----

  /** Say how the search stands, and show what it found. `repaint`: what is marked may be on another sheet by now. */
  private draw(repaint = false): void {
    const { search, query, current, outcome, painted } = this;
    const { found, scan, reading } = search;
    if (repaint || painted.found !== found || painted.current !== current || painted.isOld()) {
      this.paint();
    }
    if (reading && !search.isSlow && !outcome?.count) {
      return; // over in a moment: what was said before it stays until then
    }
    const index = found && scan?.complete && current ? found.indexOf(current) : -1;
    const words = this.words(index);
    setText(this.countEl, words.count);
    setText(this.errorEl, words.error);
    this.drawProgress(words);
    this.results.show({
      found: this.listing ? found : null,
      reading,
      total: (scan?.complete ? scan.value : scan?.partial)?.stops ?? 0,
      current,
      workbook: this.scope === 'workbook',
    });
    this.strip.show(findStripStatus(query, scan, index, words.error));
  }

  /** How the search stands, or in place of that, what the last action did. `index`: which of all matches is shown. */
  private words(index: number): FindWords {
    const { outcome } = this;
    const words = findWords({
      query: this.query,
      length: this.findInput.value.length,
      scan: this.search.scan,
      workbook: this.scope === 'workbook',
      index,
      sheet: this.current?.sheet.name ?? '',
      notice: outcome?.notice?.() ?? '',
      wrapped: outcome?.wrapped ?? null,
    });
    const error = outcome?.error?.() ?? words.error;
    return outcome?.count
      ? { count: outcome.count(), error, progress: '', button: null }
      : { ...words, error };
  }

  /** How far the reading is, beside the button that stops it, or goes on with it. */
  private drawProgress({ progress, button }: FindWords): void {
    setText(this.progressEl, progress);
    if (button) {
      setButtonLabel(this.stopButton, t(button));
    } else if (document.activeElement === this.stopButton) {
      // The button goes, and with it the keyboard: leave it on the next thing to press.
      this.element.querySelector<HTMLElement>('.find-next')?.focus();
    }
    this.stopButton.parentElement!.hidden = button === null;
  }

  /** Mark what was found where it is shown (see `paintFindHighlights`). */
  private paint(): void {
    const { query, current, sheetId } = this;
    const { found } = this.search;
    const source = found ? this.activeSource() : null;
    const isOld = paintFindHighlights(this.grid, this.sourceViews, {
      found,
      query,
      source,
      current,
      sheetId,
    });
    this.painted = { found, current, isOld };
  }
}
