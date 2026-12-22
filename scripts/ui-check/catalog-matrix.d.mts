// SPDX-License-Identifier: MIT
export interface SizeOptions {
  viewport: { width: number; height: number };
  isMobile?: boolean;
  hasTouch?: boolean;
}
export declare const SIZES: Record<'desktop' | 'laptop' | 'tablet' | 'phone', SizeOptions>;
export declare const LOCALES: Record<'en' | 'ja', string>;
export declare const LOOKS: Record<'light' | 'dark' | 'hybrid', [string, string]>;
export declare const DEFAULT_OUT: string;
export declare const USAGE: string;
export interface CatalogState {
  id: string;
  group: string;
  title: string;
  doc: string;
  sizes?: string[];
  /** In the middle of typing: a phone's keyboard is meant to be up. */
  typing?: true;
  act?: (app: unknown) => Promise<void> | void;
}
export interface CatalogOptions {
  states: string[];
  sizes: string[];
  locales: string[];
  looks: string[];
  label: string;
  out: string;
  dist: string;
  jobs: number;
  scale: number;
  compare: string | null;
  compareOnly: boolean;
  failOnProblems: boolean;
  list: boolean;
  help: boolean;
}
export interface Capture<S extends CatalogState = CatalogState> {
  state: S;
  size: string;
  locale: string;
  look: string;
  name: string;
}
export declare function parseArgs(argv: string[]): CatalogOptions;
export declare function selectStates<S extends CatalogState>(states: S[], patterns: string[]): S[];
export declare function captureName(stateId: string, size: string, locale: string, look: string): string;
export declare function expandMatrix<S extends CatalogState>(
  states: S[],
  options: { sizes: string[]; locales: string[]; looks: string[] },
): Capture<S>[];
export declare function lintStates(
  states: CatalogState[],
  known: { groups: string[]; docs: string[] },
): string[];
