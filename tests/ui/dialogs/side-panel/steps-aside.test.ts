// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * A panel that shows a place in the sheet does not cover it (design system
 * D-115): on a phone, where a panel fills the screen, the panels fold to
 * their title bars, and a press on one brings it back.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getLocale, setLocale, t } from '../../../../src/app/i18n';
import { closeAllContextMenus } from '../../../../src/ui/context-menu';
import {
  buildSidePanelChrome,
  hideDockedPanel,
  showDockedPanel,
  sidePanelFillsScreen,
  uncoverSheet,
} from '../../../../src/ui/dialogs/side-panel';
import { X } from 'lucide';
import { chooseSidePanelPlacement } from '../../../support/helpers';

const locale = getLocale();
let panels: HTMLElement[] = [];

beforeEach(() => {
  setLocale('en');
  document.body.innerHTML = '<div id="app"><div id="app-content"></div></div>';
  vi.stubGlobal('innerWidth', 400);
  vi.stubGlobal('innerHeight', 800);
});
afterEach(() => {
  closeAllContextMenus();
  for (const panel of panels) hideDockedPanel(panel);
  panels = [];
  setLocale(locale);
  document.body.textContent = '';
  vi.unstubAllGlobals();
});

function onPhone(isPhone: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: isPhone && query.includes('43.75em') }));
}

/** An open panel with a list in it, as the checks have. */
function open(title: string): HTMLElement {
  const panel = document.createElement('div');
  panel.className = 'side-panel';
  const { heading, resizeHandle } = buildSidePanelChrome(panel, {
    ...{ icon: X, title, closeLabel: 'Close' },
    onClose: () => hideDockedPanel(panel),
  });
  const body = document.createElement('div');
  body.className = 'dialog-body';
  panel.append(heading, body, resizeHandle);
  document.body.append(panel);
  showDockedPanel(panel);
  panels.push(panel);
  return panel;
}

const title = (panel: HTMLElement): HTMLElement => panel.querySelector('.side-panel-title')!;
const isFolded = (panel: HTMLElement): boolean => panel.classList.contains('collapsed');
/** How much of the window's height is kept from the sheet. */
const taken = (): number =>
  Number.parseFloat(document.getElementById('app-content')!.style.paddingBottom) || 0;

describe('a panel that shows a place in the sheet', () => {
  it('folds to its title bar on a phone, and comes back by a press on it', () => {
    onPhone(true);
    const panel = open('Columns');
    const full = taken();
    expect(full).toBeGreaterThan(200);

    uncoverSheet();
    expect(isFolded(panel)).toBe(true);
    expect(title(panel).getAttribute('aria-expanded')).toBe('false');
    expect(title(panel).tabIndex).toBe(0);
    expect(taken()).toBeLessThan(50);

    title(panel).click();
    expect(isFolded(panel)).toBe(false);
    expect(title(panel).hasAttribute('aria-expanded')).toBe(false);
    expect(taken()).toBe(full);
  });

  it('comes back by the keyboard too', () => {
    onPhone(true);
    const panel = open('Columns');
    uncoverSheet();
    title(panel).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(isFolded(panel)).toBe(false);
  });

  it('takes the other open panels with it, and only the one that is pressed comes back', () => {
    onPhone(true);
    const first = open('Characters');
    const second = open('Columns');
    uncoverSheet();
    expect([isFolded(first), isFolded(second)]).toEqual([true, true]);
    // One bar over the other, both at the bottom.
    expect(Number.parseFloat(first.style.top)).toBeLessThan(Number.parseFloat(second.style.top));
    expect(taken()).toBeLessThan(100);
    title(first).click();
    expect([isFolded(first), isFolded(second)]).toEqual([false, true]);
  });

  it('stays folded when another one is closed, and the next panel opens as usual', () => {
    onPhone(true);
    const first = open('Characters');
    const second = open('Columns');
    uncoverSheet();
    hideDockedPanel(second);
    expect(isFolded(first)).toBe(true);
    const third = open('Comments');
    expect([isFolded(first), isFolded(third)]).toEqual([true, false]);
  });

  it('opens whole the next time after it was closed while folded', () => {
    onPhone(true);
    const panel = open('Columns');
    uncoverSheet();
    hideDockedPanel(panel);
    expect(taken()).toBe(0);
    showDockedPanel(panel);
    expect(isFolded(panel)).toBe(false);
  });

  it('stays as it is beside the sheet', () => {
    onPhone(false);
    vi.stubGlobal('innerWidth', 1200);
    const panel = open('Columns');
    uncoverSheet();
    expect(isFolded(panel)).toBe(false);
    expect(panel.style.width).toBe('380px');
  });

  it('goes back to its own size when it was maximized', () => {
    onPhone(false);
    vi.stubGlobal('innerWidth', 1200);
    const panel = open('Columns');
    chooseSidePanelPlacement(panel, t('dialog.sidePanel.maximize'));
    expect(sidePanelFillsScreen()).toBe(true);
    uncoverSheet();
    expect(sidePanelFillsScreen()).toBe(false);
    expect(panel.style.width).toBe('380px');
    expect(isFolded(panel)).toBe(false);
  });

  it('does nothing while no panel is open', () => {
    onPhone(true);
    uncoverSheet();
    expect(taken()).toBe(0);
  });
});
