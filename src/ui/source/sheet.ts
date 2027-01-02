// SPDX-License-Identifier: MIT
/**
 * The plumbing every source worksheet view shares — Markdown, JSON, YAML and
 * plain text (see `Worksheet.kind`): keeping the editor and the worksheet's
 * text in step (`SourceSheetSync`), and the docked preview panel beside the
 * text (`buildPreviewPanel`).
 */
import { Eye } from 'lucide';
import { isWorkbook } from '../../core/editor-document';
import type { RsfDocument } from '../../core/rsf/document';
import type { Worksheet, WorksheetKind } from '../../core/workbook/worksheet';
import type { AppState, Tab } from '../../app/state';
import type { Commands } from '../../app/commands';
import { buildSidePanelChrome } from '../dialogs/side-panel';
import { el } from '../dom';
import type { SourceSurface } from './surface';

/** How long to wait after the last keystroke before committing an undoable edit. */
const COMMIT_DEBOUNCE_MS = 600;

/** What a view does around `SourceSheetSync`'s loads and commits. */
export interface SourceSheetSyncOptions {
  /** The kind of worksheet the view shows. */
  kind: Exclude<WorksheetKind, 'grid'>;
  /**
   * Show the worksheet's `text` in the editor: `fresh` when switching in
   * from another worksheet or tab, false when the text changed elsewhere
   * (Undo, Redo, Replace All) while no edit of the view's was pending.
   */
  load: (text: string, fresh: boolean, sheet: Worksheet) => void;
  /** Runs first in every flush, whether or not a worksheet is bound. */
  beforeFlush?: () => void;
  /**
   * Runs just before the text is compared and committed: `typing` when the
   * debounce fired, false when the user left the editor (blur, worksheet
   * switch, save, a shortcut).
   */
  beforeCommit?: (doc: RsfDocument, typing: boolean) => void;
}

/**
 * Keeps a source worksheet's editor and the worksheet's text in step. The
 * text lives in cell (0, 0) (see `Worksheet.markdown`/`json`/`yaml`/`text`),
 * so an edit is an ordinary `commitCellEdit` — the same atomic, undoable
 * `HistoryEntry` a grid cell edit produces — debounced so a burst of
 * keystrokes becomes one history entry rather than one per keystroke, and
 * always flushed at once on blur, before a shortcut runs, and before the
 * editor moves to another worksheet or tab.
 *
 * Construct it where the view would otherwise add its own blur and keydown
 * listeners: it adds them to the editor's `field`.
 */
export class SourceSheetSync {
  /** The (tab, sheetId) the editor currently reflects, so a pending debounced edit commits to the right place. */
  private bound: { tab: Tab; sheetId: string } | null = null;
  private commitTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly state: AppState,
    private readonly commands: Commands,
    private readonly editor: SourceSurface,
    private readonly options: SourceSheetSyncOptions,
  ) {
    editor.field.addEventListener('blur', () => this.flushCommit());
    // Flush before the global shortcut handler (`src/ui/shell/input.ts`) runs a command (Save,
    // Close Tab, Undo, …) off a keydown fired from this editor, so a
    // shortcut triggered mid-debounce never misses the last burst of
    // keystrokes or silently discards it (e.g. closing the tab before the
    // debounce would otherwise fire). This listener runs first because it is
    // bound directly on the event target; the global one is on `window` and
    // sees the same event only after it bubbles there. Every accelerator this
    // app recognizes is Ctrl/Cmd-modified (see `resolveShortcut`), so that is
    // the cheap, sufficient signal — plain typing never sets these modifiers.
    editor.field.addEventListener('keydown', (event) => {
      if (event.ctrlKey || event.metaKey) {
        this.flushCommit();
      }
    });
  }

  /** True when the active worksheet is of this kind — the caller hides the grid exactly when this is true. */
  get active(): boolean {
    const tab = this.state.activeTab;
    return tab !== null && isWorkbook(tab.doc) && tab.doc.activeSheet.kind === this.options.kind;
  }

  /** Whether the editor shows a worksheet now. */
  get isBound(): boolean {
    return this.bound !== null;
  }

  /**
   * Follow the active tab and worksheet: flush what the last worksheet was
   * owed before showing another, and load the text when it is new to the
   * editor or changed elsewhere. Returns whether the editor must be
   * read-only, or null when the active worksheet is not of this kind (the
   * view hides).
   */
  refresh(): { readOnly: boolean } | null {
    const tab = this.state.activeTab;
    if (tab === null || !isWorkbook(tab.doc) || tab.doc.activeSheet.kind !== this.options.kind) {
      this.flushCommit();
      this.bound = null;
      return null;
    }
    const sheet = tab.doc.activeSheet;
    const isSameBinding = this.bound !== null && this.bound.tab === tab && this.bound.sheetId === sheet.id;
    if (!isSameBinding) {
      // Switching in from a different worksheet/tab: flush whatever the
      // previous binding owed it before loading this one's text.
      this.flushCommit();
      this.bound = { tab, sheetId: sheet.id };
      this.options.load(sheet.getValue(0, 0), true, sheet);
    } else if (this.commitTimer === null && sheet.getValue(0, 0) !== this.editor.text) {
      // Changed from elsewhere (Undo, Redo, Replace All) with no edit of ours
      // pending: show it, or a later commit would write the old text back.
      this.options.load(sheet.getValue(0, 0), false, sheet);
    }
    // A locked worksheet is read-only here too, not only a protected file:
    // typing would otherwise be refused only when the edit is committed.
    return { readOnly: tab.readOnly || sheet.locked };
  }

  /** Commit any pending debounced edit right now (blur, worksheet switch, tab close, before save). */
  flushCommit(typing = false): void {
    if (this.commitTimer !== null) {
      clearTimeout(this.commitTimer);
      this.commitTimer = null;
    }
    this.options.beforeFlush?.();
    if (!this.bound) {
      return;
    }
    const { tab, sheetId } = this.bound;
    if (!isWorkbook(tab.doc) || tab.doc.activeSheet.id !== sheetId) {
      return;
    }
    this.options.beforeCommit?.(tab.doc, typing);
    const text = this.editor.text;
    if (tab.doc.activeSheet.getValue(0, 0) !== text) {
      void this.commands.commitCellEdit(tab, 0, 0, text);
    }
  }

  /** (Re)start the debounce after an edit; when it fires, the text commits as typed. */
  scheduleCommit(): void {
    if (this.commitTimer !== null) {
      clearTimeout(this.commitTimer);
    }
    this.commitTimer = setTimeout(() => {
      this.commitTimer = null;
      this.flushCommit(true);
    }, COMMIT_DEBOUNCE_MS);
  }
}

/** What a source worksheet's preview panel is called and holds. */
export interface PreviewPanelOptions {
  /** Classes beside `side-panel`. */
  className: string;
  title: string;
  closeLabel: string;
  /** Icon buttons for the preview's title bar. */
  tools?: readonly HTMLElement[];
  content: HTMLElement;
  /** The header × was pressed. */
  onClose: () => void;
}

/**
 * The preview's own dockable panel — the same `buildSidePanelChrome`
 * machinery the Filter/Sort/Comments panels use — created once and opened
 * and closed with `setDockedPanelShown`, rather than a transient
 * `openSidePanel` call, since it stays open and live-updates while the user
 * keeps typing. Starts hidden; the caller appends it to the app shell beside
 * the view, not inside it.
 */
export function buildPreviewPanel(options: PreviewPanelOptions): HTMLElement {
  const panel = el('div', {
    className: `side-panel ${options.className}`,
    attrs: { role: 'complementary', 'aria-label': options.title, 'data-panel-key': 'preview' },
  });
  const chrome = buildSidePanelChrome(panel, {
    icon: Eye,
    title: options.title,
    closeLabel: options.closeLabel,
    tools: options.tools,
    onClose: options.onClose,
  });
  const body = el('div', { className: 'dialog-body' }, [options.content]);
  panel.append(chrome.heading, body, chrome.resizeHandle);
  panel.hidden = true;
  return panel;
}
