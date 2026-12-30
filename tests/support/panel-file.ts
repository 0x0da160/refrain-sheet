// SPDX-License-Identifier: MIT
import type { PanelFile } from '../../src/app/ports/ui-port';

interface FileState {
  isShown: boolean;
  isGone: boolean;
  isProtected: boolean;
}

/** The file of a panel as the panel follows it, which `change` changes from outside the panel. */
export function panelFile(
  given: Partial<FileState> = {},
  name = 'book.rsf',
): PanelFile & { change(next: Partial<FileState>): void } {
  const now = { isShown: true, isGone: false, isProtected: false, ...given };
  const listeners = new Set<() => void>();
  const change = (next: Partial<FileState>): void => {
    Object.assign(now, next);
    [...listeners].forEach((listener) => listener());
  };
  return {
    name: () => name,
    isShown: () => now.isShown,
    isGone: () => now.isGone,
    isProtected: () => now.isProtected,
    unprotect: () => change({ isProtected: false }),
    onChange(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    change,
  };
}
