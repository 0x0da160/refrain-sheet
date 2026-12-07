// SPDX-License-Identifier: MIT
/**
 * View commands (`view.*`): wrapping, pinned rows/columns, freeze, panels,
 * full screen, spreadsheet zoom, and the per-device display preferences.
 * None of them touches document content or CSV bytes.
 */
import { workbookOf } from '../../../core/editor-document';
import { aiAssistantAvailable } from '../../ai/model';
import { aiAssistantInput } from '../ai-assistant';
import type { GridLook } from '../../../core/grid-look';
import { getBrowserGridLook, setBrowserGridLook } from '../../grid-look';
import { resolveGridLook, showsProportionalFont } from '../../state/view-layers';
import { setDensity, type DensityChoice } from '../../density';
import { t } from '../../i18n';
import {
  DEFAULT_SHEET_ZOOM,
  getAutoFitOnOpen,
  getEditHints,
  getSheetTabsVertical,
  setAutoFitOnOpen,
  setEditHints,
  setSheetTabsVertical,
} from '../../settings';
import { setBrowserSheetFont, type SheetFontId } from '../../sheet-font';
import { setTheme, type ThemeChoice } from '../../theme';
import { getToolbarShown, setToolbarShown } from '../../toolbar-prefs';
import { hasTab, withTab, type CommandContext, type CommandSpec } from './types';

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
 * Switch between a fixed-pitch and a proportional font in one step (handy on
 * a Markdown or text worksheet): the default BIZ UD Gothic, or Yu Gothic UI.
 * Stored like any font choice, so a worksheet keeps its own.
 */
const proportionalFont: CommandSpec = {
  run: (ctx) => {
    return sheetFont(showsProportionalFont(ctx.tab?.doc ?? null) ? 'biz-ud' : 'yu-gothic-ui').run(ctx);
  },
};

/**
 * Toggle one key of the grid look. Like the font, an RSF worksheet remembers
 * its own value (the narrowest level, so it wins); anything else sets this
 * browser's. Main applies the effective look (pure CSS) on the `view` event.
 */
function gridLook(key: Exclude<keyof GridLook, 'bandLevel'>): CommandSpec {
  return {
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

/** Applying the theme is pure CSS (data-theme attribute); document bytes are never touched. */
function theme(choice: ThemeChoice): CommandSpec {
  return preference(() => setTheme(choice));
}

/** Pure CSS (data-density attribute), stored on this device only. */
function density(choice: DensityChoice): CommandSpec {
  return preference(() => setDensity(choice));
}

/**
 * Show the whole app full screen, or leave full screen. Uses the page's own
 * Fullscreen API rather than the browser's F11 full screen, so the menu item
 * can also leave it; Escape leaves it too (browser-owned). The View menu
 * refreshes from the `fullscreenchange` listener in main.ts.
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
  'view.stickyFirstRow': { run: ({ state }) => state.setStickyFirstRow(!state.stickyFirstRowShown) },
  'view.stickyFirstColumn': { run: ({ state }) => state.setStickyFirstColumn(!state.stickyFirstColumnShown) },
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
  // Hosted build only (src/app/ai/model.ts). Opening the panel downloads
  // nothing; the model is fetched only from the panel's Download button.
  'view.aiAssistant': {
    enabled: () => aiAssistantAvailable(),
    run: (ctx) => {
      if (aiAssistantAvailable()) {
        ctx.ui.showAiAssistant(aiAssistantInput(ctx.state));
      }
    },
  },
  'view.commentsPanel': {
    run: (ctx) => {
      // Opens only: a side panel closes from its header × alone, never from
      // a menu command run a second time.
      ctx.commands.panelActions?.openComments();
    },
  },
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
  'view.editHints': preference(() => setEditHints(!getEditHints())),
  'view.sheetTabsVertical': preference(() => setSheetTabsVertical(!getSheetTabsVertical())),
  'view.bandedRows': gridLook('bands'),
  'view.gridlines': gridLook('gridlines'),
  'view.highlightRow': gridLook('rowHighlight'),
  'view.highlightCol': gridLook('colHighlight'),
  // Takes effect on the next file open; re-emitted so the checkbox updates now.
  'view.autoFitOnOpen': preference(() => setAutoFitOnOpen(!getAutoFitOnOpen())),
  'view.sheetFont.bizUd': sheetFont('biz-ud'),
  'view.sheetFont.ms': sheetFont('ms'),
  'view.sheetFont.msUi': sheetFont('ms-ui'),
  'view.sheetFont.notoSansJp': sheetFont('noto-sans-jp'),
  'view.sheetFont.meiryoUi': sheetFont('meiryo-ui'),
  'view.sheetFont.yuGothicUi': sheetFont('yu-gothic-ui'),
  'view.proportionalFont': proportionalFont,
  'view.theme.system': theme('system'),
  'view.theme.light': theme('light'),
  'view.theme.dark': theme('dark'),
  'view.theme.hybrid': theme('hybrid'),
  'view.density.compact': density('compact'),
  'view.density.standard': density('standard'),
  'view.density.comfortable': density('comfortable'),
} satisfies Record<string, CommandSpec>;
