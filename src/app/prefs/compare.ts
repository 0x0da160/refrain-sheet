// SPDX-License-Identifier: MIT
/** How this browser shows a comparison of two files: the last choice stays for the next one. */
import { safeStorageGet, safeStorageSet } from '../storage';

const STORAGE_KEY = 'refrain-sheet.compare';

export const COMPARE_LAYOUTS = ['side', 'one', 'list', 'flip'] as const;
/** Side by side, in one table (or text), a list of the changes, or one file over the other. */
export type CompareLayout = (typeof COMPARE_LAYOUTS)[number];

export const COMPARE_RANGES = ['all', 'around', 'changes'] as const;
/** Every row, the changes with a few rows around them, or the changes alone. */
export type CompareRange = (typeof COMPARE_RANGES)[number];

export const COMPARE_LEVELS = ['row', 'cell', 'text'] as const;
/** The smallest part a change is highlighted in. */
export type CompareLevel = (typeof COMPARE_LEVELS)[number];

export const COMPARE_PALETTES = ['greenRed', 'blueOrange'] as const;
export type ComparePalette = (typeof COMPARE_PALETTES)[number];

export interface ComparePreferences {
  layout: CompareLayout;
  /** At a phone's width, where two tables side by side are too narrow to read. */
  phoneLayout: CompareLayout;
  range: CompareRange;
  level: CompareLevel;
  palette: ComparePalette;
  /** Count a different writing of the same value as the same. */
  ignoreStyle: boolean;
}

const DEFAULTS: ComparePreferences = {
  layout: 'side',
  phoneLayout: 'list',
  range: 'around',
  level: 'text',
  palette: 'greenRed',
  ignoreStyle: false,
};

const oneOf = <T extends string>(value: unknown, choices: readonly T[], fallback: T): T =>
  choices.find((choice) => choice === value) ?? fallback;

export function getComparePreferences(): ComparePreferences {
  let stored: Partial<Record<keyof ComparePreferences, unknown>>;
  try {
    stored = Object(JSON.parse(safeStorageGet(STORAGE_KEY) ?? '{}'));
  } catch {
    stored = {};
  }
  return {
    layout: oneOf(stored.layout, COMPARE_LAYOUTS, DEFAULTS.layout),
    phoneLayout: oneOf(stored.phoneLayout, COMPARE_LAYOUTS, DEFAULTS.phoneLayout),
    range: oneOf(stored.range, COMPARE_RANGES, DEFAULTS.range),
    level: oneOf(stored.level, COMPARE_LEVELS, DEFAULTS.level),
    palette: oneOf(stored.palette, COMPARE_PALETTES, DEFAULTS.palette),
    ignoreStyle: stored.ignoreStyle === true,
  };
}

export function setComparePreferences(changes: Partial<ComparePreferences>): void {
  safeStorageSet(STORAGE_KEY, JSON.stringify({ ...getComparePreferences(), ...changes }));
}
