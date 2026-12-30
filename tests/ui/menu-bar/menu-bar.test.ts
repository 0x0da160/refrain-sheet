// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Arrow-key cycling through an open menu-bar dropdown must skip disabled
 * items, exactly like the shared `ContextMenu` surface already does (see
 * `tests/ui/context-menu.test.ts`). Regression test for #66.
 */
import { describe, expect, it } from 'vitest';
import { AppState } from '../../../src/app/state';
import { Commands } from '../../../src/app/commands';
import { t } from '../../../src/app/i18n';
import { MenuBar } from '../../../src/ui/menu-bar';
import { doc as csvDoc } from '../../support/helpers';
import { stubUi } from '../../support/stub-ui';
import { stubMenuChecks } from '../../support/stub-menu-checks';

function buildBar(): MenuBar {
  const state = new AppState();
  const commands = new Commands(state, stubUi(), document);
  const bar = new MenuBar(commands, stubMenuChecks());
  document.body.append(bar.element);
  return bar;
}

describe('menu-bar dropdown keyboard navigation', () => {
  it('skips disabled items when cycling with ArrowDown, like context-menu.ts', () => {
    // With no document open, File > Save is disabled; Reopen, Save Options,
    // Convert, and the export commands are no longer flat File-menu items —
    // they live inside the Export/Document submenus (#518), whose *parent*
    // entries stay clickable regardless of what's disabled inside them. So
    // New, New CSV, Open, Export, Document, and Settings all stay enabled;
    // only Save is skipped.
    const bar = buildBar();
    const fileButton = Array.from(
      bar.element.querySelectorAll<HTMLButtonElement>('.menu-row .menu > button'),
    ).find((b) => b.textContent === t('menu.file'))!;
    fileButton.click();

    const newItem = Array.from(bar.element.querySelectorAll<HTMLButtonElement>('.menu-item')).find((b) =>
      b.textContent?.includes(t('menu.file.new')),
    )!;
    expect(newItem.disabled).toBe(false);
    newItem.focus();

    // New CSV sits directly after New, both enabled, so this single step
    // lands there without skipping anything.
    newItem.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement?.textContent).toContain(t('menu.file.newCsv'));
    expect((document.activeElement as HTMLButtonElement).disabled).toBe(false);

    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    // Then the New Markdown / JSON / YAML submenu.
    expect(document.activeElement?.textContent).toContain(t('menu.file.newOther'));

    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    // The very next command in menu order (Open) is enabled, so this lands
    // there directly.
    expect(document.activeElement?.textContent).toContain(t('menu.file.open'));
    expect((document.activeElement as HTMLButtonElement).disabled).toBe(false);

    // Open Recent is disabled without the File System Access API, and Save
    // with no document open: one ArrowDown must skip both and land on the
    // Export submenu parent, which is always clickable regardless of its
    // (all-disabled) contents.
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement?.textContent).toContain(t('menu.file.export'));
    expect((document.activeElement as HTMLButtonElement).disabled).toBe(false);

    // Cycling back up from Export must return to Open, skipping Save and Open Recent.
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    expect(document.activeElement?.textContent).toContain(t('menu.file.open'));
    expect((document.activeElement as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('menu-bar submenus', () => {
  const key = (target: Element | null, k: string): void => {
    target?.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
  };
  const itemIn = (list: Element, label: string): HTMLButtonElement =>
    Array.from(list.querySelectorAll<HTMLButtonElement>(':scope > .menu-item')).find(
      (b) => b.querySelector('.label')?.textContent === label,
    )!;
  const submenus = (): HTMLElement[] =>
    Array.from(document.querySelectorAll<HTMLElement>('.menu-list.submenu'));

  it('opens Edit > Copy As by keyboard and walks back out to it', () => {
    document.body.textContent = '';
    const state = new AppState();
    const commands = new Commands(state, stubUi(), document);
    const tab = state.addTab('t.csv', csvDoc('a,b\n'), null);
    state.setSelection(tab, { row: 0, col: 0 }, null);
    const bar = new MenuBar(commands, stubMenuChecks());
    document.body.append(bar.element);
    Array.from(bar.element.querySelectorAll<HTMLButtonElement>('.menu-row .menu > button'))
      .find((b) => b.textContent === t('menu.edit'))!
      .click();
    const dropDown = bar.element.querySelector('.menu > .menu-list')!;
    key(itemIn(dropDown, t('menu.edit.copyAs')), 'ArrowRight');
    expect(submenus()).toHaveLength(1);
    // The header choices are items of their own, one step from Copy As (D-54).
    expect(Array.from(submenus()[0].querySelectorAll('.label')).map((el) => el.textContent)).toEqual([
      t('menu.edit.copyScreenshot'),
      t('menu.edit.copyAsMarkdownHeaderRow'),
      t('menu.edit.copyAsMarkdownNoHeader'),
      t('menu.edit.copyAsBacklogNoHeader'),
      t('menu.edit.copyAsBacklogHeaderRow'),
      t('menu.edit.copyAsBacklogHeaderCol'),
      t('menu.markdown.copyAs'),
    ]);
    expect(submenus()[0].contains(document.activeElement)).toBe(true);

    // ArrowLeft closes the list and returns to Copy As in the drop-down.
    key(document.activeElement, 'ArrowLeft');
    expect(submenus()).toHaveLength(0);
    expect(document.activeElement?.textContent).toContain(t('menu.edit.copyAs'));
    // So does Escape.
    key(document.activeElement, 'ArrowRight');
    expect(submenus()).toHaveLength(1);
    key(document.activeElement, 'Escape');
    expect(submenus()).toHaveLength(0);
    expect(document.activeElement?.textContent).toContain(t('menu.edit.copyAs'));
  });

  it('keeps a submenu open while its parent is hovered, and closes it on a sibling', () => {
    document.body.textContent = '';
    const bar = buildBar();
    Array.from(bar.element.querySelectorAll<HTMLButtonElement>('.menu-row .menu > button'))
      .find((b) => b.textContent === t('menu.edit'))!
      .click();
    const dropDown = bar.element.querySelector('.menu > .menu-list')!;
    itemIn(dropDown, t('menu.edit.copyAs')).click();
    expect(submenus()).toHaveLength(1);
    itemIn(dropDown, t('menu.edit.copyAs')).dispatchEvent(new MouseEvent('mouseenter'));
    expect(submenus()).toHaveLength(1);
    itemIn(dropDown, t('menu.edit.paste')).dispatchEvent(new MouseEvent('mouseenter'));
    expect(submenus()).toHaveLength(0);
  });

  it('keeps taking keys after the pointer opened or closed a submenu', () => {
    document.body.textContent = '';
    const bar = buildBar();
    const top = (): HTMLButtonElement =>
      Array.from(bar.element.querySelectorAll<HTMLButtonElement>('.menu-row .menu > button')).find(
        (b) => b.textContent === t('menu.edit'),
      )!;
    const hover = (label: string): void => {
      const dropDown = bar.element.querySelector('.menu > .menu-list')!;
      itemIn(dropDown, t(label)).dispatchEvent(new MouseEvent('mouseenter'));
    };
    top().click();
    hover('menu.edit.findReplace');
    expect(submenus()).toHaveLength(1);
    expect(document.activeElement?.textContent).toContain(t('menu.edit.findReplace'));
    hover('menu.edit.copyAs');
    expect(document.activeElement?.textContent).toContain(t('menu.edit.copyAs'));
    hover('menu.edit.paste');
    expect(submenus()).toHaveLength(0);
    expect(document.activeElement?.textContent).toContain(t('menu.edit.copyAs'));

    hover('menu.edit.findReplace');
    key(document.activeElement, 'Escape');
    expect(top().getAttribute('aria-expanded')).toBe('false');
    expect(submenus()).toHaveLength(0);
    expect(document.activeElement).toBe(top());
  });
});

describe('menu-bar disabled-item tooltips (#293)', () => {
  it('shows the RSF-only explanation as a tooltip on the disabled Format menu items on a CSV tab', () => {
    const state = new AppState();
    const commands = new Commands(state, stubUi(), document);
    state.addTab('t.csv', csvDoc('a,b\n'), null);
    const bar = new MenuBar(commands, stubMenuChecks());
    document.body.append(bar.element);
    const formatButton = Array.from(
      bar.element.querySelectorAll<HTMLButtonElement>('.menu-row .menu > button'),
    ).find((b) => b.textContent === t('menu.format'))!;
    formatButton.click();

    const boldItem = Array.from(bar.element.querySelectorAll<HTMLButtonElement>('.menu-item')).find((b) =>
      b.textContent?.includes(t('menu.format.bold')),
    )!;
    expect(boldItem.disabled).toBe(true);
    expect(boldItem.dataset.tooltip).toBe(t('menu.format.csvOnlyTooltip'));
  });

  it('leaves no tooltip on an enabled item', () => {
    const bar = buildBar();
    const fileButton = Array.from(
      bar.element.querySelectorAll<HTMLButtonElement>('.menu-row .menu > button'),
    ).find((b) => b.textContent === t('menu.file'))!;
    fileButton.click();

    const newItem = Array.from(bar.element.querySelectorAll<HTMLButtonElement>('.menu-item')).find((b) =>
      b.textContent?.includes(t('menu.file.new')),
    )!;
    expect(newItem.disabled).toBe(false);
    expect(newItem.dataset.tooltip).toBeUndefined();
  });
});
