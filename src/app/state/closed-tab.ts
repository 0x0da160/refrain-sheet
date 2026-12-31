// SPDX-License-Identifier: MIT
import type { AppState } from './index';
import type { Tab } from './types';

/**
 * The file closed last that only a download may hold (`Tab.isUnconfirmed`).
 * It stays in memory as it was, to be opened again when the download is not
 * there, until another such file is closed or the page is.
 */
export class ClosedTab {
  private kept: { tab: Tab; index: number } | null = null;

  constructor(private readonly state: AppState) {}

  get tab(): Tab | null {
    return this.kept?.tab ?? null;
  }

  /** Close `tab`, and keep it instead of the one kept before. */
  keep(tab: Tab): void {
    this.kept = { tab, index: this.state.tabIndex(tab.id) };
    this.state.closeTab(tab.id);
  }

  /**
   * Put a closed tab back, as it was when it was closed, and show it. The one
   * kept here gets its place back; another, which a comparison has, is the last.
   */
  restore(tab: Tab): void {
    const { tabs } = this.state;
    const kept = this.kept?.tab === tab ? this.kept : null;
    if (!tabs.includes(tab)) {
      tabs.splice(kept?.index ?? tabs.length, 0, tab);
    }
    if (kept) {
      this.kept = null;
    }
    this.state.activeTabId = tab.id;
    this.state.emit('tabs');
  }
}
