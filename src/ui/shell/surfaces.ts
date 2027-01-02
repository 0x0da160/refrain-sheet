// SPDX-License-Identifier: MIT
/**
 * Build every UI surface of the application window and connect the ones the
 * command layer drives back into (clipboard, grid measurement, panels).
 */
import { setPanelFileSource } from '../dialogs/panel-files';
import { ClipboardController } from '../../app/clipboard-controller';
import type { Commands } from '../../app/commands';
import type { GridActionsPort } from '../../app/ports/grid-actions-port';
import type { SourceSheetPort } from '../../app/ports/source-port';
import { getInvisiblesShown, getSheetTabsVertical, getSheetZoom, getTypeColors } from '../../app/settings';
import { getHeadingRowShown, getRowSpacing, isAlignedRight } from '../../app/table-view';
import { hasHeadingButtons } from '../../app/state/heading-row';
import type { AppState, Tab } from '../../app/state';
import { isCoarsePointer } from '../../app/phone-layout';
import { displayedSheetFont, resolveGridLook } from '../../app/state/view-layers';
import { getMarkdownThemeId } from '../../app/markdown-theme';
import { isSheetFontId, sheetFontCss } from '../../app/sheet-font';
import { isWorkbook } from '../../core/editor-document';
import { textFileSource, type TextFileFormat } from '../../core/interchange/text-file';
import type { CheckLinks } from '../check-findings';
import { CheckPanel } from '../check-panel';
import { ColumnsPanel } from '../columns-panel';
import { CompareView } from '../compare';
import { CommentsPanel } from '../comments-panel';
import { ValidationCheckPanel } from '../validation-check-panel';
import { CharCheckPanel } from '../char-check-panel';
import { ValueChangePanel } from '../value-change-panel';
import { ImportCheckPanel } from '../import-check-panel';
import { ObjectsPanel } from '../objects-panel';
import { openPrint } from '../print/view';
import { objectImageBytes, pictureToPng, textMeasure } from '../object-export';
import type { Dialogs } from '../dialogs';
import type { Toasts } from '../toasts';
import { FindBar } from '../find/bar';
import { FormulaBar } from '../formula-bar';
import { Grid } from '../grid';
import { JsonSheetView } from '../json-sheet';
import { MarkdownSheetView } from '../markdown/sheet';
import { MenuBar } from '../menu-bar';
import { ActionBar, type ActionBarHost } from '../menu-bar/action-bar';
import { NotesBanner } from '../banners/notes';
import { RoutineBanner } from '../banners/routine';
import { ProtectionBanner } from '../banners/protection';
import { TypeColorsBanner } from '../banners/type-colors';
import { defaultMenus, type MenuChecks } from '../menu-bar/menus';
import { AppToolbar } from '../app-toolbar';
import { customizeToolbar } from '../dialogs/toolbar-customize';
import { customizeStatusBar } from '../dialogs/status-bar-customize';
import { getToolbarShown } from '../../app/prefs/toolbar';
import { sceneBands, sceneOfDocument, type Scene } from '../../app/scene';
import { SheetBar } from '../sheet-bar';
import { StatusBar } from '../status-bar';
import { TabBar } from '../tab-bar';
import type { SourceSurface } from '../source/surface';
import { TextSheetView } from '../text-sheet';
import { WelcomeScreen } from '../welcome-screen';
import { YamlSheetView } from '../yaml-sheet';
import { rememberTextEditors, textFieldClipboard } from '../text-field-clipboard';
import { setDocumentColorSource } from '../color-picker';
import { documentColorsOf } from '../document-colors';
import { createCheckLinks } from './check-links';
import { asksToUnlock, selectAllText, wireTextSheets, type TextSheetSurface } from './text-sheets';
import { t } from '../../app/i18n';

export interface Surfaces {
  grid: Grid;
  markdownSheetView: MarkdownSheetView;
  jsonSheetView: JsonSheetView;
  yamlSheetView: YamlSheetView;
  textSheetView: TextSheetView;
  clipboard: ClipboardController;
  /** File > Check File… (everything worth a look before a file is handed over). */
  checkPanel: CheckPanel;
  /** Data > Column List… (every column of the table, and what is in it). */
  columnsPanel: ColumnsPanel;
  commentsPanel: CommentsPanel;
  validationCheckPanel: ValidationCheckPanel;
  /** Data > Check Values > Check Characters… (a CSV file's characters that may not save or import cleanly). */
  charCheckPanel: CharCheckPanel;
  valueChangePanel: ValueChangePanel;
  /** Data > Check Values > Check Import… (a CSV file checked against a check sheet). */
  importCheckPanel: ImportCheckPanel;
  /** Insert > Object List… (the shapes on the sheet, their properties and locks). */
  objectsPanel: ObjectsPanel;
  menuBar: MenuBar;
  /** The phone's bottom bar: Undo, Type, Format, Insert and All Actions (D-56). */
  actionBar: ActionBar;
  /** The main toolbar under the menu bar (View > Customize Toolbar…). */
  toolbar: AppToolbar;
  tabBar: TabBar;
  sheetBar: SheetBar;
  findBar: FindBar;
  welcome: WelcomeScreen;
  formulaBar: FormulaBar;
  /** Above the table: says a file is protected and offers Start Editing (D-57). */
  protectionBanner: ProtectionBanner;
  /** Above the table: says a CSV file starts with notes (# lines) and offers Remove Notes. */
  notesBanner: NotesBanner;
  routineBanner: RoutineBanner;
  typeColorsBanner: TypeColorsBanner;
  /** In place of the sheet while a comparison of two files is in front. */
  compareView: CompareView;
  statusBar: StatusBar;
  /** Show the grid or the active worksheet's source view, and refresh the source views. */
  refreshSourceSheetViews: () => void;
  /** Apply the active text worksheet's zoom, wrap and font to its view (a `view` change). */
  applySourceSheetDisplay: () => void;
}

export function createSurfaces(
  state: AppState,
  commands: Commands,
  dialogs: Dialogs,
  toasts: Toasts,
): Surfaces {
  const grid = new Grid(state, commands);
  // The docked source/preview surfaces shown in place of the grid while a
  // Markdown, JSON, YAML, or plain-text worksheet is active (see
  // `Worksheet.kind`) — sibling surfaces in the same spreadsheet area, not
  // replacements for the grid. The text view has no preview or Format action.
  const markdownSheetView = new MarkdownSheetView(state, commands);
  const jsonSheetView = new JsonSheetView(state, commands);
  const yamlSheetView = new YamlSheetView(state, commands);
  const textSheetView = new TextSheetView(state, commands);
  const clipboard = new ClipboardController(
    state,
    commands,
    (text, kind) => toasts.notify(text, kind),
    document,
    (range) => grid.setCopySource(range),
  );
  const takeTyped = (): void => commitTyping(grid, sourceSheetViews, [formulaBar, sheetBar]);
  wireCommandActions(state, commands, grid, clipboard, toasts, () => sourceSheetViews, {
    commitTyping: takeTyped,
    finishTyping: () => {
      const isTaken = grid.finishEditing(true) && formulaBar.finishTyped();
      if (isTaken) {
        takeTyped();
      }
      return isTaken;
    },
  });
  setPanelFileSource(() => state.activeTab);
  setDocumentColorSource(() => (state.activeTab ? documentColorsOf(state.activeTab.doc) : []));
  const sourceSheetViews = [markdownSheetView, jsonSheetView, yamlSheetView, textSheetView];
  const sourceElements = sourceSheetViews.map((view) => view.element);
  rememberTextEditors(document, sourceElements);
  wireTextSheets(state, commands, sourceSheetViews);
  const panels = createCellListPanels(state, grid);
  const checkLinks = createCheckLinks({ state, commands, dialogs, toasts, grid, ...panels });
  const checkPanel = new CheckPanel(state, checkLinks);
  const objectsPanel = new ObjectsPanel(state, commands, grid);
  const checks = menuChecks(state, commands, markdownSheetView);
  const menuBar = new MenuBar(commands, checks);
  const scene = (): Scene => sceneOfDocument(state.activeTab?.doc);
  const toolbar = new AppToolbar(commands, defaultMenus(checks), scene);
  wireTextSheetTools(commands, toolbar, markdownSheetView, jsonSheetView, yamlSheetView);
  commands.panelActions = {
    customizeToolbar: () => openToolbarCustomizer(toolbar),
    customizeStatusBar: () => void customizeStatusBar(() => statusBar.render()),
    openChecks: () => checkPanel.open(),
    openColumns: () => panels.columnsPanel.open(),
    openComments: () => panels.commentsPanel.open(),
    openValidationCheck: () => panels.validationCheckPanel.open(),
    openCharacterCheck: () => panels.charCheckPanel.open(),
    openValueChanges: () => panels.valueChangePanel.open(),
    openImportCheck: (how) => panels.importCheckPanel.open(how),
    openObjects: (settings, focus) => (settings ? objectsPanel.openSettings(focus) : objectsPanel.open()),
    openPrint: () => openPrint(state, (text) => toasts.notify(text, 'warn')),
    openActionSearch: () => menuBar.openSearch(),
  };
  const tabBar = new TabBar(state, commands);
  // The worksheet strip of the active RSF workbook, rendered below the grid —
  // a separate surface from the document tab strip above it.
  const sheetBar = new SheetBar(state, commands);
  const findBar = new FindBar(state, commands, grid, sourceSheetViews);
  const welcome = new WelcomeScreen(commands);
  const formulaBar = createFormulaBar(state, commands, grid);
  const statusBar = createStatusBar(state, commands, checkLinks, checks);
  showCaretInStatusBar(statusBar, sourceSheetViews);
  commands.textLines = () => {
    const view = sourceSheetViews.find((v) => v.active);
    return view && !(view instanceof MarkdownSheetView && view.formatted()) ? view.editor : null;
  };
  sheetBar.onPointerActivate = (pointerType) => focusSheet(grid, sourceSheetViews, pointerType);
  const applySourceSheetDisplay = wireSourceSheetDisplay(state, commands, sourceSheetViews);
  const refreshSourceSheetViews = (): void => {
    // Opening or closing a text worksheet's preview panel measures the
    // page. The grid (thousands of cells) stays hidden while that happens,
    // whichever way the switch goes, and is shown only afterwards: it costs
    // nothing to measure while hidden, and its own refresh repaints it.
    const sourceActive = sourceSheetViews.some((view) => view.active);
    if (sourceActive) {
      grid.element.hidden = true;
    }
    for (const view of sourceSheetViews) {
      view.refresh();
    }
    applySourceSheetDisplay();
    grid.element.hidden = sourceActive;
    claimKeyboardForNewSource(state, sourceSheetViews);
    // The formula bar's name box and input field only mean anything for a
    // grid (row/column cell addressing); a Markdown/JSON/YAML/text worksheet
    // is a single whole-document cell, so showing it there put the entire
    // document's raw text into the formula bar under the label "A1" and let
    // editing there silently overwrite the whole document. The scene says
    // so (`app/scene.ts`): only the spreadsheet and CSV scenes show it.
    formulaBar.element.hidden = !sceneBands(scene()).formulaBar;
  };
  return {
    grid,
    markdownSheetView,
    jsonSheetView,
    yamlSheetView,
    textSheetView,
    clipboard,
    checkPanel,
    ...panels,
    objectsPanel,
    menuBar,
    actionBar: createActionBar(state, commands, grid, sourceSheetViews, menuBar),
    toolbar,
    tabBar,
    sheetBar,
    findBar,
    welcome,
    formulaBar,
    ...createBanners(state, commands),
    compareView: new CompareView(state, commands),
    statusBar,
    refreshSourceSheetViews,
    applySourceSheetDisplay,
  };
}

/** The bars above the table: protection (D-57), notes above a CSV table, and a routine for the file. */
function createBanners(
  state: AppState,
  commands: Commands,
): Pick<Surfaces, 'protectionBanner' | 'notesBanner' | 'routineBanner' | 'typeColorsBanner'> {
  return {
    protectionBanner: new ProtectionBanner(state, () => void commands.run('file.toggleProtect')),
    notesBanner: new NotesBanner(state, () => void commands.run('sheet.removeLeadingNotes')),
    routineBanner: new RoutineBanner(state, () => void commands.run('data.runSteps')),
    typeColorsBanner: new TypeColorsBanner(state, () => void commands.run('view.typeColors')),
  };
}

/** The side panels that list cells, each choosing an entry goes to its cell. */
function createCellListPanels(state: AppState, grid: Grid) {
  return {
    columnsPanel: new ColumnsPanel(state, grid),
    // The cell comments list: a dockable side panel like Filter/Sort/Format —
    // see src/ui/comments-panel.ts.
    commentsPanel: new CommentsPanel(state, grid),
    // Data > Check Values > Check Cells…: the same kind of panel, listing formula errors and values that break a rule.
    validationCheckPanel: new ValidationCheckPanel(state, grid),
    // Data > Check Values > Check Characters…: the same kind of panel, for a CSV file's characters.
    charCheckPanel: new CharCheckPanel(state, grid),
    valueChangePanel: new ValueChangePanel(state, grid),
    // Data > Check Values > Check Import…: the same kind of panel, for the cells a check sheet's rules reject.
    importCheckPanel: new ImportCheckPanel(state, grid),
  };
}

/** The text worksheet each app state showed last (see `claimKeyboardForNewSource`). */
const shownSources = new WeakMap<AppState, object | null>();

/**
 * A text worksheet that has just appeared takes the keyboard when nothing
 * else holds it, as a new grid's selected cell does (`grid/renderer.ts`): a
 * command run from Search Actions or a closed dialog leaves focus on the
 * page, and typing then went nowhere. A repaint of the worksheet already
 * shown leaves the keyboard alone. On a touch screen the text waits for a
 * tap, so the on-screen keyboard stays down. Called after every refresh of
 * the text views.
 */
function claimKeyboardForNewSource(
  state: AppState,
  sourceSheetViews: ReadonlyArray<MarkdownSheetView | JsonSheetView | YamlSheetView | TextSheetView>,
): void {
  const view = sourceSheetViews.find((v) => v.active);
  const tab = state.activeTab;
  const sheet = view && tab && isWorkbook(tab.doc) ? tab.doc.activeSheet : null;
  const appeared = sheet !== (shownSources.get(state) ?? null);
  if (view && appeared && document.activeElement === document.body && !isCoarsePointer()) {
    if (view instanceof MarkdownSheetView) {
      view.offerKeyboard();
    } else {
      view.editor.focus();
    }
  }
  shownSources.set(state, sheet);
}

/**
 * A clicked worksheet tab hands the keyboard straight to the sheet, so typing
 * reaches the selected cell (or the text) without another click. A touch never
 * focuses a text editor here: that would pop the on-screen keyboard.
 */
function focusSheet(
  grid: Grid,
  views: ReadonlyArray<MarkdownSheetView | JsonSheetView | YamlSheetView | TextSheetView>,
  pointerType: string,
): void {
  const view = views.find((v) => v.active);
  if (!view) {
    if (pointerType === 'mouse') {
      grid.focusGrid();
    } else {
      grid.focusGridSilently();
    }
  } else if (pointerType === 'mouse' || pointerType === '') {
    if (view instanceof MarkdownSheetView) {
      view.offerKeyboard();
    } else {
      view.editor.focus();
    }
  }
}

/** The bar under the table. What it says of the file opens the list of it, or goes to the cell. */
function createStatusBar(
  state: AppState,
  commands: Commands,
  links: CheckLinks,
  checks: MenuChecks,
): StatusBar {
  const statusBar = new StatusBar(
    state,
    links.showProblems,
    () => void commands.run('file.toggleProtect'),
    commands,
  );
  statusBar.editorIndentation = () => commands.textLines?.()?.indentation ?? null;
  statusBar.onNextUndecodable = links.nextUnreadable;
  statusBar.viewChecks = checks;
  return statusBar;
}

/**
 * A Markdown/JSON/YAML/text worksheet shows its editor's line/column in the
 * status bar instead of a grid size and cell reference, and JSON and YAML the
 * caret's place in the structure (D-100).
 */
function showCaretInStatusBar(
  statusBar: StatusBar,
  sourceSheetViews: ReadonlyArray<MarkdownSheetView | JsonSheetView | YamlSheetView | TextSheetView>,
): void {
  const active = () => sourceSheetViews.find((view) => view.active);
  statusBar.editorCaret = () => active()?.editor.caret() ?? null;
  statusBar.editorPath = () => {
    const view = active();
    return view && 'path' in view ? view.path.element : null;
  };
  for (const view of sourceSheetViews) {
    view.editor.onCaretChange = (caret) => {
      if (view.active) {
        statusBar.updateEditorCaret(caret);
      }
    };
  }
}

/**
 * The phone's bottom bar (D-56). Type starts typing where the sheet takes
 * text: the selected cell, as F2 does, or the text of a text sheet.
 */
function createActionBar(
  state: AppState,
  commands: Commands,
  grid: Grid,
  sourceSheetViews: ReadonlyArray<MarkdownSheetView | JsonSheetView | YamlSheetView | TextSheetView>,
  menuBar: MenuBar,
): ActionBar {
  const { allActions } = menuBar;
  const host: ActionBarHost = {
    canStartTyping: () => state.activeTab !== null,
    hasDocument: () => state.activeTab !== null,
    startTyping: () => {
      const tab = state.activeTab;
      const view = sourceSheetViews.find((v) => v.active);
      const focus = (): void =>
        view instanceof MarkdownSheetView ? view.focusEditor() : view?.editor.focus();
      if (view) {
        if (!asksToUnlock(state, focus)) focus();
      } else if (tab) {
        const at = tab.selection ?? { row: 0, col: 0 };
        grid.openEditor(tab, at.row, at.col, null);
      }
    },
    allActions,
  };
  allActions.bar = new ActionBar(commands, host);
  return new ActionBar(commands, host);
}

/**
 * Format > Markdown and the Markdown toolbar act on the Markdown sheet's
 * editor; the toolbar is drawn again when what its buttons show changes (the
 * caret's paragraph or table, the marks under the selection, the view), once a
 * frame at most and only on a change, so typing does not rebuild it per key.
 */
function wireMarkdownTools(commands: Commands, view: MarkdownSheetView, toolbar: AppToolbar): void {
  commands.markdownEditor = view;
  let shown = '';
  let pending = false;
  view.onToolsChange = () => {
    if (pending) {
      return;
    }
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      const marks = (['strong', 'em', 'code'] as const).map((mark) => view.markActive(mark));
      const place = view.tablePlace();
      const now = [
        view.formatted(),
        view.blockKind(),
        view.caretInText(),
        view.previewShown(),
        place && [place.rows, place.columns],
        ...marks,
      ].join();
      if (now !== shown && view.active) {
        shown = now;
        toolbar.render();
      }
    });
  };
}

/**
 * The Markdown, JSON and YAML sheets' tools are commands (Format > Markdown,
 * Format > JSON and YAML, their toolbars) that act on the sheets' editors.
 * The toolbar is drawn again when a JSON or YAML preview closes from its own ×.
 */
function wireTextSheetTools(
  commands: Commands,
  toolbar: AppToolbar,
  markdown: MarkdownSheetView,
  json: JsonSheetView,
  yaml: YamlSheetView,
): void {
  wireMarkdownTools(commands, markdown, toolbar);
  commands.sourceEditors = { json, yaml };
  for (const view of [json, yaml]) {
    view.onToolsChange = () => toolbar.render();
  }
}

/** View > Customize Toolbar…, for the scene open now (the home screen has no toolbar). */
function openToolbarCustomizer(toolbar: AppToolbar): void {
  const scene = toolbar.scene();
  if (scene !== 'home') {
    void customizeToolbar(toolbar.available, scene, () => toolbar.render());
  }
}

/** Let menu Copy/Paste go through the clipboard controller, and commands drive the grid. */
function wireCommandActions(
  state: AppState,
  commands: Commands,
  grid: Grid,
  clipboard: ClipboardController,
  toasts: Toasts,
  textSheets: () => readonly TextSheetSurface[],
  typing: Pick<GridActionsPort, 'commitTyping' | 'finishTyping'>,
): void {
  // On a Markdown, JSON, YAML or text sheet, Cut/Copy/Paste act on its text
  // editor, never on the cell holding the whole text (text-field-clipboard.ts).
  const onTextSheet = (): boolean => {
    const doc = state.activeTab?.doc;
    return isWorkbook(doc) && doc.activeSheet.kind !== 'grid';
  };
  const inTextSheet = async (action: 'cut' | 'copy' | 'paste'): Promise<void> => {
    const view = textSheets().find(({ active }) => active);
    if (action !== 'copy' && view && asksToUnlock(state, () => view.editor.focus())) {
      return;
    }
    try {
      if (!(await textFieldClipboard(document, action))) {
        toasts.notify(t('notify.textSheetClipboardNoFocus'), 'info');
      }
    } catch {
      toasts.notify(t(action === 'paste' ? 'notify.pasteBlocked' : 'notify.clipboardBlocked'), 'warn');
    }
  };
  commands.clipboardActions = {
    cut: () => (onTextSheet() ? inTextSheet('cut') : clipboard.cutViaApi()),
    copy: () => (onTextSheet() ? inTextSheet('copy') : clipboard.copyViaApi()),
    copyScreenshot: () => clipboard.copyScreenshotAsPng(),
    copyAsTable: (format) => clipboard.copyTextTable(format),
    paste: () => (onTextSheet() ? inTextSheet('paste') : clipboard.pasteViaApi()),
    selectText: () => {
      const view = textSheets().find(({ active }) => active);
      if (view) selectAllText(view);
    },
    pasteValues: () => clipboard.pasteValuesViaApi(),
    pasteFormats: () => clipboard.pasteFormatsViaApi(),
    getCopied: () => clipboard.getCopied(),
    copiedKind: () => clipboard.copiedKind(),
  };
  commands.gridActions = {
    autoFitSelectedColumns: () => grid.autoFitSelectedColumns(),
    autoFitAllColumns: (tab) => grid.autoFitAllColumns(tab),
    fitFilterHeadings: (tab) => grid.fitFilterHeadings(tab),
    refitColumns: (tab) => grid.refitColumns(tab),
    goToCell: (row, col) => {
      grid.reveal(row, col);
      // The list of edited cells, opened from the file's details, leaves the keyboard on the page.
      if (document.activeElement === document.body) grid.focusGridSilently();
    },
    ...typing,
  };
  commands.objectGeometry = {
    objectPosition: (tab, o) => grid.objectPosition(tab, o),
    objectMovedTo: (tab, o, x, y) => grid.objectMovedTo(tab, o, x, y),
  };
  commands.objectImages = {
    render: (tab, objects, format) => {
      const book = tab.doc;
      if (!isWorkbook(book)) return Promise.resolve(null);
      const items = objects.map((o) => ({ o, ...grid.objectPosition(tab, o) }));
      const canvas = grid.element.querySelector('.vgrid-canvas') ?? grid.element;
      const family = getComputedStyle(canvas).fontFamily || 'sans-serif';
      return objectImageBytes(document, book, items, format, { family, measure: textMeasure(document) });
    },
    toPng: (image) => pictureToPng(document, image),
  };
  // Entering or leaving full screen (the View menu, or Escape) refreshes the
  // View menu's check mark.
  document.addEventListener('fullscreenchange', () => state.emit('view'));
}

/**
 * Take what is being typed into the tab in front. The name of a sheet and the
 * text on a shape are only taken when their field is left. The keyboard goes
 * to the sheet, so that the next tab can be used with it at once.
 */
function commitTyping(
  grid: Grid,
  texts: ReadonlyArray<{ flushCommit: () => void }>,
  bars: ReadonlyArray<{ element: HTMLElement }>,
): void {
  grid.commitEditor();
  for (const text of texts) {
    text.flushCommit();
  }
  const field = document.activeElement;
  const isOfFile = [grid, ...bars].some(({ element }) => element.contains(field));
  if (field instanceof HTMLElement && isOfFile && !grid.isNavigating()) {
    field.blur();
    grid.focusGridSilently();
  }
}

/** The active JSON or YAML sheet's editor, or null when neither is active. */
function sourceEditor(state: AppState, commands: Commands): SourceSheetPort | null {
  const doc = state.activeTab?.doc;
  const kind = isWorkbook(doc) ? doc.activeSheet.kind : null;
  return kind === 'json' || kind === 'yaml' ? (commands.sourceEditors[kind] ?? null) : null;
}

/** The live state the menus and the toolbar show (check marks, the current font). */
function menuChecks(state: AppState, commands: Commands, markdown: MarkdownSheetView): MenuChecks {
  return {
    markdown: () =>
      markdown.active
        ? {
            formatted: markdown.formatted(),
            blockKind: markdown.blockKind(),
            code: markdown.markActive('code'),
          }
        : null,
    markdownTheme: () => getMarkdownThemeId(),
    source: () => {
      const doc = state.activeTab?.doc;
      return isWorkbook(doc) && sourceEditor(state, commands) ? { autoFormat: doc.autoFormatSource } : null;
    },
    preview: () =>
      markdown.active ? markdown.previewShown() : (sourceEditor(state, commands)?.previewShown() ?? false),
    wrap: () => state.wrapCells,
    invisibles: () => getInvisiblesShown(),
    stickyFirstRow: () => state.stickyFirstRowShown,
    stickyFirstColumn: () => state.stickyFirstColumnShown,
    freezeAtSelection: () => state.activeTab?.freeze != null,
    sheetFont: () => displayedSheetFont(state.activeTab?.doc ?? null),
    textSheet: () => {
      const doc = state.activeTab?.doc;
      return isWorkbook(doc) && doc.activeSheet.kind !== 'grid';
    },
    zoom: () => state.activeTab?.zoom ?? getSheetZoom(),
    toolbar: () => getToolbarShown(),
    sheetTabsVertical: () => getSheetTabsVertical(),
    bandedRows: () => resolveGridLook(state.activeTab?.doc ?? null).bands,
    gridlines: () => resolveGridLook(state.activeTab?.doc ?? null).gridlines,
    zeros: () => !state.activeWorkbook()?.activeSheet.displayLook.hidesZeros,
    highlightRow: () => resolveGridLook(state.activeTab?.doc ?? null).rowHighlight,
    highlightCol: () => resolveGridLook(state.activeTab?.doc ?? null).colHighlight,
    typeColors: () => getTypeColors(),
    headingRow: () => getHeadingRowShown(),
    alignedRight: (what) => isAlignedRight(what),
    rowSpacing: () => getRowSpacing(),
    fullscreen: () => commands.isFullscreen(),
    formatActive: (key) => {
      const tab = state.activeTab;
      return tab !== null && commands.isFormatActive(tab, key);
    },
    alignActive: (align) => {
      const tab = state.activeTab;
      return tab !== null && commands.isAlignActive(tab, align);
    },
    verticalAlignActive: (align) => {
      const tab = state.activeTab;
      return tab !== null && commands.isVerticalAlignActive(tab, align);
    },
    longTextActive: (choice) => {
      const tab = state.activeTab;
      return tab !== null && commands.isLongTextActive(tab, choice);
    },
    driveAvailable: () => commands.driveAvailable(),
    protectedDoc: () => state.activeTab?.readOnly ?? false,
    headerFilter: () => hasHeadingButtons(state.activeTab),
    sheetLocked: () => {
      const doc = state.activeTab?.doc;
      return doc !== undefined && isWorkbook(doc) && doc.activeSheet.locked;
    },
  };
}

/**
 * The formula bar pushes live formula-reference highlights, and the
 * in-progress raw text of the cell being typed, into the grid, and shows
 * what is being typed in the cell's own editor in return; editing
 * through it also centers the selected cell above the on-screen keyboard
 * (#584). Its Apply and Discard end the cell editor's edit too (D-56).
 */
function createFormulaBar(state: AppState, commands: Commands, grid: Grid): FormulaBar {
  const moveSelectionDown = (): void => {
    const tab = state.activeTab;
    if (!tab || !tab.selection) return;
    const row = Math.min(tab.doc.rowCount - 1, tab.selection.row + 1);
    const col = Math.min(tab.selection.col, Math.max(0, (tab.doc.fieldCount(row) || 1) - 1));
    grid.reveal(row, col);
  };
  const formulaBar = new FormulaBar(
    state,
    commands,
    moveSelectionDown,
    (refs) => grid.setFormulaRefs(refs),
    (preview) => grid.setFormulaLivePreview(preview),
    ({ sheet, row, col }) => {
      const tab = state.activeTab;
      if (tab) {
        state.setActiveSheet(tab, sheet.id);
        grid.reveal(row, col);
      }
    },
    () => grid.focusGridSilently(),
  );
  grid.addKeyboardEditField(formulaBar.element);
  grid.onEditorTextChange((text) => formulaBar.showEditorText(text));
  grid.onCommitOutside(() => formulaBar.commitTyped());
  formulaBar.cellEditor = grid;
  return formulaBar;
}

/**
 * A text worksheet's own display settings on its view: the zoom scales the
 * text (`--sheet-zoom`, as on the grid), wrap off keeps each line on one
 * line (scrolling sideways), and a font chosen for the worksheet replaces
 * the default (`--text-sheet-font`; none chosen keeps the views' own font).
 */
function applyTextSheetDisplay(
  roots: readonly HTMLElement[],
  editor: SourceSurface,
  display: {
    zoom: number;
    wrap: boolean;
    font: string | undefined;
    /** The file it saves back to, when its lines end in more than one way. */
    mixedFile: TextFileFormat | null;
  } | null,
): void {
  const font = display?.font !== undefined && isSheetFontId(display.font) ? sheetFontCss(display.font) : '';
  for (const root of roots) {
    root.style.setProperty('--sheet-zoom', display ? String(display.zoom / 100) : '1');
    if (font) {
      root.style.setProperty('--text-sheet-font', font);
    } else {
      root.style.removeProperty('--text-sheet-font');
    }
  }
  const wrap = display?.wrap ?? true;
  roots[0]?.classList.toggle('text-sheet-nowrap', !wrap);
  editor.setWrap(wrap);
  editor.setInvisibles(getInvisiblesShown());
  editor.setLineEndings(getInvisiblesShown() ? (display?.mixedFile ?? null) : null);
}

/** The text file `tab` saves back to, when its lines end in more than one way. */
function mixedFileOf({ doc, textFile }: Tab): TextFileFormat | null {
  return textFile?.mixedLineEndings && textFileSource(doc, textFile) !== null ? textFile : null;
}

type SourceSheetView = MarkdownSheetView | JsonSheetView | YamlSheetView | TextSheetView;

/**
 * Ctrl/Cmd + mouse wheel zoom on the text worksheets' views; returns the
 * function that applies the active text worksheet's zoom, wrap and font, and
 * whether invisible characters are marked.
 */
function wireSourceSheetDisplay(
  state: AppState,
  commands: Commands,
  sourceSheetViews: readonly SourceSheetView[],
): () => void {
  // Ctrl/Cmd + mouse wheel zooms a text worksheet too, like the grid.
  for (const view of sourceSheetViews) {
    view.element.addEventListener(
      'wheel',
      (event) => {
        const tab = state.activeTab;
        if (!tab || !(event.ctrlKey || event.metaKey) || event.altKey || event.deltaY === 0) {
          return;
        }
        event.preventDefault();
        commands.zoomStep(tab, event.deltaY < 0 ? 1 : -1);
      },
      { passive: false },
    );
  }
  return (): void => {
    const tab = state.activeTab;
    const doc = tab?.doc;
    const sheet = isWorkbook(doc) && doc.activeSheet.kind !== 'grid' ? doc.activeSheet : null;
    for (const view of sourceSheetViews) {
      applyTextSheetDisplay(
        'panelElement' in view ? [view.element, view.panelElement] : [view.element],
        view.editor,
        sheet && tab
          ? {
              zoom: tab.zoom,
              wrap: tab.wrapCells,
              font: sheet.displayFont,
              mixedFile: view.active ? mixedFileOf(tab) : null,
            }
          : null,
      );
    }
  };
}
