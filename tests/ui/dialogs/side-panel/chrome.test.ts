// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Every dockable side panel shares one title bar (`buildSidePanelChrome`):
 * an icon before the title, then a "Panel position" menu button and the
 * close (×) button (design system D-53).
 * A transient panel (`openSidePanel`) has no footer Close button, and
 * applying never closes it when the caller keeps it open (`onApply`) — only
 * the × or Escape do.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getLocale, setLocale, t } from '../../../../src/app/i18n';
import { Dialogs } from '../../../../src/ui/dialogs';
import { dockSidePanel, openSidePanelPlacementMenu } from '../../../support/helpers';

function panel(): HTMLElement {
  const found = document.querySelector<HTMLElement>('.side-panel');
  if (!found) {
    throw new Error('no side panel');
  }
  return found;
}

function button(root: HTMLElement, label: string): HTMLButtonElement {
  const found = Array.from(root.querySelectorAll('button')).find((b) => b.textContent === label);
  if (!found) {
    throw new Error(`button "${label}" not found`);
  }
  return found;
}

describe('side panel chrome', () => {
  const locale = getLocale();

  beforeEach(() => {
    document.body.textContent = '';
    setLocale('en');
    vi.stubGlobal('innerWidth', 1000);
    vi.stubGlobal('innerHeight', 800);
  });

  afterEach(() => {
    setLocale(locale);
    document.body.textContent = '';
  });

  it('gives every transient panel a title icon, a header close button, and a bottom-right Close', async () => {
    const dialogs = new Dialogs();
    const opened: Array<[string, () => Promise<unknown>]> = [
      [
        t('dialog.conditionalFormat.title'),
        () => dialogs.chooseConditionalFormat({ rangeLabel: 'A1:A1', existing: null }),
      ],
      [
        t('dialog.sqlQuery.title'),
        () =>
          dialogs.showSqlQuery({
            sources: [{ id: 's', name: 'Sheet1' }],
            runQuery: async () => ({ ok: true, result: { columns: [], rows: [] } }) as never,
            columns: () => [],
            writeResult: () => null,
          }),
      ],
    ];
    for (const [title, open] of opened) {
      const promise = open();
      const p = panel();
      const heading = p.querySelector<HTMLElement>('.side-panel-title')!;
      expect(heading.querySelector('.side-panel-title-label')?.textContent).toBe(title);
      expect(heading.querySelector('svg.side-panel-title-icon')).not.toBeNull();
      expect(p.getAttribute('aria-labelledby')).toBe(heading.querySelector('.side-panel-title-text')!.id);

      // No footer Close button: the header × is the only close control.
      const footerLabels = Array.from(p.querySelectorAll('.dialog-buttons button'), (b) => b.textContent);
      expect(footerLabels).not.toContain('Close');
      expect(p.querySelector('.side-panel-footer-close')).toBeNull();

      const close = heading.querySelector<HTMLButtonElement>('.side-panel-close-btn')!;
      expect(close.getAttribute('aria-label')).toBe(t('dialog.sidePanel.close'));
      close.click();
      await promise;
      expect(document.querySelector('.side-panel')).toBeNull();
    }
  });

  it('keeps the Borders popover open while each preset is applied in place', async () => {
    const onApply = vi.fn();
    const promise = new Dialogs().chooseBorders({}, null, null, onApply);
    expect(document.querySelector('.side-panel')).toBeNull();
    const p = document.querySelector<HTMLElement>('.borders-popover')!;

    p.querySelector<HTMLButtonElement>('#format-borders-preset-outside')!.click();
    p.querySelector<HTMLButtonElement>('#format-borders-preset-inside')!.click();

    expect(onApply).toHaveBeenCalledTimes(2);
    expect(onApply.mock.calls[0][0]).toEqual({
      action: 'preset',
      preset: 'outside',
      color: '#000000',
      lineStyle: 'solid',
      width: 'thin',
    });
    expect(onApply.mock.calls[1][0]).toMatchObject({ action: 'preset', preset: 'inside' });
    expect(document.querySelector('.borders-popover')).toBe(p);

    p.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(await promise).toBeNull();
    expect(document.querySelector('.borders-popover')).toBeNull();
  });

  it('keeps a panel open on Apply, and on the window losing focus', async () => {
    const onApply = vi.fn();
    const promise = new Dialogs().chooseConditionalFormat({ rangeLabel: 'A1:A1', existing: null }, onApply);
    const p = panel();

    const value1 = p.querySelector<HTMLInputElement>('#cf-value1')!;
    value1.value = '10';
    value1.dispatchEvent(new Event('input', { bubbles: true }));
    button(p, t('dialog.conditionalFormat.apply')).click();
    expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ action: 'apply' }));
    window.dispatchEvent(new Event('blur'));
    expect(document.querySelector('.side-panel')).toBe(p);

    p.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(await promise).toBeNull();
  });

  it('still resolves with the result and closes when no in-place handler is given', async () => {
    const promise = new Dialogs().chooseConditionalFormat({ rangeLabel: 'A1:A1', existing: null });
    const p = panel();
    const value1 = p.querySelector<HTMLInputElement>('#cf-value1')!;
    value1.value = '10';
    value1.dispatchEvent(new Event('input', { bubbles: true }));
    button(p, t('dialog.conditionalFormat.apply')).click();
    expect(await promise).toMatchObject({ action: 'apply', rule: { kind: 'cellValue', value1: '10' } });
    expect(document.querySelector('.side-panel')).toBeNull();
  });

  it('keeps two buttons beside the title: a Panel position menu and the close button', async () => {
    const promise = new Dialogs().chooseConditionalFormat({ rangeLabel: 'A1:A1', existing: null });
    const p = panel();
    const actions = p.querySelector<HTMLElement>('.side-panel-title-actions')!;
    const buttons = Array.from(actions.querySelectorAll('button'));
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([
      t('dialog.sidePanel.position'),
      t('dialog.sidePanel.close'),
    ]);

    const placement = buttons[0];
    expect(placement.getAttribute('aria-haspopup')).toBe('menu');
    const items = openSidePanelPlacementMenu(p);
    expect(placement.getAttribute('aria-expanded')).toBe('true');
    expect(items.map((item) => item.getAttribute('role'))).toEqual(Array(5).fill('menuitemcheckbox'));
    // One dock side is checked, and Maximize is not.
    expect(items.slice(0, 4).filter((item) => item.getAttribute('aria-checked') === 'true')).toHaveLength(1);
    expect(items[4].getAttribute('aria-checked')).toBe('false');

    // Choosing closes the menu and moves the panel.
    items.find((item) => item.textContent === t('dialog.sidePanel.position.left'))!.click();
    expect(document.querySelector('.context-menu')).toBeNull();
    expect(placement.getAttribute('aria-expanded')).toBe('false');
    expect(p.dataset.sidePanelPosition).toBe('left');

    dockSidePanel(p, 'right');
    p.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await promise;
  });
});
