// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Application icon and external links. Covers the header logo icon, the
 * welcome-screen icon, the favicon reference in the production HTML, the
 * README links, and the About-dialog links (localization + accessibility).
 * The icon is a bundled local asset and the links open safely in a new tab;
 * no runtime network request is introduced.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// Imported as raw strings via Vite (no Node type dependency): the exact bytes
// that ship, so the assertions verify the real index.html / README.md.
import indexHtmlRaw from '../../index.html?raw';
import readmeRaw from '../../README.md?raw';
import { AppState } from '../../src/app/state';
import { Commands, type UiPort } from '../../src/app/commands';
import { getLocale, setLocale } from '../../src/app/i18n';
import { t } from '../../src/app/i18n';
import { Dialogs } from '../../src/ui/dialogs';
import { MenuBar } from '../../src/ui/menu-bar';
import type { MenuChecks } from '../../src/ui/menu-bar/menus';
import { WelcomeScreen } from '../../src/ui/welcome-screen';

const SITE_URL = 'https://app.refrain-sheet.com/';
const RELEASES_URL = 'https://github.com/0x0da160/refrain-sheet/releases/';

function stubUi(): UiPort {
  return {
    confirmValidation: vi.fn(async () => true),
    confirmUnsaved: vi.fn(async () => 'discard' as const),
    confirmChangedOnDisk: vi.fn(async () => 'overwrite' as const),
    chooseSaveOptions: vi.fn(async () => null),
    promptDriveName: async () => null,
    promptRsfPassword: async () => null,
    promptNewRsfPassword: async () => null,
    confirmUnrepresentable: vi.fn(async () => false),
    notifyNcr: vi.fn(async () => undefined),
    confirmUndecodableEdit: vi.fn(async () => true),
    chooseReopen: vi.fn(async () => null),
    chooseFileType: async () => null,
    confirmConvert: vi.fn(async () => true),
    explainRsfSave: vi.fn(async () => true),
    chooseExportCsv: vi.fn(async () => null),
    confirmExportXlsx: vi.fn(async () => true),
    confirmExportJson: vi.fn(async () => true),
    chooseInsertShift: vi.fn(async () => null),
    confirmFlashFill: vi.fn(async () => false),
    chooseFilter: vi.fn(async () => null),
    chooseColumnMenu: vi.fn(async () => null),
    chooseSort: vi.fn(async () => null),
    chooseDataValidation: vi.fn(async () => null),
    chooseConditionalFormat: vi.fn(async () => null),
    chooseCellComment: vi.fn(async () => null),
    promptSheetName: vi.fn(async () => null),
    chooseSheetTabColor: vi.fn(async () => null),
    promptFolderName: vi.fn(async () => null),
    chooseFolder: vi.fn(async () => null),
    confirmDeleteSheet: vi.fn(async () => true),
    chooseExportSheet: vi.fn(async () => null),
    confirmReplaceAllWorkbook: vi.fn(async () => true),
    confirmRangeMoveOverwrite: vi.fn(async () => true),
    promptMoveTarget: vi.fn(async () => null),
    promptGoToCell: vi.fn(async () => null),
    promptRowHeight: vi.fn(async () => null),
    confirm: vi.fn(async () => true),
    showMessage: vi.fn(async () => undefined),
    notify: vi.fn(),
    openFindBar: vi.fn(),
    findNext: vi.fn(),
    showAbout: vi.fn(),
    showFormulaHelp: vi.fn(),
    showSqlQuery: vi.fn(async () => undefined),
    showAiAssistant: vi.fn(),
    showDiff: vi.fn(async () => undefined),
    showPivot: vi.fn(async () => undefined),
    chooseSettings: vi.fn(async () => null),
    chooseTimezone: vi.fn(async () => null),
    chooseDisplayLanguage: vi.fn(async () => null),
    chooseVersionHistory: vi.fn(async () => null),
    confirmHistoryCapExceeded: vi.fn(async () => true),
    chooseTextColor: vi.fn(async () => null),
    chooseBackgroundColor: vi.fn(async () => null),
    chooseBorders: vi.fn(async () => null),
    chooseNumberFormat: vi.fn(async () => null),
    chooseFont: vi.fn(async () => null),
    chooseMarkdownBlockKind: vi.fn(async () => null),
    chooseMarkdownLink: vi.fn(async () => null),
    chooseRecentFile: vi.fn(async () => null),
    setBusy: vi.fn(),
  };
}

function menuChecks(): MenuChecks {
  return {
    wrap: () => false,
    stickyFirstRow: () => false,
    sheetTabsVertical: () => false,
    stickyFirstColumn: () => false,
    freezeAtSelection: () => false,
    sheetFont: () => 'biz-ud',
    theme: () => 'system',
    density: () => 'standard',
    bandedRows: () => false,
    gridlines: () => true,
    highlightRow: () => true,
    highlightCol: () => false,
    zoom: () => 100,
    editHints: () => true,
    toolbar: () => true,
    autoFitOnOpen: () => true,
    fullscreen: () => false,
    formatActive: () => false,
    alignActive: () => false,
    driveAvailable: () => false,
    protectedDoc: () => false,
    sheetLocked: () => false,
    headerFilter: () => false,
  };
}

beforeEach(() => {
  document.body.textContent = '';
});

describe('application icon', () => {
  it('renders a decorative mobile-fallback icon immediately left of the product name in the header', () => {
    const state = new AppState();
    const commands = new Commands(state, stubUi(), document);
    const menu = new MenuBar(commands, menuChecks());
    document.body.append(menu.element);
    const icon = menu.element.querySelector<HTMLImageElement>('img.app-icon');
    expect(icon).not.toBeNull();
    // Decorative: the adjacent name conveys the brand, so it is hidden from AT.
    // (Only shown at the narrow/mobile width — see styles.css — where the
    // full logotype below doesn't fit.)
    expect(icon!.getAttribute('alt')).toBe('');
    expect(icon!.getAttribute('aria-hidden')).toBe('true');
    // A real local asset URL (bundled), never a remote/CDN reference.
    expect(icon!.getAttribute('src')).toBeTruthy();
    expect(icon!.getAttribute('src')).not.toMatch(/^https?:\/\//);
    // Explicit dimensions prevent layout shift / stretching.
    expect(icon!.getAttribute('width')).toBe('20');
    expect(icon!.getAttribute('height')).toBe('20');
    // Order: the icon precedes the product name in the DOM.
    const name = menu.element.querySelector('.app-name')!;
    expect(icon!.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('renders the icon+wordmark logotype (the desktop-width header branding) with a real accessible name', () => {
    const state = new AppState();
    const commands = new Commands(state, stubUi(), document);
    const menu = new MenuBar(commands, menuChecks());
    document.body.append(menu.element);
    const logotype = menu.element.querySelector<HTMLImageElement>('img.app-logotype');
    expect(logotype).not.toBeNull();
    // Unlike the mobile-fallback icon above, nothing else states the product
    // name at this width, so the logotype itself carries it.
    expect(logotype!.getAttribute('alt')).toBe(t('app.title'));
    expect(logotype!.hasAttribute('aria-hidden')).toBe(false);
    expect(logotype!.getAttribute('src')).toBeTruthy();
    expect(logotype!.getAttribute('src')).not.toMatch(/^https?:\/\//);
  });

  it('renders the icon+wordmark logotype on the welcome screen with a real accessible name', () => {
    const state = new AppState();
    const commands = new Commands(state, stubUi(), document);
    const welcome = new WelcomeScreen(commands);
    const logotype = welcome.element.querySelector<HTMLImageElement>('img.welcome-logotype');
    expect(logotype).not.toBeNull();
    expect(logotype!.getAttribute('alt')).toBe(t('app.title'));
    expect(logotype!.hasAttribute('aria-hidden')).toBe(false);
    expect(logotype!.getAttribute('src')).toBeTruthy();
    expect(logotype!.getAttribute('src')).not.toMatch(/^https?:\/\//);
    // Heading semantics: it's the welcome screen's one <h1>.
    expect(welcome.element.querySelector('h1 img.welcome-logotype')).toBe(logotype);
  });
});

describe('favicon', () => {
  it('index.html references a local SVG favicon', () => {
    const html = indexHtmlRaw;
    expect(html).toMatch(/<link[^>]*rel="icon"[^>]*>/);
    expect(html).toContain('type="image/svg+xml"');
    expect(html).toContain('favicon.svg');
    // No absolute/remote favicon host — it must resolve to a bundled local file.
    expect(html).not.toMatch(/rel="icon"[^>]*href="https?:\/\//);
  });
});

describe('README links', () => {
  it('links to the web app and the releases page near the top', () => {
    const head = readmeRaw.slice(0, 400);
    expect(head).toContain(`(${SITE_URL})`);
    expect(head).toContain(`(${RELEASES_URL})`);
    expect(head).toContain('Web App');
    expect(head).toContain('Releases');
  });
});

describe('About panel links', () => {
  const locale = getLocale();
  // jsdom does not implement <dialog>.showModal(); the shim only needs to make
  // the element "open" so the dialog content is queryable in tests.
  beforeEach(() => {
    const proto = HTMLDialogElement.prototype as unknown as {
      showModal?: () => void;
      close?: () => void;
    };
    if (typeof proto.showModal !== 'function') {
      proto.showModal = function (this: HTMLDialogElement) {
        this.setAttribute('open', '');
      };
      proto.close = function (this: HTMLDialogElement) {
        this.removeAttribute('open');
        this.dispatchEvent(new Event('close'));
      };
    }
  });
  afterEach(() => {
    setLocale(locale);
    document.querySelectorAll('dialog, .side-panel').forEach((d) => d.remove());
  });

  function openAbout(): HTMLAnchorElement[] {
    void new Dialogs().showAbout();
    const dialog = document.body.querySelector('.side-panel')!;
    return Array.from(dialog.querySelectorAll<HTMLAnchorElement>('.about-links a'));
  }

  it('shows both external links, opened safely in a new tab', () => {
    setLocale('en');
    const links = openAbout();
    expect(links).toHaveLength(2);
    const hrefs = links.map((a) => a.getAttribute('href'));
    expect(hrefs).toContain(SITE_URL);
    expect(hrefs).toContain(RELEASES_URL);
    for (const a of links) {
      // Safe external link: new tab + no window.opener reach-back.
      expect(a.getAttribute('target')).toBe('_blank');
      expect(a.getAttribute('rel')).toBe('noopener noreferrer');
      // Keyboard/screen-reader accessible via the native anchor with an href
      // and a non-empty accessible name.
      expect(a.textContent?.trim().length).toBeGreaterThan(0);
    }
    expect(links.map((a) => a.textContent)).toEqual([t('dialog.about.webApp'), t('dialog.about.releases')]);
  });

  it('localizes the link labels', () => {
    setLocale('ja');
    const jaLabels = openAbout().map((a) => a.textContent);
    expect(jaLabels).toEqual(['ウェブアプリ', 'リリース']);
    document.querySelectorAll('dialog, .side-panel').forEach((d) => d.remove());
    setLocale('en');
    const enLabels = openAbout().map((a) => a.textContent);
    expect(enLabels).toEqual(['Web App', 'Releases']);
    // The URLs are locale-independent.
    expect(openAbout()[0].getAttribute('href')).toBe(SITE_URL);
  });

  it('no longer mixes the keyboard-shortcut table into the About panel', () => {
    setLocale('en');
    void new Dialogs().showAbout('about');
    const dialog = document.body.querySelector('.side-panel')!;
    expect(dialog.querySelector('.shortcut-table')).toBeNull();
    expect(dialog.querySelector('.side-panel-title-label')?.textContent).toBe(t('dialog.about.title'));
  });
});

describe('Keyboard Shortcuts panel (independent of About)', () => {
  const locale = getLocale();
  beforeEach(() => {
    const proto = HTMLDialogElement.prototype as unknown as {
      showModal?: () => void;
      close?: () => void;
    };
    if (typeof proto.showModal !== 'function') {
      proto.showModal = function (this: HTMLDialogElement) {
        this.setAttribute('open', '');
      };
      proto.close = function (this: HTMLDialogElement) {
        this.removeAttribute('open');
        this.dispatchEvent(new Event('close'));
      };
    }
  });
  afterEach(() => {
    setLocale(locale);
    document.querySelectorAll('dialog, .side-panel').forEach((d) => d.remove());
  });

  it('shows the shortcut table and no About-only content', () => {
    setLocale('en');
    void new Dialogs().showAbout('shortcuts');
    const dialog = document.body.querySelector('.side-panel')!;
    expect(dialog.querySelector('.side-panel-title-label')?.textContent).toBe(t('dialog.shortcuts.title'));
    expect(dialog.querySelector('.shortcut-table')).not.toBeNull();
    expect(dialog.querySelector('.about-links')).toBeNull();
    expect(dialog.querySelector('.about-version')).toBeNull();
  });
});
