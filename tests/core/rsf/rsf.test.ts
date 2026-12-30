// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import {
  decodeRsfHistorySnapshot,
  DEFAULT_HISTORY_SNAPSHOT_LIMIT,
  MAX_RSF_HISTORY_SNAPSHOTS,
  RSF_FORMAT_VERSION,
} from '../../../src/core/rsf/codec';
import { RsfHistorySnapshot } from '../../../src/core/rsf/history';
import { VersionHistory } from '../../../src/core/workbook/version-history';
import { decodeRsf, encodeRsf, rsfFromTree, rsfTree } from '../../support/rsf-single-sheet';
import { NEW_DOC_COLS, NEW_DOC_ROWS, RsfDocument } from '../../../src/core/rsf/document';
import { APP_NAME, APP_VERSION } from '../../../src/core/app-identity';
import { doc } from '../../support/helpers';

function rcsvFromCells(cells: Array<[number, number, string]>, rows = 4, cols = 3): RsfDocument {
  // Build a clean (non-dirty) document via the binary container round-trip.
  const bytes = encodeRsf({ name: 'Sheet1', delimiter: ',', rowCount: rows, columnCount: cols, cells });
  const result = RsfDocument.fromBytes(bytes, 'test.rcsv');
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error('unreachable');
  return result.doc;
}

describe('conversion from CSV', () => {
  it('copies current values (including unsaved edits) into a rectangular sheet', () => {
    const csv = doc('a,b,c\n1,2\n');
    csv.setValue(0, 1, 'edited');
    const rcsv = RsfDocument.fromLossless(csv, 'x.rcsv');
    expect(rcsv.rowCount).toBe(2);
    expect(rcsv.columnCount).toBe(3);
    expect(rcsv.getValue(0, 1)).toBe('edited');
    expect(rcsv.getValue(1, 0)).toBe('1');
    expect(rcsv.getValue(1, 2)).toBe(''); // jagged row padded
    expect(rcsv.delimiter).toBe(',');
  });
});

describe('formulas in the document', () => {
  it('computes display values while preserving the formula expression', () => {
    const sheet = rcsvFromCells([
      [0, 0, '10'],
      [1, 0, '20'],
      [2, 0, '=SUM(A1:A2)'],
    ]);
    expect(sheet.getValue(2, 0)).toBe('=SUM(A1:A2)');
    expect(sheet.getDisplayValue(2, 0)).toBe('30');
    expect(sheet.isFormulaCell(2, 0)).toBe(true);
    expect(sheet.isFormulaCell(0, 0)).toBe(false);
    expect(sheet.countFormulaCells()).toBe(1);
  });

  it('recalculates dependents when referenced values change', () => {
    const sheet = rcsvFromCells([
      [0, 0, '1'],
      [1, 0, '=A1*2'],
      [2, 0, '=A2+1'],
    ]);
    expect(sheet.getDisplayValue(2, 0)).toBe('3');
    sheet.setCell(0, 0, '10');
    expect(sheet.getDisplayValue(1, 0)).toBe('20');
    expect(sheet.getDisplayValue(2, 0)).toBe('21');
  });

  it('recalculates when a referenced formula changes', () => {
    const sheet = rcsvFromCells([
      [0, 0, '2'],
      [1, 0, '=A1*3'],
      [2, 0, '=A2*10'],
    ]);
    expect(sheet.getDisplayValue(2, 0)).toBe('60');
    sheet.setCell(1, 0, '=A1*5');
    expect(sheet.getDisplayValue(2, 0)).toBe('100');
  });

  it('detects circular references without crashing', () => {
    const sheet = rcsvFromCells([
      [0, 0, '=B1'],
      [0, 1, '=A1'],
    ]);
    expect(sheet.getDisplayValue(0, 0)).toBe('#CYCLE!');
    expect(sheet.getDisplayValue(0, 1)).toBe('#CYCLE!');
    // Self-reference too.
    sheet.setCell(2, 0, '=A3');
    expect(sheet.getDisplayValue(2, 0)).toBe('#CYCLE!');
    // Breaking the cycle recovers.
    sheet.setCell(0, 1, '7');
    expect(sheet.getDisplayValue(0, 0)).toBe('7');
  });

  it('two formulas over the same range both see a later edit', () => {
    // Reading a large range is cached across formula cells (a common
    // VLOOKUP-table-copied-down pattern); an edit must invalidate it for
    // every reader, not just the one that happens to be recomputed first.
    const sheet = rcsvFromCells([
      [0, 0, '1'],
      [1, 0, '2'],
      [2, 0, '3'],
      [0, 1, '=SUM(A1:A3)'],
      [0, 2, '=SUM(A1:A3)'],
    ]);
    expect(sheet.getDisplayValue(0, 1)).toBe('6');
    expect(sheet.getDisplayValue(0, 2)).toBe('6');
    sheet.setCell(1, 0, '20');
    expect(sheet.getDisplayValue(0, 1)).toBe('24');
    expect(sheet.getDisplayValue(0, 2)).toBe('24');
  });

  it('a self-referential range caught by IFERROR does not poison a later, independent read of the same range', () => {
    // A1 reads a range containing itself while still being evaluated, so its
    // read of its own cell is a transient #CYCLE! placeholder that IFERROR
    // replaces with 42 before A1's real value is memoized. That transient
    // grid must never be cached under the range's key, or B1's separate,
    // non-cyclic SUM over the same range would see the stale placeholder
    // instead of A1's real, memoized value.
    const sheet = rcsvFromCells([
      [0, 0, '=IFERROR(SUM(A1:A3),42)'],
      [1, 0, '5'],
      [2, 0, '3'],
      [0, 1, '=SUM(A1:A3)'],
    ]);
    expect(sheet.getDisplayValue(0, 0)).toBe('42');
    expect(sheet.getDisplayValue(0, 1)).toBe('50');
  });

  it('shows explicit errors for invalid formulas and unsupported functions', () => {
    const sheet = rcsvFromCells([
      [0, 0, '=1+'],
      [0, 1, '=NOPE(1)'],
      [0, 2, '=1/0'],
      [1, 0, '=#REF!'],
    ]);
    expect(sheet.getDisplayValue(0, 0)).toBe('#ERROR!');
    expect(sheet.getDisplayValue(0, 1)).toBe('#NAME?');
    expect(sheet.getDisplayValue(0, 2)).toBe('#DIV/0!');
    expect(sheet.getDisplayValue(1, 0)).toBe('#REF!');
  });
});

describe('versioned .rsf serialization', () => {
  it('writes a skippable Zstandard frame with the RSF2 identifier, then a standard Zstandard frame', () => {
    const bytes = rcsvFromCells([[0, 0, 'v']]).toBytes();
    // 0x184D2A5A, little-endian: ignored by standard zstd tools.
    expect(Array.from(bytes.subarray(0, 4))).toEqual([0x5a, 0x2a, 0x4d, 0x18]);
    expect(new TextDecoder().decode(bytes.subarray(8, 12))).toBe('RSF2');
    // The Zstandard frame magic 0xFD2FB528 follows the 20-byte header frame.
    expect(Array.from(bytes.subarray(20, 24))).toEqual([0x28, 0xb5, 0x2f, 0xfd]);
    const tree = rsfTree(bytes);
    expect(tree.format).toBe('refrain-sheet');
    expect(tree.version).toBe(RSF_FORMAT_VERSION);
    expect(tree.sheets[0].cells).toEqual([['v']]);
  });

  it('round-trips values, formulas, structure, and settings', () => {
    const original = rcsvFromCells(
      [
        [0, 0, 'v'],
        [1, 2, '=SUM(A1:A2)'],
        [3, 1, 'multi\nline'],
      ],
      5,
      4,
    );
    original.delimiter = ';';
    const bytes = original.toBytes();
    const reloaded = RsfDocument.fromBytes(bytes, 'again.rcsv');
    expect(reloaded.ok).toBe(true);
    if (!reloaded.ok) return;
    expect(reloaded.doc.rowCount).toBe(5);
    expect(reloaded.doc.columnCount).toBe(4);
    expect(reloaded.doc.getValue(0, 0)).toBe('v');
    expect(reloaded.doc.getValue(1, 2)).toBe('=SUM(A1:A2)');
    expect(reloaded.doc.getValue(3, 1)).toBe('multi\nline');
    expect(reloaded.doc.delimiter).toBe(';');
  });

  it('records the creating/updating application name and version in metadata', () => {
    const bytes = rcsvFromCells([[0, 0, 'v']]).toBytes();
    const decoded = decodeRsf(bytes);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.data.appName).toBe(APP_NAME);
    expect(decoded.data.appVersion).toBe(APP_VERSION);
  });

  it('rejects non-RSF bytes with bad magic', () => {
    for (const bytes of [new Uint8Array([1, 2, 3]), new Uint8Array(30)]) {
      const result = RsfDocument.fromBytes(bytes, 'bad.rcsv');
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toBe('bad-magic');
    }
  });

  it('rejects a document version this release does not know', () => {
    const tree = rsfTree(rcsvFromCells([[0, 0, 'v']]).toBytes());
    tree.version = 99;
    const bytes = rsfFromTree(tree);
    const result = RsfDocument.fromBytes(bytes, 'bad.rcsv');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toBe('bad-version');
  });

  it('detects corruption through the checksum', () => {
    const bytes = rcsvFromCells([[0, 0, 'value']]).toBytes();
    // Flip a byte inside the Zstandard frame (after the 20-byte header).
    bytes[bytes.length - 1] ^= 0xff;
    const result = RsfDocument.fromBytes(bytes, 'bad.rcsv');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(['checksum', 'bad-shape']).toContain(result.error);
  });

  it('stores only inert data (no code is ever executed by loading)', () => {
    // Hostile-looking strings stay plain strings.
    const sheet = rcsvFromCells([
      [0, 0, '<script>window.x=1</script>'],
      [0, 1, '=SUM(A1:A1)'],
    ]);
    expect(sheet.getDisplayValue(0, 0)).toBe('<script>window.x=1</script>');
    const reloaded = RsfDocument.fromBytes(sheet.toBytes(), 'again.rcsv');
    expect(reloaded.ok).toBe(true);
    if (!reloaded.ok) return;
    expect(reloaded.doc.getValue(0, 0)).toBe('<script>window.x=1</script>');
  });
});

describe('version history (snapshots)', () => {
  it('defaults to enabled with no snapshots for a new document', () => {
    const sheet = rcsvFromCells([[0, 0, 'v']]);
    expect(sheet.historyEnabled).toBe(true);
    expect(sheet.history).toEqual([]);
  });

  it('appends one snapshot per successful save while enabled', () => {
    const sheet = rcsvFromCells([[0, 0, 'v']]);
    sheet.toBytes();
    expect(sheet.history.length).toBe(1);
    sheet.setCell(0, 0, 'w');
    sheet.toBytes();
    expect(sheet.history.length).toBe(2);
  });

  it('adds no snapshot for a save that changed nothing, even after reopening', () => {
    const sheet = rcsvFromCells([[0, 0, 'v']]);
    sheet.toBytes();
    sheet.toBytes();
    expect(sheet.history.length).toBe(1);
    const reopened = RsfDocument.fromBytes(sheet.toBytes(), 'again.rsf');
    expect(reopened.ok).toBe(true);
    if (!reopened.ok) return;
    reopened.doc.toBytes();
    expect(reopened.doc.history.length).toBe(1);
    reopened.doc.setCell(0, 0, 'w');
    reopened.doc.toBytes();
    expect(reopened.doc.history.length).toBe(2);
  });

  it('counts a changed file setting as a change, but not the shown worksheet', () => {
    const sheet = rcsvFromCells([[0, 0, 'v']]);
    const first = sheet.activeSheetId;
    const other = sheet.createWorksheet('Other');
    sheet.toBytes();
    expect(sheet.history.length).toBe(1);
    sheet.setActiveSheetId(other.id);
    sheet.toBytes();
    expect(sheet.history.length).toBe(1);
    sheet.setActiveSheetId(first);
    sheet.fileZoom = 150;
    sheet.toBytes();
    expect(sheet.history.length).toBe(2);
    const reopened = RsfDocument.fromBytes(sheet.toBytes(), 'again.rsf');
    if (!reopened.ok) throw new Error('reopen failed');
    reopened.doc.toBytes();
    expect(reopened.doc.history.length).toBe(2);
    reopened.doc.fileZoom = undefined;
    reopened.doc.toBytes();
    expect(reopened.doc.history.length).toBe(3);
  });

  it('caps retained snapshots at the default limit, dropping the oldest first', () => {
    const sheet = rcsvFromCells([[0, 0, 'v']]);
    for (let i = 0; i < DEFAULT_HISTORY_SNAPSHOT_LIMIT + 3; i++) {
      sheet.setCell(0, 0, `v${i}`);
      sheet.toBytes();
    }
    expect(sheet.history.length).toBe(DEFAULT_HISTORY_SNAPSHOT_LIMIT);
  });

  it('stops recording new snapshots once disabled, but keeps the ones already recorded', () => {
    const sheet = rcsvFromCells([[0, 0, 'v']]);
    sheet.toBytes();
    expect(sheet.history.length).toBe(1);
    sheet.setHistoryEnabled(false);
    sheet.setCell(0, 0, 'w');
    sheet.toBytes();
    expect(sheet.history.length).toBe(1);
    expect(sheet.historyEnabled).toBe(false);
  });

  it('clearHistory discards every recorded snapshot without touching enabled state', () => {
    const sheet = rcsvFromCells([[0, 0, 'v']]);
    sheet.toBytes();
    sheet.setCell(0, 0, 'w');
    sheet.toBytes();
    expect(sheet.history.length).toBe(2);
    sheet.clearHistory();
    expect(sheet.history).toEqual([]);
    expect(sheet.historyEnabled).toBe(true);
  });

  it('setHistoryEnabled and clearHistory mark the document dirty without changing cell values', () => {
    const sheet = rcsvFromCells([[0, 0, 'v']]);
    sheet.toBytes();
    sheet.markSaved();
    expect(sheet.isDirty).toBe(false);

    sheet.setHistoryEnabled(false);
    expect(sheet.isDirty).toBe(true);
    expect(sheet.getValue(0, 0)).toBe('v');
    sheet.markSaved();

    sheet.clearHistory();
    expect(sheet.isDirty).toBe(true);
    expect(sheet.getValue(0, 0)).toBe('v');
  });

  it('a no-op enabled/disabled toggle does not mark the document dirty', () => {
    const sheet = rcsvFromCells([[0, 0, 'v']]);
    expect(sheet.isDirty).toBe(false);
    sheet.setHistoryEnabled(true); // already enabled
    expect(sheet.isDirty).toBe(false);
  });

  it('round-trips historyEnabled and recorded snapshots through save/load', () => {
    const sheet = rcsvFromCells([[0, 0, 'v']]);
    sheet.toBytes();
    sheet.setCell(0, 0, 'w');
    const bytes = sheet.toBytes();
    const reloaded = RsfDocument.fromBytes(bytes, 'again.rcsv');
    expect(reloaded.ok).toBe(true);
    if (!reloaded.ok) return;
    expect(reloaded.doc.historyEnabled).toBe(true);
    expect(reloaded.doc.history.length).toBe(2);
  });

  it('a snapshot never nests another snapshot list inside itself', () => {
    // Each snapshot is the content alone (see `rsfContent`), so repeated
    // saves grow the snapshot count linearly, not each snapshot's own size.
    const sheet = rcsvFromCells([[0, 0, 'v']]);
    sheet.toBytes();
    const sizeOf = (snapshot: (typeof sheet.history)[0]): number =>
      JSON.stringify(snapshot.workbook()).length;
    const firstSnapshotSize = sizeOf(sheet.history[0]);
    for (let i = 0; i < 5; i++) {
      sheet.setCell(0, 0, `v${i}`);
      sheet.toBytes();
    }
    for (const snapshot of sheet.history) {
      // A small, roughly constant size — not compounding with each save.
      expect(sizeOf(snapshot)).toBeLessThan(firstSnapshotSize * 4);
    }
  });

  it('defaults the retained-snapshot cap override to undefined (use the default)', () => {
    const sheet = rcsvFromCells([[0, 0, 'v']]);
    expect(sheet.historyMaxOverride).toBeUndefined();
    expect(sheet.effectiveHistoryMax).toBe(DEFAULT_HISTORY_SNAPSHOT_LIMIT);
  });

  it('setHistoryMaxOverride lowers the retained cap and clamps into range', () => {
    const sheet = rcsvFromCells([[0, 0, 'v']]);
    sheet.setHistoryMaxOverride(2);
    expect(sheet.effectiveHistoryMax).toBe(2);
    for (let i = 0; i < 5; i++) {
      sheet.setCell(0, 0, `v${i}`);
      sheet.toBytes();
    }
    expect(sheet.history.length).toBe(2);

    // Clamped into [1, MAX_RSF_HISTORY_SNAPSHOTS] rather than accepting an
    // out-of-range value verbatim.
    sheet.setHistoryMaxOverride(0);
    expect(sheet.effectiveHistoryMax).toBe(1);
    sheet.setHistoryMaxOverride(MAX_RSF_HISTORY_SNAPSHOTS + 100);
    expect(sheet.effectiveHistoryMax).toBe(MAX_RSF_HISTORY_SNAPSHOTS);
  });

  it('setHistoryMaxOverride(null) is unlimited, still bounded by the hard ceiling', () => {
    const sheet = rcsvFromCells([[0, 0, 'v']]);
    sheet.setHistoryMaxOverride(null);
    expect(sheet.effectiveHistoryMax).toBe(MAX_RSF_HISTORY_SNAPSHOTS);
    for (let i = 0; i < DEFAULT_HISTORY_SNAPSHOT_LIMIT + 3; i++) {
      sheet.setCell(0, 0, `v${i}`);
      sheet.toBytes();
    }
    // Past the default limit, since it is unlimited.
    expect(sheet.history.length).toBe(DEFAULT_HISTORY_SNAPSHOT_LIMIT + 3);
  });

  describe('the versions a save drops', () => {
    /** A sheet with a version of each of `values`, and what the newest version holds. */
    const withVersions = (...values: string[]): RsfDocument => {
      const sheet = rcsvFromCells([[0, 0, '']]);
      for (const value of values) {
        sheet.setCell(0, 0, value);
        sheet.toBytes();
      }
      return sheet;
    };
    const kept = (sheet: RsfDocument): string[] =>
      sheet.history.map((version) => {
        const decoded = decodeRsfHistorySnapshot(version);
        return decoded.ok ? decoded.data.sheets[0].cells[0][2] : 'damaged';
      });

    it('are none below the cap, and one at it', () => {
      const sheet = withVersions('a');
      sheet.setHistoryMaxOverride(2);
      sheet.setCell(0, 0, 'b');
      expect(sheet.prepareSave().droppedVersions).toBe(0);
      sheet.toBytes();
      sheet.setCell(0, 0, 'c');
      expect(sheet.prepareSave().droppedVersions).toBe(1);
    });

    it('are none when the save adds no version, or none is recorded', () => {
      const sheet = withVersions('a', 'b');
      sheet.setHistoryMaxOverride(2);
      expect(sheet.prepareSave().droppedVersions).toBe(0);
      sheet.setCell(0, 0, 'c');
      sheet.setHistoryEnabled(false);
      expect(sheet.prepareSave().droppedVersions).toBe(0);
    });

    it('are all that are over a lowered cap, and go only once the save is encoded', () => {
      const sheet = withVersions('a', 'b', 'c', 'd');
      sheet.setHistoryMaxOverride(2);
      sheet.setCell(0, 0, 'e');
      const { updatedAt } = sheet;
      const save = sheet.prepareSave();
      expect(save.droppedVersions).toBe(3);
      expect(kept(sheet)).toEqual(['a', 'b', 'c', 'd']);
      expect(sheet.updatedAt).toBe(updatedAt);
      const saved = RsfDocument.fromBytes(save.encode(), 'again.rsf');
      expect(kept(sheet)).toEqual(['d', 'e']);
      expect(saved.ok && kept(saved.doc)).toEqual(['d', 'e']);
    });

    it('are counted at the most a file can have too, where "unlimited" ends', () => {
      const full = Array.from({ length: MAX_RSF_HISTORY_SNAPSHOTS }, (_, i) => new RsfHistorySnapshot(i, {}));
      expect(new VersionHistory(true, full, null).droppedBy({ changed: true })).toBe(1);
      expect(new VersionHistory(true, full.slice(1), null).droppedBy({ changed: true })).toBe(0);
    });

    it('stay in the file after the history is cleared, until it is saved', () => {
      const sheet = withVersions('secret', 'b');
      const before = sheet.toBytes();
      sheet.clearHistory();
      expect(kept(sheet)).toEqual([]);
      const inFile = RsfDocument.fromBytes(before, 'again.rsf');
      expect(inFile.ok && kept(inFile.doc)).toEqual(['secret', 'b']);
      const saved = RsfDocument.fromBytes(sheet.toBytes(), 'again.rsf');
      expect(saved.ok && kept(saved.doc)).toEqual(['b']);
    });
  });

  it('round-trips a numeric and an unlimited retained-snapshot cap override', () => {
    const sheet = rcsvFromCells([[0, 0, 'v']]);
    sheet.setHistoryMaxOverride(5);
    const bytes = sheet.toBytes();
    const reloaded = RsfDocument.fromBytes(bytes, 'again.rcsv');
    expect(reloaded.ok).toBe(true);
    if (reloaded.ok) expect(reloaded.doc.historyMaxOverride).toBe(5);

    const unlimited = rcsvFromCells([[0, 0, 'v']]);
    unlimited.setHistoryMaxOverride(null);
    const unlimitedBytes = unlimited.toBytes();
    const reloadedUnlimited = RsfDocument.fromBytes(unlimitedBytes, 'again.rcsv');
    expect(reloadedUnlimited.ok).toBe(true);
    if (reloadedUnlimited.ok) expect(reloadedUnlimited.doc.historyMaxOverride).toBeNull();
  });

  it('a file saved without an override reads back as undefined (the default)', () => {
    const sheet = rcsvFromCells([[0, 0, 'v']]);
    sheet.toBytes();
    const reloaded = RsfDocument.fromBytes(sheet.toBytes(), 'again.rcsv');
    expect(reloaded.ok).toBe(true);
    if (reloaded.ok) expect(reloaded.doc.historyMaxOverride).toBeUndefined();
  });

  it('autoFormatSource defaults to false', () => {
    const sheet = rcsvFromCells([[0, 0, 'v']]);
    expect(sheet.autoFormatSource).toBe(false);
  });

  it('setAutoFormatSource marks the document dirty without changing cell values', () => {
    const sheet = rcsvFromCells([[0, 0, 'v']]);
    sheet.toBytes();
    sheet.markSaved();
    expect(sheet.isDirty).toBe(false);
    sheet.setAutoFormatSource(true);
    expect(sheet.isDirty).toBe(true);
    expect(sheet.getValue(0, 0)).toBe('v');
  });

  it('a no-op autoFormatSource toggle does not mark the document dirty', () => {
    const sheet = rcsvFromCells([[0, 0, 'v']]);
    expect(sheet.isDirty).toBe(false);
    sheet.setAutoFormatSource(false); // already the default
    expect(sheet.isDirty).toBe(false);
  });

  it('round-trips autoFormatSource through save/load', () => {
    const sheet = rcsvFromCells([[0, 0, 'v']]);
    sheet.setAutoFormatSource(true);
    const bytes = sheet.toBytes();
    const reloaded = RsfDocument.fromBytes(bytes, 'again.rcsv');
    expect(reloaded.ok).toBe(true);
    if (reloaded.ok) expect(reloaded.doc.autoFormatSource).toBe(true);

    const off = rcsvFromCells([[0, 0, 'v']]);
    const offBytes = off.toBytes();
    const reloadedOff = RsfDocument.fromBytes(offBytes, 'again.rcsv');
    expect(reloadedOff.ok).toBe(true);
    if (reloadedOff.ok) expect(reloadedOff.doc.autoFormatSource).toBe(false);
  });

  it('restoreFromSnapshot replaces content with a past snapshot and is not itself dirty-tracked as an undo entry', () => {
    const sheet = rcsvFromCells([[0, 0, 'v1']]);
    sheet.toBytes(); // snapshot 0: v1
    sheet.setCell(0, 0, 'v2');
    sheet.toBytes(); // snapshot 1: v2
    sheet.setCell(0, 0, 'v3');
    expect(sheet.getValue(0, 0)).toBe('v3');

    const restored = sheet.restoreFromSnapshot(sheet.history[0]);
    expect(restored).toBe(true);
    expect(sheet.getValue(0, 0)).toBe('v1');
    expect(sheet.isDirty).toBe(true);
    // Restoring is a content replacement, not a history-list mutation: the
    // snapshots recorded so far are untouched.
    expect(sheet.history.length).toBe(2);
  });

  it('restoreFromSnapshot returns false for a version that cannot be read, without changing anything', () => {
    const sheet = rcsvFromCells([[0, 0, 'v1']]);
    expect(sheet.restoreFromSnapshot(new RsfHistorySnapshot(0, { sheets: 'damaged' }))).toBe(false);
    expect(sheet.getValue(0, 0)).toBe('v1');
    expect(sheet.isDirty).toBe(false);
  });

  it("restoreFromSnapshot keeps this file's own settings — history retention, cap override, and auto-format — as they are now", () => {
    const sheet = rcsvFromCells([[0, 0, 'v1']]);
    sheet.toBytes(); // snapshot 0, taken before any of these settings are changed
    sheet.setHistoryMaxOverride(5);
    sheet.setAutoFormatSource(true);
    sheet.setCell(0, 0, 'v2');

    sheet.restoreFromSnapshot(sheet.history[0]);
    expect(sheet.getValue(0, 0)).toBe('v1');
    expect(sheet.historyMaxOverride).toBe(5);
    expect(sheet.autoFormatSource).toBe(true);
  });
});

describe('dirty state', () => {
  it('tracks mutations against the saved revision', () => {
    const sheet = rcsvFromCells([[0, 0, 'a']]);
    expect(sheet.isDirty).toBe(false);
    sheet.setCell(0, 0, 'b');
    expect(sheet.isDirty).toBe(true);
    sheet.markSaved();
    expect(sheet.isDirty).toBe(false);
    sheet.insertRows(0, [[]]);
    expect(sheet.isDirty).toBe(true);
  });

  it('ignores no-op cell writes', () => {
    const sheet = rcsvFromCells([[0, 0, 'a']]);
    sheet.setCell(0, 0, 'a');
    expect(sheet.isDirty).toBe(false);
  });
});

describe('blank documents (File > New)', () => {
  it('creates a usable grid at the documented default size, marked unsaved', () => {
    const sheet = RsfDocument.blank('untitled.rcsv');
    expect(sheet.rowCount).toBe(NEW_DOC_ROWS);
    expect(sheet.columnCount).toBe(NEW_DOC_COLS);
    expect(sheet.getValue(0, 0)).toBe('');
    // A never-saved document is dirty so closing prompts to save.
    expect(sheet.isDirty).toBe(true);
    sheet.markSaved();
    expect(sheet.isDirty).toBe(false);
  });
});

describe('CSV export (calculated values)', () => {
  it('exports formulas as their calculated values with minimal quoting', () => {
    const sheet = rcsvFromCells(
      [
        [0, 0, '1'],
        [0, 1, '2'],
        [1, 0, '=A1+B1'],
        [1, 1, 'has,comma'],
        [2, 0, 'quote"inside'],
        [2, 1, 'multi\nline'],
      ],
      3,
      2,
    );
    const csv = sheet.exportCsv();
    expect(csv).toBe('1,2\n3,"has,comma"\n"quote""inside","multi\nline"\n');
  });

  it('honours the delimiter setting', () => {
    const sheet = rcsvFromCells(
      [
        [0, 0, 'a;x'],
        [0, 1, 'b'],
      ],
      1,
      2,
    );
    expect(sheet.exportCsv(';')).toBe('"a;x";b\n');
  });
});

describe('structural mutators', () => {
  it('splices rows and columns and can grow for pastes', () => {
    const sheet = rcsvFromCells(
      [
        [0, 0, 'a'],
        [1, 0, 'b'],
      ],
      2,
      2,
    );
    sheet.insertRows(1, [['mid', 'x']]);
    expect(sheet.rowCount).toBe(3);
    expect(sheet.getValue(1, 0)).toBe('mid');
    const removed = sheet.deleteRows(1, 1);
    expect(removed).toEqual([['mid', 'x']]);
    expect(sheet.rowCount).toBe(2);

    sheet.insertCols(1, [['c1', 'c2']]);
    expect(sheet.columnCount).toBe(3);
    expect(sheet.getValue(0, 1)).toBe('c1');
    const removedCols = sheet.deleteCols(1, 1);
    expect(removedCols).toEqual([['c1', 'c2']]);
    expect(sheet.columnCount).toBe(2);

    sheet.ensureSize(5, 4);
    expect(sheet.rowCount).toBe(5);
    expect(sheet.columnCount).toBe(4);
    expect(sheet.getValue(4, 3)).toBe('');
  });
});
