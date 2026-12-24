// SPDX-License-Identifier: MIT
/** Small DOM and event helpers used by the `Grid` class (`./index.ts`). */
import { t } from '../../app/i18n';
import type { TextRun } from '../../core/workbook/rich-text';
import { el } from '../dom';
import type { GridCore } from './core';

/**
 * Leading-edge per-frame coalescing for high-frequency pointer events (drag
 * selection, column resizing, fill preview). The first event applies
 * immediately for instant feedback; further events within the same frame
 * only remember the latest argument, which is applied on the next frame.
 */
export function frameCoalesced<T>(apply: (arg: T) => void): (arg: T) => void {
  let queued: { arg: T } | null = null;
  let scheduled = false;
  return (arg: T) => {
    if (scheduled) {
      queued = { arg };
      return;
    }
    apply(arg);
    scheduled = true;
    const raf = (globalThis as { requestAnimationFrame?: (cb: () => void) => void }).requestAnimationFrame;
    const schedule = typeof raf === 'function' ? raf : (fn: () => void) => setTimeout(fn, 16);
    schedule(() => {
      scheduled = false;
      if (queued) {
        const { arg: latest } = queued;
        queued = null;
        apply(latest);
      }
    });
  };
}

/** Ctrl+B / Ctrl+I / Ctrl+U (Cmd on macOS): the text property the key toggles, else null. */
export function richFormatKeyOf(event: KeyboardEvent): 'bold' | 'italic' | 'underline' | null {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) {
    return null;
  }
  const key = event.key.toLowerCase();
  return key === 'b' ? 'bold' : key === 'i' ? 'italic' : key === 'u' ? 'underline' : null;
}

/** A new grid sink textarea (see `Grid.sink`), not yet wired or mounted. */
export function createSink(): HTMLTextAreaElement {
  return el('textarea', {
    className: 'grid-sink',
    attrs: {
      rows: '1',
      spellcheck: 'false',
      autocapitalize: 'off',
      autocomplete: 'off',
      tabindex: '-1',
      'aria-label': t('grid.label'),
    },
  });
}

/**
 * What an editor's cell gets: the text, the runs of its formatted parts and
 * the year chosen for a date without one. The formatted field is read first,
 * since that writes its text back to the input.
 */
export function typedEntry({
  input,
  rich,
  autocomplete,
}: NonNullable<GridCore['editor']>): [value: string, runs: TextRun[] | null | undefined, year?: number] {
  const runs = rich?.runs();
  return [input.value, runs, autocomplete.year];
}
