// SPDX-License-Identifier: MIT
/**
 * What the user is told when a file could not be opened. The words of the
 * browser, or of a part of the app ("unreachable"), say nothing to them, so
 * those only go to the console.
 */
import { t } from './i18n';

const GIB = 1024 ** 3;

/** `bytes` in GiB, with one decimal. */
export function inGiB(bytes: number): string {
  return (Math.ceil((bytes / GIB) * 10) / 10).toFixed(1);
}

/** Why a file could not be opened, as far as the browser says. */
function reasonOf(err: unknown): 'no-memory' | 'moved-or-deleted' | 'not-readable' | 'unknown' {
  // What an array that finds no memory ends with, and what the WASM core does when it finds none.
  const isWasmError = typeof WebAssembly !== 'undefined' && err instanceof WebAssembly.RuntimeError;
  if (err instanceof RangeError || isWasmError) {
    return 'no-memory';
  }
  if (!(err instanceof DOMException)) {
    return 'unknown';
  }
  if (err.name === 'NotFoundError') {
    return 'moved-or-deleted';
  }
  return err.name === 'NotReadableError' || err.name === 'NotAllowedError' ? 'not-readable' : 'unknown';
}

/** The memory a file takes, or null when that is not known: to find out takes some memory too. */
function needed(memory?: () => number): string | null {
  try {
    return memory ? inGiB(memory()) : null;
  } catch {
    return null;
  }
}

/** That the file `name` could not be opened because of `err`. `memory` gives how much it takes, where that is known. */
export function openFailedText(name: string, err: unknown, memory?: () => number): string {
  console.error(err);
  const reason = reasonOf(err);
  const needs = reason === 'no-memory' ? needed(memory) : null;
  return needs === null
    ? t(`notify.openFailed.${reason}`, { name })
    : t('notify.openFailed.no-memory-for', { name, memory: needs });
}
