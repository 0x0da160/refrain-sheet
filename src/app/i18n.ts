// SPDX-License-Identifier: MIT
import en from '../locales/en.json';
import ja from '../locales/ja.json';
import { safeStorageGet, safeStorageSet } from './storage';

export type LocaleId = 'en' | 'ja';

/** Every language the app is shown in. */
export const LOCALES: readonly LocaleId[] = ['en', 'ja'];

export const CATALOGS: Record<LocaleId, Record<string, string>> = { en, ja };

const STORAGE_KEY = 'refrain-csv-html.locale';

let current: LocaleId = 'en';
const listeners = new Set<() => void>();

/** Pick the initial locale: stored preference first, then browser language (Japanese preferred in Japanese environments). */
export function initLocale(): LocaleId {
  const stored = safeStorageGet(STORAGE_KEY);
  if (stored === 'en' || stored === 'ja') {
    current = stored;
    return current;
  }
  const lang = globalThis.navigator?.language ?? '';
  current = lang.toLowerCase().startsWith('ja') ? 'ja' : 'en';
  return current;
}

export function getLocale(): LocaleId {
  return current;
}

/** A stored timestamp (ms since the epoch) as a date and time, in the UI language's format. */
export function formatDateTime(ms: number): string {
  return new Date(ms).toLocaleString(current === 'ja' ? 'ja-JP' : 'en-US');
}

/** A stored timestamp as a medium date and a short time (a recent file's "opened at"), in the UI language. */
export function formatShortDateTime(ms: number): string {
  return new Date(ms).toLocaleString(current, { dateStyle: 'medium', timeStyle: 'short' });
}

export function setLocale(locale: LocaleId): void {
  if (locale === current) {
    return;
  }
  current = locale;
  safeStorageSet(STORAGE_KEY, locale);
  for (const fn of listeners) {
    fn();
  }
}

export function onLocaleChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * Translate a key with `{param}` substitution. Missing keys fall back to
 * English, then to the key itself.
 */
export function t(key: string, params?: Record<string, string | number>): string {
  const template = CATALOGS[current][key] ?? CATALOGS.en[key] ?? key;
  if (!params) {
    return template;
  }
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : whole,
  );
}
