// SPDX-License-Identifier: MIT
/**
 * Color-theme preference (light / dark / follow the system).
 *
 * The choice is an **application-level** preference stored only in
 * `localStorage` — it never touches document bytes, RSF data, formulas, or
 * calculations; it is pure display state. The resolved theme is applied by
 * setting a single `data-theme` attribute (`"light"`, `"dark"` or `"hybrid"`)
 * plus the matching `color-scheme` on the document root; every surface reads
 * its colors from the design-system tokens keyed off that attribute
 * (`design-system/`, loaded by `src/styles/index.css`), so no per-element
 * work is needed.
 *
 * When the choice is `"system"` or `"hybrid"` the resolved theme follows
 * `prefers-color-scheme`, and a `matchMedia` listener re-applies it live when
 * the OS/browser theme changes. Nothing is ever sent anywhere.
 *
 * When `"hybrid"` resolves dark, the root gets `data-theme="hybrid"` instead of
 * `"dark"`: the design system's hybrid theme, a dark shell around a light
 * canvas, so the spreadsheet area stays light independent of the rest of the
 * UI (#363). The root also carries `data-theme-choice` with the raw choice.
 */
import { safeStorageGet, safeStorageSet } from './storage';

export type ThemeChoice = 'system' | 'light' | 'dark' | 'hybrid';

/** All choices, in menu order. */
export const THEMES: readonly ThemeChoice[] = ['system', 'light', 'dark', 'hybrid'];

/** New users get the hybrid theme: UI chrome follows the OS/browser preference, grid stays light (#393). */
export const DEFAULT_THEME: ThemeChoice = 'hybrid';

const STORAGE_KEY = 'refrain-csv-html.theme';

/** The colours of the app's own surfaces, in any theme (design system D-116). `paper` is the tokens as they are. */
export type ColorsChoice = 'paper' | 'gray' | 'blue' | 'green' | 'rose';

/** All of them, in menu order; the first is the default. */
export const COLORS: readonly ColorsChoice[] = ['paper', 'gray', 'blue', 'green', 'rose'];

const COLORS_KEY = 'refrain-csv-html.colors';

/** The stored choice of colours, or the default. */
export function getColors(): ColorsChoice {
  const stored = safeStorageGet(COLORS_KEY);
  return COLORS.find((id) => id === stored) ?? COLORS[0];
}

/** Put `choice` on the document root, where app-colors.css reads it. */
export function markColors(choice: ColorsChoice): void {
  globalThis.document?.documentElement.setAttribute('data-colors', choice);
}

/** Keep and show `choice`. */
export function setColors(choice: ColorsChoice): void {
  safeStorageSet(COLORS_KEY, choice);
  markColors(choice);
}

/** The i18n label key for a theme choice (localized in en/ja catalogs). */
export function themeLabelKey(id: ThemeChoice): string {
  return `theme.${id}`;
}

/** True for a recognized theme choice. */
export function isThemeChoice(value: unknown): value is ThemeChoice {
  return typeof value === 'string' && (THEMES as readonly string[]).includes(value);
}

/** The current theme choice: the stored preference, or the default. */
export function getTheme(): ThemeChoice {
  const stored = safeStorageGet(STORAGE_KEY);
  return isThemeChoice(stored) ? stored : DEFAULT_THEME;
}

function darkMedia(): MediaQueryList | null {
  return typeof globalThis.matchMedia === 'function'
    ? globalThis.matchMedia('(prefers-color-scheme: dark)')
    : null;
}

/**
 * Resolve a choice to a concrete theme for the document root; `"system"` and
 * `"hybrid"` both follow `prefers-color-scheme` (hybrid's grid-stays-light
 * behavior is a CSS override on top of this, not a different root theme).
 */
export function resolveTheme(choice: ThemeChoice): 'light' | 'dark' {
  if (choice === 'system' || choice === 'hybrid') {
    return darkMedia()?.matches ? 'dark' : 'light';
  }
  return choice;
}

let currentChoice: ThemeChoice = DEFAULT_THEME;
let mediaListenerAttached = false;

/**
 * Observers of the **resolved** theme (`"light"` / `"dark"`). Almost every
 * surface reacts through CSS custom properties keyed off `data-theme` and
 * needs nothing here; this exists for the few things CSS cannot express — the
 * theme-specific application icon, whose `src` is a different asset per theme
 * (see `src/ui/app-icon.ts`). Notified for explicit switches *and* for
 * `prefers-color-scheme` changes while the choice follows them.
 */
const resolvedListeners = new Set<(resolved: 'light' | 'dark') => void>();
let lastNotified: 'light' | 'dark' | null = null;

/**
 * Observe the resolved theme. The callback fires whenever the resolved value
 * actually changes (never on a no-op re-apply). Returns an unsubscribe
 * function.
 */
export function onResolvedThemeChange(fn: (resolved: 'light' | 'dark') => void): () => void {
  resolvedListeners.add(fn);
  return () => {
    resolvedListeners.delete(fn);
  };
}

/**
 * The resolved theme on screen. Not always the stored one: Settings shows a
 * theme before it is saved. Before the first {@link applyTheme}, the stored one.
 */
export function shownTheme(): 'light' | 'dark' {
  return lastNotified ?? resolveTheme(getTheme());
}

/**
 * Put `choice` on the document root, and return what it resolves to. That is
 * all src/boot.ts needs, before anything is drawn: {@link applyTheme}, which
 * the app calls once it runs, also follows later changes of the system's theme.
 */
export function markRoot(choice: ThemeChoice): 'light' | 'dark' {
  const resolved = resolveTheme(choice);
  const root = globalThis.document?.documentElement;
  if (root) {
    // A dark hybrid is its own design-system theme: dark shell, light canvas.
    root.setAttribute('data-theme', choice === 'hybrid' && resolved === 'dark' ? 'hybrid' : resolved);
    root.setAttribute('data-theme-choice', choice);
    // Hint native form controls / scrollbars to match, alongside the CSS tokens.
    root.style.setProperty('color-scheme', resolved);
  }
  return resolved;
}

function applyResolved(): void {
  const resolved = markRoot(currentChoice);
  if (resolved !== lastNotified) {
    lastNotified = resolved;
    for (const fn of resolvedListeners) {
      fn(resolved);
    }
  }
}

/**
 * Apply a theme to the document root. Attaches a one-time `matchMedia`
 * listener so a `"system"` or `"hybrid"` choice tracks OS/browser theme changes
 * at runtime. Safe to call without a DOM (non-DOM tests): it simply does
 * nothing visible.
 */
export function applyTheme(choice: ThemeChoice = getTheme()): void {
  currentChoice = isThemeChoice(choice) ? choice : DEFAULT_THEME;
  if (!mediaListenerAttached) {
    const media = darkMedia();
    if (media) {
      // Whatever the choice is: light and dark resolve to themselves, so nothing changes for them.
      if (typeof media.addEventListener === 'function') {
        media.addEventListener('change', applyResolved);
      } else if (typeof (media as { addListener?: (fn: () => void) => void }).addListener === 'function') {
        // Safari < 14 / older engines.
        (media as { addListener: (fn: () => void) => void }).addListener(applyResolved);
      }
      mediaListenerAttached = true;
    }
  }
  applyResolved();
}

/** Persist and apply a new theme choice (invalid values fall back to the default). */
export function setTheme(choice: ThemeChoice): ThemeChoice {
  const valid = isThemeChoice(choice) ? choice : DEFAULT_THEME;
  safeStorageSet(STORAGE_KEY, valid);
  applyTheme(valid);
  return valid;
}
