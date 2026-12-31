// SPDX-License-Identifier: MIT
/** The browser's Open dialog for tests, where the user picks the files `files`, by name. */
import { vi } from 'vitest';
import { utf8 } from './helpers';

/** Undone by `vi.unstubAllGlobals()`. */
export function pickFilesToOpen(files: Record<string, string | Uint8Array>): void {
  const handles = Object.entries(files).map(([name, content]) => {
    const bytes = typeof content === 'string' ? utf8(content) : content;
    return { kind: 'file', name, getFile: async () => new File([bytes.slice()], name) };
  });
  vi.stubGlobal(
    'showOpenFilePicker',
    vi.fn(async () => handles),
  );
}
