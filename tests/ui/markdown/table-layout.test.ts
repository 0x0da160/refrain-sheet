// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Which columns `TableLayout` writes on a Markdown table, and when. jsdom lays
 * nothing out, so the widths that a browser would measure are stood in for:
 * ten pixels a character. A real layout is checked in
 * `scripts/ui-check/markdown-tables.mjs`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MarkdownTableView } from '../../../src/core/markdown/theme';
import { tableFrame, TableLayout } from '../../../src/ui/markdown/table-layout';

const CHARACTER = 10;
let room = 400;

beforeEach(() => {
  room = 400;
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(() => room);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const table = this.closest('table')!;
    const column = (this as HTMLTableCellElement).cellIndex;
    const texts = Array.from(table.rows).map((row) => row.cells[column].textContent ?? '');
    const lengths = table.classList.contains('is-measured-long')
      ? texts.map((text) => text.length)
      : texts.flatMap((text) => text.split(' ')).map((word) => word.length);
    return new DOMRect(0, 0, Math.max(...lengths) * CHARACTER, 0);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.textContent = '';
});

function shown(rows: string[][], view: () => MarkdownTableView = () => 'fit') {
  const surface = document.createElement('div');
  surface.style.fontSize = `${CHARACTER}px`;
  const table = document.createElement('table');
  const body = table.createTBody();
  for (const texts of rows) {
    const row = body.insertRow();
    for (const text of texts) {
      const cell = row.insertCell();
      cell.textContent = text;
      cell.style.cssText = `padding: 0; border-right-width: 0; font-size: ${CHARACTER}px`;
    }
  }
  table.style.fontSize = `${CHARACTER}px`;
  document.body.append(surface);
  const layout = new TableLayout(surface, view);
  surface.append(tableFrame(table));
  const widths = (): number[] =>
    [...table.querySelectorAll('col')].map((column) => Number.parseFloat(column.style.width));
  return { layout, surface, table, body, widths };
}

/** A sentence of `length` characters, in words of nine. */
const sentence = (length: number): string => 'some text '.repeat(length / 10).trim();

describe('TableLayout', () => {
  it('leaves a table that fits to the browser', async () => {
    const { table, widths } = shown([['a', 'short']]);
    await Promise.resolve();
    expect(widths()).toEqual([]);
    expect(table.classList.contains('is-fitted')).toBe(false);
  });

  it('writes the columns of a wide one, a short label staying whole', async () => {
    const { surface, table, widths } = shown([['label', sentence(200)]]);
    await Promise.resolve();
    expect(table.classList.contains('is-fitted')).toBe(true);
    expect(widths()[0]).toBeGreaterThanOrEqual(50);
    expect(widths()[0] + widths()[1]).toBeLessThanOrEqual(400);
    // The copy it was measured in is gone.
    expect(surface.querySelectorAll('table')).toHaveLength(1);
  });

  it('lets the table run on when it is to be scrolled', async () => {
    let view: MarkdownTableView = 'scroll';
    const { layout, widths } = shown([['label', sentence(600), sentence(600)]], () => view);
    await Promise.resolve();
    expect(widths()[1]).toBe(300);
    view = 'fit';
    layout.refresh(false);
    expect(widths().reduce((sum, width) => sum + width)).toBeLessThanOrEqual(400);
  });

  it('keeps up with what is typed, and with the room there is', async () => {
    const { layout, body, table, widths } = shown([['label', sentence(200)]]);
    await Promise.resolve();
    const before = widths();
    body.rows[0].cells[0].textContent = 'a much longer label';
    await Promise.resolve();
    expect(widths()[0]).toBeGreaterThan(before[0]);
    body.rows[0].cells[1].textContent = 'x';
    await Promise.resolve();
    expect(widths()).toEqual([]);
    expect(table.style.width).toBe('');
    room = 100;
    layout.refresh(false);
    expect(widths()).toHaveLength(2);
  });

  it('leaves the columns alone while they stay as wide', async () => {
    const { layout, table } = shown([['label', sentence(200)]]);
    await Promise.resolve();
    const group = table.querySelector('colgroup');
    layout.refresh();
    expect(table.querySelector('colgroup')).toBe(group);
  });

  it('lays out a table that takes another’s place', async () => {
    const { table } = shown([['label', sentence(200)]]);
    await Promise.resolve();
    const next = table.cloneNode(true) as HTMLTableElement;
    next.querySelector('colgroup')!.remove();
    next.classList.remove('is-fitted');
    table.replaceWith(next);
    await Promise.resolve();
    expect(next.querySelectorAll('col')).toHaveLength(2);
  });

  it('marks a table too long for its frame to scroll while it is edited', async () => {
    const { table } = shown(Array.from({ length: 151 }, () => ['a', 'b']));
    await Promise.resolve();
    expect(table.parentElement!.classList.contains('is-long')).toBe(true);
    table.tBodies[0].deleteRow(0);
    await Promise.resolve();
    expect(table.parentElement!.classList.contains('is-long')).toBe(false);
  });
});
