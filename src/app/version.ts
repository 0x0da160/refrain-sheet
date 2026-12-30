// SPDX-License-Identifier: MIT
import { APP_VERSION } from '../core/app-identity';

/** The changes under `[Unreleased]` in CHANGELOG.md, counted by the build (vite.config.ts). */
declare const __UNRELEASED_CHANGES__: number;

/**
 * How many changes this build has that the release it is numbered after has
 * not. The hosted app goes online with every merge, and its number goes up
 * only with a release; a downloaded release always has none.
 */
export const UNRELEASED_CHANGES: number = __UNRELEASED_CHANGES__;

/** `v0.1.1`, or `v0.1.1+` for a build with changes made since that release. */
export function displayVersion(version: string, unreleased: number): string {
  return `v${version}${unreleased > 0 ? '+' : ''}`;
}

/**
 * The application version formatted for display. The raw identity
 * (`APP_NAME`, `APP_VERSION`) lives in `src/core/app-identity.ts`, the single
 * source that the About dialog, the home screen, and the metadata written into
 * saved `.rsf` documents all read from.
 */
export const APP_VERSION_DISPLAY = displayVersion(APP_VERSION, UNRELEASED_CHANGES);
