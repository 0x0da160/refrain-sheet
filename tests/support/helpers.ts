// SPDX-License-Identifier: MIT
// `fs` is declared ambiently in tests/support/node-shims.d.ts (no @types/node needed).
import { readFileSync } from 'fs';
import { expect } from 'vitest';
import { t } from '../../src/app/i18n';
import type { DelimiterId } from '../../src/core/csv/byte-csv-parser';
import { encodeText, type EncodingId } from '../../src/core/csv/encoding';
import { LosslessDocument } from '../../src/core/csv/lossless-document';
import { readIndex } from '../../src/core/csv/pieces';
import { readTable } from '../../src/core/csv/read-table';
import { readSaved, type TableAfterSave } from '../../src/core/csv/saved-document';
import { serializeDocument, KEEP_SAVE_OPTIONS, type SaveOptions } from '../../src/core/csv/serializer';
import { runAtOnce } from '../../src/core/paced-work';

/** One stylesheet with its `@import`s replaced by what they load, in order. */
function readCssWithImports(path: string): string {
  const folder = path.slice(0, path.lastIndexOf('/'));
  return readFileSync(path, 'utf8').replace(
    /^@import '(.+?)'(?: layer\((.+?)\))?;$/gm,
    (_match, rel: string, layer?: string) => {
      const css = readCssWithImports(`${folder}/${rel}`);
      return layer ? `@layer ${layer} {\n${css}\n}` : css;
    },
  );
}

/**
 * The app's real stylesheet, assembled the way the build sees it: the design
 * system's tokens and components, then the app's own files. jsdom does not
 * apply linked stylesheets and vitest stubs CSS imports, so tests that assert
 * on stylesheet source read this instead of a single file.
 */
export function readBundledCss(): string {
  return readCssWithImports('src/styles/index.css');
}

export function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

export function enc(text: string, encoding: EncodingId): Uint8Array {
  return encodeText(text, encoding);
}

export function concat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

export function doc(
  input: Uint8Array | string,
  interpretation?: { encoding?: EncodingId; delimiter?: DelimiterId },
): LosslessDocument {
  const bytes = typeof input === 'string' ? utf8(input) : input;
  return LosslessDocument.fromBytes(bytes, interpretation);
}

/** {@link doc}, whose table is read in pieces of `pieceBytes`, as the one of a large file is in larger pieces. */
export function docInPieces(input: Uint8Array | string, pieceBytes: number): LosslessDocument {
  const bytes = typeof input === 'string' ? utf8(input) : input;
  const table = runAtOnce(readTable(bytes));
  const { delimiter, encoding } = table.index;
  const index = runAtOnce(readIndex(table.tableBytes, { delimiter, encoding, pieceBytes }));
  return LosslessDocument.fromTable(bytes, { ...table, index });
}

/** Narrow an EditorDocument union member to the CSV document (asserting). */
export function asCsv(document: { kind: string }): LosslessDocument {
  expect(document.kind).toBe('csv');
  return document as LosslessDocument;
}

/** Serialize with the given options and assert success, returning the bytes. */
export function saved(document: LosslessDocument, options: SaveOptions = KEEP_SAVE_OPTIONS): Uint8Array {
  const result = serializeDocument(document, options);
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error('unreachable');
  return result.bytes;
}

/** Save `document`, and read what was written as the app does: the file, and what its tab goes on with. */
export function savedAndRead(
  document: LosslessDocument,
  options: SaveOptions = KEEP_SAVE_OPTIONS,
): { bytes: Uint8Array; after: TableAfterSave } {
  const written = serializeDocument(document, options);
  if (!written.ok) throw new Error('not saved');
  return { bytes: written.bytes, after: runAtOnce(readSaved(document, written, options)) };
}

/** Assert that saving the (unedited) document reproduces the input byte-for-byte. */
export function expectIdentity(input: Uint8Array | string, interpretation?: Parameters<typeof doc>[1]): void {
  const bytes = typeof input === 'string' ? utf8(input) : input;
  const document = doc(bytes, interpretation);
  const result = serializeDocument(document);
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.mode).toBe('identity');
  expect(Array.from(result.bytes)).toEqual(Array.from(bytes));
  // Normal saves must reuse the originally loaded buffer, not a re-serialization.
  expect(result.bytes).toBe(document.bytes);
}

/**
 * The items of a side panel's "Panel position" menu, opened the way a click
 * on the header button opens it: the four dock sides, then Maximize Panel.
 */
export function openSidePanelPlacementMenu(panel: Element): HTMLButtonElement[] {
  panel.querySelector<HTMLButtonElement>('.side-panel-placement-btn')!.click();
  return Array.from(document.querySelectorAll<HTMLButtonElement>('.context-menu .menu-item'));
}

/** Chooses the item labelled `label` from a side panel's "Panel position" menu. */
export function chooseSidePanelPlacement(panel: Element, label: string): void {
  const item = openSidePanelPlacementMenu(panel).find(
    (b) => b.querySelector('.label')?.textContent === label,
  );
  if (!item) {
    throw new Error(`"${label}" is not in the panel position menu`);
  }
  item.click();
}

/** Docks the side panels to `position` from `panel`'s "Panel position" menu. */
export function dockSidePanel(panel: Element, position: 'top' | 'right' | 'bottom' | 'left'): void {
  chooseSidePanelPlacement(panel, t(`dialog.sidePanel.position.${position}`));
}

/**
 * What saving `source` without the records in `deleted` (original numbering)
 * should give, built from the record spans alone — not from the serializer or
 * its planner, so it can check them. `source` has no deleted rows. Follows
 * knowledge/domains/csv-preservation-guarantee.md: the BOM, then every other record with
 * its own line ending; when the file had no final newline and its last
 * record is deleted, the new last row loses its line ending, unless that row
 * is empty.
 */
export function bytesWithoutRecords(source: LosslessDocument, deleted: ReadonlySet<number>): Uint8Array {
  const n = source.recordCount;
  const kept: number[] = [];
  for (let r = 0; r < n; r++) {
    if (!deleted.has(r)) kept.push(r);
  }
  const parts: Uint8Array[] = [source.bytes.subarray(0, source.bomLength)];
  const lastSpan = n > 0 ? source.recordSpan(n - 1) : null;
  const tail =
    lastSpan !== null && deleted.has(n - 1) && lastSpan.termStart === lastSpan.termEnd && kept.length > 0;
  kept.forEach((r, i) => {
    const span = source.recordSpan(r)!;
    const isLast = i === kept.length - 1;
    const end = tail && isLast && span.end > span.start ? span.termStart : span.termEnd;
    parts.push(source.bytes.subarray(span.start, end));
  });
  return concat(...parts);
}

/** Every row's fields as [value, quoted, malformed], to compare how two CSV documents read. */
export function readRows(document: LosslessDocument): Array<Array<[string, boolean, boolean]>> {
  const rows: Array<Array<[string, boolean, boolean]>> = [];
  for (let r = 0; r < document.rowCount; r++) {
    const row: Array<[string, boolean, boolean]> = [];
    for (let c = 0; c < document.fieldCount(r); c++) {
      const field = document.getField(r, c)!;
      row.push([field.value, field.quoted, field.malformed]);
    }
    rows.push(row);
  }
  return rows;
}

/** Delete the visible `rows`, asserting that the deletion is allowed. */
export function deleteRows(document: LosslessDocument, rows: number[]): void {
  const check = document.checkRowDeletion(rows);
  expect(check).toMatchObject({ ok: true });
  if (check.ok) {
    document.deleteRecords(check.records);
  }
}
