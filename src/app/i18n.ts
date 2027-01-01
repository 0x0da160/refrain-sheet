// SPDX-License-Identifier: MIT
import * as packedCatalogs from 'packed:catalogs';
import { unpack } from '../core/unpack';
import { isPhoneWidth } from './phone-layout';
import { safeStorageGet, safeStorageSet } from './storage';

export type LocaleId = 'en' | 'ja';

/** Every language the app is shown in. */
export const LOCALES: readonly LocaleId[] = ['en', 'ja'];

/** The texts of each language (`src/locales/`), empty until {@link loadCatalogs} is done. */
export const CATALOGS: Record<LocaleId, Record<string, string>> = { en: {}, ja: {} };

/** Unpacks the texts. `src/main.ts` waits for it before anything reads one. */
export async function loadCatalogs(): Promise<void> {
  const bytes = await unpack(packedCatalogs);
  // The keys, then the texts of each language in the order of LOCALES (scripts/lib/packed-data.mjs).
  const [keys, ...texts] = JSON.parse(new TextDecoder().decode(bytes)) as string[][];
  LOCALES.forEach((locale, language) => {
    keys.forEach((key, i) => {
      CATALOGS[locale][key] = texts[language][i];
    });
  });
}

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
 * The marks an explanatory catalog value may carry for the screens that draw
 * it as formatted text (`tFormatted` in `src/ui/formatted-text.ts`, design system
 * D-61): `**…**` around the point a reader must not miss, and `` `…` ``
 * around a literal — a formula, a value, a key. The sample documents
 * (`sample.*`) are the text of a file, so their asterisks and backquotes are content.
 */
const MARKS = /\*\*|`/g;

/** `text` without the formatting marks of {@link MARKS}. */
export function stripMarks(text: string): string {
  return text.includes('`') || text.includes('**') ? text.replace(MARKS, '') : text;
}

/**
 * The suffix of a key's phone variant. A text that tells the reader to press
 * a key combination (`Ctrl+Z`) has a `<key>.phone` variant that names the
 * on-screen button instead (ツールバーの「元に戻す」), since a phone has no
 * such keys, and a text that would break in the middle of a word on a phone
 * has a shorter one; at a phone's width, where the bottom action bar is
 * (design system D-56), it is used in place of the key.
 */
const PHONE_VARIANT = '.phone';

/** `key`, or its phone variant at a phone's width when it has one. */
function keyForScreen(key: string): string {
  const variant = `${key}${PHONE_VARIANT}`;
  return variant in CATALOGS.en && isPhoneWidth() ? variant : key;
}

/**
 * A key's catalog value as written, formatting marks and `{param}`
 * placeholders included: the source `tFormatted` (`src/ui/formatted-text.ts`) formats.
 * At a phone's width a key's phone variant is read instead, here and so in
 * {@link t} too, so what is drawn and what is read stay the same text.
 * Falls back like {@link t}.
 */
export function markedTemplate(key: string): string {
  const shown = keyForScreen(key);
  return CATALOGS[current][shown] ?? CATALOGS.en[shown] ?? key;
}

/**
 * Translate a key with `{param}` substitution. Missing keys fall back to
 * English, then to the key itself. The formatting marks (`**`, `` ` ``) are
 * dropped, so a label, a tooltip, an accessible name or a notification reads
 * as plain text; a parameter's value is never changed.
 */
export function t(key: string, params?: Record<string, string | number>): string {
  const marked = markedTemplate(key);
  const template = key.startsWith('sample.') ? marked : stripMarks(marked);
  if (!params) {
    return template;
  }
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : whole,
  );
}
