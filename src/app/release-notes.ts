// SPDX-License-Identifier: MIT
/**
 * The release notes shown in Help > Release Notes. They come with the app, in
 * a script of their own that the page names from the start and the browser
 * loads after the app (scripts/lib/release-notes.mjs), so nothing is fetched
 * from anywhere else and they are there offline too.
 */
import { unpack, type PackedData } from '../core/unpack';

/** What Keep a Changelog calls each kind of change. */
type ChangeKind = 'added' | 'changed' | 'deprecated' | 'removed' | 'fixed' | 'security';

/** One change, in each language, and the points under it. `**…**` and `` `…` `` are marks. */
export interface ReleaseNote {
  en: string;
  /** None where the changelog has none: the English text stands for it. */
  ja?: string;
  items?: ReleaseNote[];
}

/** One version, or the changes made since the last one (`version` null). */
export interface ReleaseNotesVersion {
  version: string | null;
  /** `YYYY-MM-DD`. */
  date: string | null;
  changes: Array<{ kind: ChangeKind; notes: ReleaseNote[] }>;
}

declare global {
  // `var` is what makes it a property of globalThis, where the script puts it.
  var refrainReleaseNotes: PackedData | undefined;
}

/** Every version with notes, newest first. Rejects when the script did not arrive. */
export async function loadReleaseNotes(): Promise<ReleaseNotesVersion[]> {
  // The page's load event waits for the script, whether it arrives or not.
  if (!globalThis.refrainReleaseNotes && document.readyState !== 'complete') {
    await new Promise((resolve) => window.addEventListener('load', resolve, { once: true }));
  }
  const packed = globalThis.refrainReleaseNotes;
  if (!packed) {
    throw new Error('the release notes did not load');
  }
  return JSON.parse(new TextDecoder().decode(await unpack(packed))) as ReleaseNotesVersion[];
}
