// SPDX-License-Identifier: MIT
/**
 * The actions run most recently from the action search and the menus, newest
 * first: what the action search lists while its field is empty (design
 * system D-54). Kept on this device only, like the other preferences.
 */
import { safeStorageGet, safeStorageSet } from './storage';

const RECENT_ACTIONS_KEY = 'refrain-csv-html.recentActions';

/** How many the action search shows. */
export const RECENT_ACTIONS_MAX = 5;

/** The remembered command ids, newest first (at most {@link RECENT_ACTIONS_MAX}). */
export function getRecentActions(): string[] {
  const raw = safeStorageGet(RECENT_ACTIONS_KEY);
  if (!raw) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === 'string').slice(0, RECENT_ACTIONS_MAX)
      : [];
  } catch {
    return [];
  }
}

/** Help > Search Actions… opens the search itself: it is not an action to find again. */
const NOT_REMEMBERED = new Set(['app.findAction']);

/** Put `id` first, dropping an earlier mention of it and the oldest past the limit. */
export function rememberAction(id: string): void {
  if (NOT_REMEMBERED.has(id)) {
    return;
  }
  const next = [id, ...getRecentActions().filter((known) => known !== id)].slice(0, RECENT_ACTIONS_MAX);
  safeStorageSet(RECENT_ACTIONS_KEY, JSON.stringify(next));
}
