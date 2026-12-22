// SPDX-License-Identifier: MIT
/** Application commands: settings, help, and document tabs (`app.*`, `help.*`, `tab.*`). */
import { workbookOf } from '../../../core/editor-document';
import { getLocale, setLocale, t } from '../../i18n';
import {
  getAutoFitOnOpen,
  getAutoGrowCells,
  getBrowserWrap,
  getBrowserZoom,
  getEditHints,
  getMaxFileSize,
  getShiftPasteMode,
  setAutoFitOnOpen,
  setAutoGrowCells,
  setBrowserWrap,
  setBrowserZoom,
  setEditHints,
  setMaxFileSize,
  setShiftPasteMode,
} from '../../settings';
import { getPaperLook, setPaperLook } from '../../appearance';
import { getDensity, setDensity } from '../../density';
import { getTheme, setTheme } from '../../theme';
import { GRID_LOOK_KEYS } from '../../../core/grid-look';
import { getBrowserGridLook, setBrowserGridLook } from '../../grid-look';
import { getBrowserSheetFont, isSheetFontId, setBrowserSheetFont } from '../../sheet-font';
import type { Tab } from '../../state';
import type { DisplayLevelSettings } from '../../settings';
import type { Worksheet } from '../../../core/workbook/worksheet';
import { getPetsShown, setPetsShown } from '../../pets-prefs';
import { getToolbarShown, setToolbarShown } from '../../toolbar-prefs';
import { withTab, type CommandContext, type CommandSpec } from './types';

/**
 * File > Settings…: the app's own settings (language, theme, density,
 * editing tips, fitting columns on open: design system D-54), the other
 * per-device preferences and, for a workbook, its file-level display settings.
 */
async function settings(ctx: CommandContext): Promise<void> {
  const rsf = workbookOf(ctx.tab?.doc);
  // The sheet level is a grid sheet's: a text sheet's zoom and wrap are its own (view-layers.ts).
  const sheet = rsf?.activeSheet.kind === 'grid' ? rsf.activeSheet : null;
  const sheetBefore = sheet ? sheetDisplayOf(sheet) : null;
  const chosen = await ctx.ui.chooseSettings({
    locale: getLocale(),
    theme: getTheme(),
    density: getDensity(),
    paperLook: getPaperLook(),
    editHints: getEditHints(),
    autoFitOnOpen: getAutoFitOnOpen(),
    maxFileSize: getMaxFileSize(),
    shiftPaste: getShiftPasteMode(),
    showToolbar: getToolbarShown(),
    showPets: getPetsShown(),
    autoGrowCells: getAutoGrowCells(),
    browserDisplay: {
      zoom: getBrowserZoom(),
      wrap: getBrowserWrap(),
      font: getBrowserSheetFont(),
      look: getBrowserGridLook(),
    },
    fileDisplay: rsf
      ? {
          zoom: rsf.fileZoom,
          wrap: rsf.fileWrap,
          font: isSheetFontId(rsf.fileFont) ? rsf.fileFont : undefined,
          look: { ...rsf.fileLook },
        }
      : null,
    sheetDisplay: sheetBefore,
  });
  if (chosen === null) {
    return;
  }
  setTheme(chosen.theme);
  setDensity(chosen.density);
  setPaperLook(chosen.paperLook);
  setEditHints(chosen.editHints);
  setAutoFitOnOpen(chosen.autoFitOnOpen);
  const applied = setMaxFileSize(chosen.maxFileSize);
  setShiftPasteMode(chosen.shiftPaste);
  setToolbarShown(chosen.showToolbar);
  setPetsShown(chosen.showPets);
  setAutoGrowCells(chosen.autoGrowCells);
  setBrowserZoom(chosen.browserDisplay.zoom);
  setBrowserWrap(chosen.browserDisplay.wrap);
  setBrowserSheetFont(chosen.browserDisplay.font);
  setBrowserGridLook(chosen.browserDisplay.look);
  // The file level is presentational like zoom: kept with the next save,
  // never marks the document dirty. Choosing a file-level value clears each
  // worksheet's own one, so the file setting takes effect everywhere (a
  // worksheet would outrank it).
  if (rsf && chosen.fileDisplay) {
    const { zoom, wrap, font, look } = chosen.fileDisplay;
    if (zoom !== undefined && zoom !== rsf.fileZoom) {
      for (const sheet of rsf.sheets) sheet.displayZoom = undefined;
    }
    if (wrap !== undefined && wrap !== rsf.fileWrap) {
      for (const sheet of rsf.sheets) sheet.displayWrap = undefined;
    }
    if (font !== undefined && font !== rsf.fileFont) {
      for (const sheet of rsf.sheets) sheet.displayFont = undefined;
    }
    for (const key of GRID_LOOK_KEYS) {
      if (look[key] !== undefined && look[key] !== rsf.fileLook[key]) {
        for (const sheet of rsf.sheets) delete sheet.displayLook[key];
      }
    }
    rsf.fileLook = { ...look };
    rsf.fileZoom = zoom;
    rsf.fileWrap = wrap;
    rsf.fileFont = font;
  }
  // After the file level, so a sheet value chosen in the same visit wins.
  if (sheet && sheetBefore && chosen.sheetDisplay) {
    applySheetDisplay(sheet, sheetBefore, chosen.sheetDisplay);
  }
  // Re-resolve zoom/wrap everywhere; menus also label Ctrl+Shift+V on
  // whichever command it now runs.
  ctx.state.reapplyViewSettings();
  // Last, so the confirmation below is worded in the language just chosen.
  if (chosen.locale !== getLocale()) {
    setLocale(chosen.locale);
  }
  ctx.ui.notify(t('notify.settingsSaved', { size: Math.round(applied / (1024 * 1024)) }), 'info');
}

/** A grid sheet's own display settings, as Settings edits them. */
function sheetDisplayOf(sheet: Worksheet): DisplayLevelSettings {
  return {
    zoom: sheet.displayZoom,
    wrap: sheet.displayWrap,
    font: isSheetFontId(sheet.displayFont) ? sheet.displayFont : undefined,
    look: { ...sheet.displayLook },
  };
}

/**
 * Write the sheet-level values Settings changed (`before` is what it showed).
 * Only a changed one is written, so one the file level just cleared is not
 * put back. Presentational like the file level: kept with the next save.
 */
function applySheetDisplay(
  sheet: Worksheet,
  before: DisplayLevelSettings,
  after: DisplayLevelSettings,
): void {
  if (after.zoom !== before.zoom) sheet.displayZoom = after.zoom;
  if (after.wrap !== before.wrap) sheet.displayWrap = after.wrap;
  if (after.font !== before.font) sheet.displayFont = after.font;
  for (const key of GRID_LOOK_KEYS) {
    if (after.look[key] === before.look[key]) continue;
    if (after.look[key] === undefined) {
      delete sheet.displayLook[key];
    } else {
      sheet.displayLook = { ...sheet.displayLook, [key]: after.look[key] };
    }
  }
}

type TabMove = 'first' | 'last' | 'left' | 'right';

/** Move the active tab (menu/keyboard path; announced via the status toast). */
function moveTab(move: TabMove): CommandSpec {
  const run = ({ state, ui }: CommandContext, tab: Tab): void => {
    const index = state.tabIndex(tab.id);
    const target = { first: 0, last: state.tabs.length - 1, left: index - 1, right: index + 1 }[move];
    if (state.moveTab(tab.id, target)) {
      ui.notify(
        t('notify.tabMoved', { name: tab.name, pos: state.tabIndex(tab.id) + 1, total: state.tabs.length }),
        'info',
      );
    }
  };
  return withTab(run, ({ state }, tab) =>
    move === 'first' || move === 'left'
      ? state.tabIndex(tab.id) > 0
      : state.tabIndex(tab.id) < state.tabs.length - 1,
  );
}

export const APP_COMMANDS = {
  'app.settings': { run: settings },
  // Help > Search Actions… and Alt+/: the field beside the menu bar (D-54).
  'app.findAction': { run: (ctx) => ctx.commands.panelActions?.openActionSearch() },
  'help.gettingStarted': { run: (ctx) => ctx.ui.showAbout('gettingStarted') },
  // Help ▸ Open a Sample: a small document to try things on, in a new tab.
  'help.sampleBudget': { run: (ctx) => void ctx.parts.fileIo.creating.openSample('budget') },
  'help.sampleNotes': { run: (ctx) => void ctx.parts.fileIo.creating.openSample('notes') },
  'help.formula': { run: (ctx) => ctx.ui.showFormulaHelp() },
  // Help ▸ Terms and How It Works: the background dialogs and messages point to.
  'help.terms': { run: (ctx) => ctx.ui.showAbout('terms') },
  'help.shortcuts': { run: (ctx) => ctx.ui.showAbout('shortcuts') },
  'help.about': { run: (ctx) => ctx.ui.showAbout('about') },
  'tab.moveLeft': moveTab('left'),
  'tab.moveRight': moveTab('right'),
  'tab.moveFirst': moveTab('first'),
  'tab.moveLast': moveTab('last'),
} satisfies Record<string, CommandSpec>;
