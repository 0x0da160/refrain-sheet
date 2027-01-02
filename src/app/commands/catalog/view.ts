// SPDX-License-Identifier: MIT
/**
 * View commands (`view.*`): wrapping, pinned rows/columns, freeze, panels,
 * full screen, spreadsheet zoom, and how the spreadsheet looks. None of them
 * touches document content or CSV bytes. The app's own settings (theme,
 * colours, language, editing tips, fitting columns on open) are in File >
 * Settings… (`app.settings`, design system D-54).
 */
import { isCsv, workbookOf } from '../../../core/editor-document';
import type { GridLook } from '../../../core/grid-look';
import type { Worksheet } from '../../../core/workbook/worksheet';
import { getBrowserGridLook, setBrowserGridLook } from '../../grid-look';
import { resolveGridLook } from '../../state/view-layers';
import { xlsxViewOf } from '../../state/xlsx-view';
import { t } from '../../i18n';
import {
  DEFAULT_SHEET_ZOOM,
  getInvisiblesShown,
  getSheetTabsVertical,
  getTypeColors,
  setInvisiblesShown,
  setSheetTabsVertical,
  setTypeColors,
} from '../../settings';
import { setBrowserSheetFont, type SheetFontId } from '../../sheet-font';
import {
  getHeadingRowShown,
  isAlignedRight,
  type RightAligned,
  type RowSpacing,
  setAlignedRight,
  setHeadingRowShown,
  setRowSpacing,
} from '../../table-view';
import { getToolbarShown, setToolbarShown } from '../../prefs/toolbar';
import { inFileWithCells, onCells } from './needs-cells';
import { hasTab, linesOf, sceneOf, withTab, type CommandContext, type CommandSpec } from './types';

/** What a `.xlsx` file says itself about its look, or has nothing of: it shows as it is in that file. */
const NOT_ON_XLSX: Pick<CommandSpec, 'enabled' | 'disabledReason'> = {
  enabled: ({ tab }) => !xlsxViewOf(tab?.doc),
  disabledReason: ({ tab }) => (xlsxViewOf(tab?.doc) ? t('menu.view.xlsxLookTooltip') : null),
};

/** A pure preference toggle: re-emit `view` so menus, checkmarks and editors refresh. */
function preference(toggle: () => void): CommandSpec {
  return {
    run: (ctx) => {
      toggle();
      ctx.state.emit('view');
    },
  };
}

/**
 * Application-level zoom, never the browser's page zoom (whose shortcuts are
 * deliberately not intercepted). Without a document there is nothing to zoom.
 */
function zoomTo(percent: number): CommandSpec {
  return withTab((ctx, tab) => ctx.state.setTabZoom(tab, percent));
}

/**
 * Step through the shared zoom presets (same state as the menu and Ctrl/Cmd
 * + mouse wheel; browser zoom is never touched).
 */
function zoomStep(direction: 1 | -1): CommandSpec {
  return withTab((ctx, tab) => ctx.commands.zoomStep(tab, direction));
}

/**
 * An RSF worksheet remembers its own font (the narrowest level, so it wins);
 * anything else sets this browser's font. Main applies the effective font on
 * the `view` event, which also refreshes the menu checkmark and the grid
 * (which measures with the active font).
 */
function sheetFont(font: SheetFontId): CommandSpec {
  return {
    ...NOT_ON_XLSX,
    run: (ctx) => {
      const doc = workbookOf(ctx.tab?.doc);
      if (doc) {
        doc.activeSheet.displayFont = font;
      } else {
        setBrowserSheetFont(font);
      }
      ctx.state.emit('view');
    },
  };
}

/**
 * Toggle one key of the grid look. Like the font, an RSF worksheet remembers
 * its own value (the narrowest level, so it wins); anything else sets this
 * browser's. Main applies the effective look (pure CSS) on the `view` event.
 */
function gridLook(key: Exclude<keyof GridLook, 'bandLevel'>): CommandSpec {
  return {
    // A `.xlsx` file says itself whether its lines show, and the change goes into it.
    ...(key === 'gridlines' ? {} : NOT_ON_XLSX),
    run: (ctx) => {
      const next = !resolveGridLook(ctx.tab?.doc ?? null)[key];
      const doc = workbookOf(ctx.tab?.doc);
      if (doc) {
        doc.activeSheet.displayLook[key] = next;
      } else {
        setBrowserGridLook({ ...getBrowserGridLook(), [key]: next });
      }
      ctx.state.emit('view');
    },
  };
}

/** Have the user choose the picture behind the cells of the active worksheet. */
async function chooseBackground(ctx: CommandContext): Promise<void> {
  const { state, tab, parts, dom } = ctx;
  const doc = workbookOf(tab?.doc);
  const sheet = cellSheet(ctx);
  const image = sheet && (await parts.objects.pickImage(dom));
  if (tab && doc && image && tab.doc === doc && doc.sheetById(sheet.id) === sheet) {
    state.setSheetBackground(tab, sheet.id, doc.images.add(image));
  }
}

/** A choice of how a file without formats shows, off with `tooltip` on a worksheet, which has its own. */
function plainFileLook(tooltip: string, set: () => void): CommandSpec {
  const isOff = ({ tab }: CommandContext): boolean => tab === null || !isCsv(tab.doc);
  return {
    enabled: (ctx) => !isOff(ctx),
    disabledReason: (ctx) => (isOff(ctx) ? t(tooltip) : null),
    ...preference(set),
  };
}

const alignRight = (what: RightAligned): CommandSpec =>
  plainFileLook('menu.view.headingRowTooltip', () => setAlignedRight(what, !isAlignedRight(what)));

const rowSpacing = (spacing: RowSpacing): CommandSpec =>
  plainFileLook('menu.view.rowSpacingTooltip', () => setRowSpacing(spacing));

/** The active worksheet, when it is one of cells: only it can say whether zeros show. */
const cellSheet = ({ tab }: CommandContext): Worksheet | null => {
  const sheet = workbookOf(tab?.doc)?.activeSheet;
  return sheet?.kind === 'grid' ? sheet : null;
};

/**
 * Show the whole app full screen, or leave full screen. Uses the page's own
 * Fullscreen API rather than the browser's F11 full screen, so the menu item
 * can also leave it; Escape leaves it too (browser-owned). The View menu
 * refreshes from the `fullscreenchange` listener in the app shell.
 */
async function toggleFullscreen(ctx: CommandContext): Promise<void> {
  try {
    if (ctx.commands.isFullscreen()) {
      await ctx.dom.exitFullscreen();
    } else {
      await ctx.dom.documentElement.requestFullscreen();
    }
  } catch {
    ctx.ui.notify(t('notify.fullscreenFailed'), 'error');
  }
}

export const VIEW_COMMANDS = {
  'view.wrap': { run: ({ state }) => state.setWrapCells(!state.wrapCells) },
  'view.invisibles': {
    enabled: (ctx) => linesOf(ctx) !== null,
    disabledReason: (ctx) =>
      linesOf(ctx)
        ? null
        : t(sceneOf(ctx.tab) === 'text' ? 'menu.markdown.textViewTooltip' : 'invisibles.onlyTextTooltip'),
    ...preference(() => setInvisiblesShown(!getInvisiblesShown())),
  },
  'view.stickyFirstRow': onCells({ run: ({ state }) => state.setStickyFirstRow(!state.stickyFirstRowShown) }),
  'view.stickyFirstColumn': onCells({
    run: ({ state }) => state.setStickyFirstColumn(!state.stickyFirstColumnShown),
  }),
  // Freezing at A1 would freeze nothing; once frozen, the toggle always clears.
  'view.freezeAtSelection': withTab(
    ({ state }, tab) => {
      if (tab.freeze) {
        state.setTabFreeze(tab, null);
      } else if (tab.selection) {
        // Rows count in display order, so a sorted view freezes what is shown above.
        state.setTabFreeze(tab, { rows: state.sortSlot(tab, tab.selection.row), cols: tab.selection.col });
      }
    },
    ({ state }, tab) =>
      tab.freeze !== null ||
      (tab.selection !== null && (state.sortSlot(tab, tab.selection.row) > 0 || tab.selection.col > 0)),
  ),
  'view.commentsPanel': inFileWithCells({
    run: (ctx) => {
      // Opens only: a side panel closes from its header × alone, never from
      // a menu command run a second time.
      ctx.commands.panelActions?.openComments();
    },
  }),
  // False where the page may not go full screen (e.g. an iframe without
  // permission, or iPhone Safari).
  'view.fullscreen': { enabled: (ctx) => ctx.dom.fullscreenEnabled === true, run: toggleFullscreen },
  'view.zoom.in': zoomStep(1),
  'view.zoom.out': zoomStep(-1),
  'view.zoom.50': zoomTo(50),
  'view.zoom.75': zoomTo(75),
  'view.zoom.90': zoomTo(90),
  'view.zoom.100': zoomTo(100),
  'view.zoom.110': zoomTo(110),
  'view.zoom.125': zoomTo(125),
  'view.zoom.150': zoomTo(150),
  'view.zoom.200': zoomTo(200),
  'view.zoom.reset': zoomTo(DEFAULT_SHEET_ZOOM),
  'view.toolbar': preference(() => setToolbarShown(!getToolbarShown())),
  'view.customizeToolbar': {
    // Each kind of document has its own toolbar, and the home screen has none.
    enabled: hasTab,
    disabledReason: () => t('menu.view.customizeToolbarHomeTooltip'),
    run: (ctx) => {
      // Showing the toolbar too, so the changes can be seen as they are made.
      if (!getToolbarShown()) {
        setToolbarShown(true);
        ctx.state.emit('view');
      }
      ctx.commands.panelActions?.customizeToolbar();
    },
  },
  'view.customizeStatusBar': { run: (ctx) => ctx.commands.panelActions?.customizeStatusBar() },
  'view.sheetTabsVertical': preference(() => setSheetTabsVertical(!getSheetTabsVertical())),
  'view.bandedRows': onCells(gridLook('bands')),
  'view.gridlines': onCells(gridLook('gridlines')),
  'view.highlightRow': onCells(gridLook('rowHighlight')),
  'view.highlightCol': onCells(gridLook('colHighlight')),
  'view.alignNumbers': alignRight('numbers'),
  'view.alignDates': alignRight('dates'),
  'view.alignHeadings': alignRight('headings'),
  'view.headingRow': plainFileLook('menu.view.headingRowTooltip', () =>
    setHeadingRowShown(!getHeadingRowShown()),
  ),
  'view.rowSpacing.narrow': rowSpacing('narrow'),
  'view.rowSpacing.regular': rowSpacing('regular'),
  'view.rowSpacing.wide': rowSpacing('wide'),
  'view.zeros': {
    enabled: (ctx) => cellSheet(ctx) !== null,
    disabledReason: (ctx) => (cellSheet(ctx) ? null : t('menu.cellsOnlyTooltip')),
    run: (ctx) => {
      const sheet = cellSheet(ctx)!;
      const { hidesZeros, ...look } = sheet.displayLook;
      sheet.displayLook = hidesZeros ? look : { ...look, hidesZeros: true };
      ctx.state.emit('view');
    },
  },
  'view.background': {
    enabled: (ctx) => cellSheet(ctx) !== null,
    disabledReason: (ctx) => (cellSheet(ctx) ? null : t('menu.cellsOnlyTooltip')),
    once: true,
    run: chooseBackground,
  },
  'view.removeBackground': {
    enabled: (ctx) => cellSheet(ctx)?.background !== undefined,
    disabledReason: (ctx) =>
      cellSheet(ctx)?.background === undefined ? t('menu.view.removeBackgroundTooltip') : null,
    run: ({ state, tab, ...ctx }) =>
      tab && state.setSheetBackground(tab, cellSheet({ ...ctx, state, tab })!.id, undefined),
  },
  'view.typeColors': {
    enabled: (ctx) => sceneOf(ctx.tab) === 'grid' && !xlsxViewOf(ctx.tab?.doc),
    disabledReason: (ctx) =>
      xlsxViewOf(ctx.tab?.doc)
        ? t('menu.view.xlsxLookTooltip')
        : sceneOf(ctx.tab) === 'grid'
          ? null
          : t('menu.view.typeColorsTooltip'),
    ...preference(() => setTypeColors(!getTypeColors())),
  },
  'view.sheetFont.bizUd': sheetFont('biz-ud'),
  'view.sheetFont.ms': sheetFont('ms'),
  'view.sheetFont.mono': sheetFont('mono'),
  'view.sheetFont.bizUdp': sheetFont('biz-udp'),
  'view.sheetFont.msP': sheetFont('ms-p'),
  'view.sheetFont.msUi': sheetFont('ms-ui'),
  'view.sheetFont.meiryoUi': sheetFont('meiryo-ui'),
  'view.sheetFont.yuGothicUi': sheetFont('yu-gothic-ui'),
  'view.sheetFont.hiragino': sheetFont('hiragino'),
  'view.sheetFont.notoSansJp': sheetFont('noto-sans-jp'),
  'view.sheetFont.system': sheetFont('system'),
} satisfies Record<string, CommandSpec>;
