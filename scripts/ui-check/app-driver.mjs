// SPDX-License-Identifier: MIT
// Drives the built app in a Playwright page the way a person does: menus by
// their label keys, commands by id (`data-command`), cells by row and column.
// The screen catalog (./catalog.mjs) uses it to reach each screen, and the task
// measurements (./tasks.mjs) to perform each task while counting the steps.
//
// With a `record` callback every action a person would take is reported as
// { kind, target, … , ms, opened, panel }: kind is click, key, type, select or
// choose; ms is the time from the action to the second frame after it; opened
// lists the menus, panels, dialogs and popovers that appeared; panel is whether
// a side panel is open afterwards. Moves the driver
// makes only to find its way (searching the menus for a command) and work
// done inside app.quietly() are not reported.

/* The page.evaluate() callbacks below run in the browser, not in Node. */
/* global document, getComputedStyle, navigator, requestAnimationFrame, window */

import { performance } from 'node:perf_hooks';

/** Where each command was found in the menus, shared by every page of a run. */
const commandPaths = new Map();
/** Where each command was found in the phone's All Actions: the submenus on the way. */
const phonePaths = new Map();

/** Waits for fonts and two frames, then `ms` more for transitions. */
export async function settle(page, ms = 150) {
  await page.evaluate(() =>
    document.fonts.ready.then(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    ),
  );
  if (ms > 0) await page.waitForTimeout(ms);
}

/**
 * Clicks like a person; when something covers the target (on the phone a
 * submenu can sit over its neighbours), sends the click to it directly so the
 * run still reaches the state. What the screen looks like is then captured as is.
 */
export async function press(locator) {
  try {
    await locator.click({ timeout: 2_000 });
  } catch {
    await locator.dispatchEvent('click');
  }
}

/**
 * Scrolls the target into view and lets the scrolling stop before it is
 * clicked: a menu or popover closes when the page under it scrolls, so a
 * click that scrolls first can open it and close it again. Not an action.
 */
async function steady(locator) {
  await locator.scrollIntoViewIfNeeded();
  await settle(locator.page());
}

/**
 * Runs in the page: the menus, panels, dialogs and popovers on screen that
 * this page has not shown before, each named by its kind and first words.
 */
function newSurfaces() {
  const seen = (window.__uiSurfaces ??= new Set());
  const opened = [];
  const kinds = [
    ['menu', '[role="menu"]'],
    ['panel', '.side-panel'],
    ['dialog', 'dialog[open], [role="dialog"]:not(.side-panel), [role="alertdialog"]'],
    ['popover', '.anchored-popover, .column-menu'],
  ];
  const claimed = new Set();
  for (const [kind, selector] of kinds) {
    for (const el of document.querySelectorAll(selector)) {
      // An element is one surface even when it matches two kinds (a popover is also a dialog).
      if ([...claimed].some((other) => other === el || other.contains(el))) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2 || getComputedStyle(el).visibility === 'hidden') continue;
      claimed.add(el);
      // Named by its title when it has one, so new content in an open panel is not a new panel.
      const title = el.querySelector(
        '.side-panel-title-label, .dialog-title, h1, h2, h3, [role="menuitem"] .label',
      );
      const words = (title?.textContent || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 32);
      const name = `${kind}: ${words}`;
      if (!seen.has(name)) {
        seen.add(name);
        opened.push(name);
      }
    }
  }
  return opened;
}

/** Runs in the page: whether a side panel is open beside or over the table. */
function panelOpen() {
  return [...document.querySelectorAll('.side-panel')].some((el) => {
    const rect = el.getBoundingClientRect();
    return rect.width >= 2 && rect.height >= 2 && getComputedStyle(el).visibility !== 'hidden';
  });
}

/**
 * The driver for one page. `size` names the screen size (the phone keeps
 * its menus behind a button); `record`, when given, receives each action.
 */
export function createDriver(page, size, { record } = {}) {
  const target = (t) => (typeof t === 'string' ? page.locator(t).first() : t);
  const menuItem = (id) => page.locator(`.menu-item[data-command="${id}"]`);
  const submenuItem = (key) => page.locator(`.menu-item[data-submenu="${key}"]`).last();
  const submenuKeys = () =>
    page.locator('.menu-item[data-submenu]').evaluateAll((els) => els.map((el) => el.dataset.submenu));
  // The phone has no menu bar: the bottom action bar opens All Actions (design system D-56).
  const phone = size === 'phone';
  const allActions = page.locator('dialog.all-actions');
  const allItem = (attr, key) => allActions.locator(`.all-actions-item[data-${attr}="${key}"]`).first();
  // Without those that do not open here: a click on one would only wait for it.
  const pageKeys = () =>
    allActions
      .locator('.all-actions-item[data-submenu]:not([aria-disabled="true"])')
      .evaluateAll((els) => els.map((el) => el.dataset.submenu));
  let quiet = 0;

  /** Performs one action; when recording, times it and notes what it opened. */
  async function act(meta, run, wait = 150) {
    if (!record || quiet > 0) {
      await run();
      if (wait !== null) await settle(page, wait);
      return;
    }
    // Playwright's click waits, trying again ever later, until its target stops moving. A person
    // presses a menu that is still appearing (./opening.mjs checks that it works), so let it finish.
    await page.waitForFunction(() => !document.querySelector('[data-opening]'), null, { timeout: 2_000 });
    const started = performance.now();
    await run();
    await settle(page, 0);
    const ms = Math.round(performance.now() - started);
    if (wait) await page.waitForTimeout(wait);
    record({ ...meta, ms, opened: await page.evaluate(newSurfaces), panel: await page.evaluate(panelOpen) });
  }

  async function silently(run) {
    quiet++;
    try {
      return await run();
    } finally {
      quiet--;
    }
  }

  const app = {
    page,
    size,
    /** Runs setup a person would not count as part of the task. */
    quietly: silently,
    /** The phone: opens All Actions from the bottom bar (a press), unless it is open. */
    async openAllActions() {
      if ((await allActions.count()) > 0) return;
      const button = page.locator('.action-bar [data-action="all"]');
      await act({ kind: 'click', target: 'all actions' }, () => press(button), 0);
      await allActions.waitFor();
    },
    async closeMenus() {
      if (phone) {
        if ((await allActions.count()) > 0) await press(allActions.locator('.all-actions-close'));
        return;
      }
      const open = page.locator('.menu-row [data-menu][aria-expanded="true"]');
      if ((await open.count()) > 0) await press(open.first());
    },
    /** A menu by its label key; on the phone, All Actions scrolled to that menu. */
    async openMenu(key) {
      if (phone) {
        await app.openAllActions();
        await allActions.locator(`.all-actions-section[data-menu="${key}"]`).scrollIntoViewIfNeeded();
        return;
      }
      const button = page.locator(`.menu-row [data-menu="${key}"]`);
      if ((await button.getAttribute('aria-expanded')) !== 'true') {
        await act({ kind: 'click', target: key }, () => press(button), 0);
      }
    },
    /** A submenu path; on the phone each submenu is a page of All Actions. */
    async openSubmenu(menuKey, ...keys) {
      await app.openMenu(menuKey);
      for (const key of keys) {
        const item = phone ? allItem('submenu', key) : submenuItem(key);
        await act({ kind: 'click', target: key }, () => press(item), 0);
      }
    },
    /** The phone: the All Actions pages on the way to a command (none when it is on the first page). */
    locateOnPhone: (id) =>
      silently(async () => {
        await app.closeMenus();
        await app.openAllActions();
        const remember = (path) => {
          phonePaths.set(id, path);
          return path;
        };
        const found = () => allItem('command', id).count();
        const back = () => press(allActions.locator('.all-actions-back'));
        // A known way is taken again, so the list is left on the command's page.
        const known = phonePaths.get(id);
        if (known) {
          for (const key of known) await press(allItem('submenu', key));
          if ((await found()) > 0) return known;
          await app.closeMenus();
          await app.openAllActions();
        }
        // In a menu, not only among the recent actions, which another page does not share.
        const inMenus = allActions.locator(`.all-actions-section[data-menu] [data-command="${id}"]`);
        if ((await inMenus.count()) > 0) return remember([]);
        for (const k1 of await pageKeys()) {
          await press(allItem('submenu', k1));
          if ((await found()) > 0) return remember([k1]);
          for (const k2 of await pageKeys()) {
            await press(allItem('submenu', k2));
            if ((await found()) > 0) return remember([k1, k2]);
            await back();
          }
          await back();
        }
        throw new Error(`All Actions holds no ${id}`);
      }),
    /** Finds a command in the menus (at most two submenus deep) and remembers the way. */
    locate: (id) =>
      silently(async () => {
        const known = commandPaths.get(id);
        if (known) {
          await app.closeMenus();
          await app.openSubmenu(...known);
          if ((await menuItem(id).count()) > 0) return known;
        }
        await app.closeMenus();
        const menus = await page
          .locator('.menu-row [data-menu]')
          .evaluateAll((els) => els.map((el) => el.dataset.menu));
        for (const key of menus) {
          await app.openMenu(key);
          const found = async (path) => {
            if ((await menuItem(id).count()) === 0) return null;
            commandPaths.set(id, path);
            return path;
          };
          let path = await found([key]);
          if (path) return path;
          const first = await submenuKeys();
          for (const k1 of first) {
            await submenuItem(k1).dispatchEvent('click');
            if ((path = await found([key, k1]))) return path;
            for (const k2 of (await submenuKeys()).filter((k) => !first.includes(k))) {
              await submenuItem(k2).dispatchEvent('click');
              if ((path = await found([key, k1, k2]))) return path;
            }
          }
          await app.closeMenus();
        }
        throw new Error(`no menu item runs ${id}`);
      }),
    /** Runs a command from the menus; when recording, counts each menu opened on the way. */
    async command(id) {
      if (phone) {
        const path = await app.locateOnPhone(id);
        if (record && quiet === 0) {
          // Found while searching: close it, then take the way as a person would.
          await silently(() => app.closeMenus());
          await app.openAllActions();
          for (const key of path) {
            await act({ kind: 'click', target: key }, () => press(allItem('submenu', key)), 0);
          }
        }
        const item = allItem('command', id);
        if (await item.isDisabled()) throw new Error(`the All Actions item ${id} is disabled here`);
        await act({ kind: 'click', target: id }, () => press(item));
        return;
      }
      const path = await app.locate(id);
      if (record && quiet === 0) {
        // Found while searching: close it all, then take the way as a person would.
        await silently(() => app.closeMenus());
        await app.openSubmenu(...path);
      }
      const item = menuItem(id).last();
      if (await item.isDisabled()) throw new Error(`the menu item ${id} is disabled here`);
      await act({ kind: 'click', target: id }, () => press(item));
    },
    cell: (row, col) => page.locator(`.vcell[data-row="${row}"][data-col="${col}"]`).first(),
    sourceText: (doc) => page.locator(`#${doc}-sheet-source .cm-content`),
    async select(r0, c0, r1 = r0, c1 = c0) {
      await act({ kind: 'click', target: `cell ${r0},${c0}` }, () => app.cell(r0, c0).click(), 0);
      if (r1 !== r0 || c1 !== c0) {
        await act(
          { kind: 'click', target: `cell ${r1},${c1}`, keys: 'Shift' },
          () => app.cell(r1, c1).click({ modifiers: ['Shift'] }),
          0,
        );
      }
    },
    async click(t, name = typeof t === 'string' ? t : 'element') {
      await steady(target(t));
      await act({ kind: 'click', target: name }, () => target(t).click());
    },
    async rightClick(t, name = typeof t === 'string' ? t : 'element') {
      await steady(target(t));
      await act({ kind: 'click', target: name, button: 'right' }, () => target(t).click({ button: 'right' }));
    },
    async toolbar(id) {
      const button = page.locator(`.app-toolbar-button[data-command="${id}"]`);
      if (!(await button.isVisible())) throw new Error(`the toolbar shows no ${id} button here`);
      await steady(button);
      await act({ kind: 'click', target: `toolbar ${id}` }, () => button.click());
    },
    /** Picks an option of a <select>: open it and choose, two actions for a person. */
    async choose(t, value, name = typeof t === 'string' ? t : 'select') {
      await act({ kind: 'select', target: name, value }, () => target(t).selectOption(value));
    },
    /**
     * Lays the app out as an on-screen keyboard leaves it: fitted to the top
     * `share` of the window, as `installKeyboardViewportFix` (src/ui/popup.ts)
     * does on a phone. Headless Chromium has no on-screen keyboard, so the
     * rest of the window stays empty where the keyboard would be. Not an
     * action of the person's, so nothing is recorded.
     */
    async keyboardUp(share = 0.55) {
      await page.evaluate((s) => {
        const root = document.documentElement;
        root.style.setProperty('--visual-viewport-top', '0px');
        root.style.setProperty('--visual-viewport-height', `${Math.round(window.innerHeight * s)}px`);
        root.dataset.keyboardOpen = '';
      }, share);
    },
    press: (keys) => act({ kind: 'key', keys }, () => page.keyboard.press(keys), 0),
    type: (text) => act({ kind: 'type', text }, () => page.keyboard.type(text), 0),
    /** Answers a file picker that `open` (an action of this driver) shows, as one pick for each file. */
    async chooseFile(open, ...files) {
      for (let attempt = 0; attempt < 10; attempt++) {
        const chooser = page.waitForEvent('filechooser', { timeout: 1_500 }).catch(() => null);
        await (attempt === 0 ? open() : silently(open));
        const picker = await chooser;
        if (picker) {
          for (const { name } of files.slice(1))
            await act({ kind: 'choose', target: name }, async () => {}, 0);
          await act({ kind: 'choose', target: files[0].name }, () => picker.setFiles(files));
          return;
        }
      }
      throw new Error('no file picker opened');
    },
    async paste(text) {
      await page.evaluate((t) => navigator.clipboard.writeText(t), text);
      await act({ kind: 'key', keys: 'Control+V' }, () => page.keyboard.press('Control+V'));
    },
  };
  return app;
}
