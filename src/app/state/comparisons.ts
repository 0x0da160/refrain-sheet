// SPDX-License-Identifier: MIT
import type { OrderReason } from '../../core/compare/file-order';
import type { EditorDocument } from '../../core/editor-document';
import type { TextFileFormat } from '../../core/interchange/text-file';
import type { OpenedFile } from '../file-access';
import type { AppState } from './index';
import type { Tab } from './types';

/** Which file of a comparison: the earlier one on the left, or the later one on the right. */
export type CompareSide = 'left' | 'right';

/** A file read only to be compared. */
export interface LoadedFile {
  doc: EditorDocument;
  file: OpenedFile;
  /** For a plain-text file, how its bytes are laid out; null otherwise. */
  textFile: TextFileFormat | null;
}

/** One of the two files of a comparison. */
export interface ComparedFile {
  /**
   * The open file it is read from. Kept when that tab is closed, so the
   * comparison still shows what it held and can open it again.
   */
  tab: Tab | null;
  /** The file while no tab holds it; null once it is opened in one. */
  loaded: LoadedFile | null;
  /** The worksheet that is compared, in a workbook. */
  sheetId: string | null;
  /** What was read last: another document or revision means that the file has changed since. */
  read: { doc: EditorDocument; revision: number } | null;
}

/** Two files side by side, in a tab of its own. It holds no document: nothing in it is edited or saved. */
export interface Comparison {
  readonly id: string;
  left: ComparedFile;
  right: ComparedFile;
  /** What told which file is the earlier one, where the app decided that; else null. */
  orderedBy: OrderReason | null;
}

export function comparedDocument(file: ComparedFile): EditorDocument {
  return file.tab ? file.tab.doc : file.loaded!.doc;
}

export function comparedName(file: ComparedFile): string {
  return file.tab ? file.tab.name : file.loaded!.file.name;
}

/** Whether `file` was edited, saved over or reopened since it was compared. */
export function changedSinceRead(file: ComparedFile): boolean {
  const doc = comparedDocument(file);
  return file.read !== null && (file.read.doc !== doc || file.read.revision !== doc.revisionCounter);
}

let nextComparisonId = 1;

/**
 * The open comparisons. One is in front exactly while no file is
 * (`AppState.activeTabId` is null), so a command that acts on the file in
 * front has none to act on.
 */
export class ComparisonsState {
  list: Comparison[] = [];
  private frontId: string | null = null;

  constructor(private readonly state: AppState) {}

  /** The comparison in front, or null while a file or the home screen is. */
  get active(): Comparison | null {
    return this.state.activeTabId === null
      ? (this.list.find((comparison) => comparison.id === this.frontId) ?? null)
      : null;
  }

  open(left: ComparedFile, right: ComparedFile, orderedBy: OrderReason | null = null): Comparison {
    const comparison: Comparison = { id: `compare-${nextComparisonId++}`, left, right, orderedBy };
    this.list.push(comparison);
    this.frontId = comparison.id;
    this.state.activeTabId = null;
    this.state.emit('tabs');
    return comparison;
  }

  activate(id: string): void {
    if (this.active?.id === id || !this.list.some((comparison) => comparison.id === id)) {
      return;
    }
    this.frontId = id;
    this.state.activeTabId = null;
    this.state.emit('active');
  }

  /** Close a comparison. Another comparison comes to the front, else the last file. */
  close(id: string): void {
    const index = this.list.findIndex((comparison) => comparison.id === id);
    if (index < 0) {
      return;
    }
    const wasActive = this.active?.id === id;
    this.list.splice(index, 1);
    if (wasActive) {
      const next = this.list[Math.min(index, this.list.length - 1)];
      this.frontId = next?.id ?? null;
      this.state.activeTabId = next ? null : (this.state.tabs[this.state.tabs.length - 1]?.id ?? null);
    }
    this.state.emit('tabs');
  }

  /** Put the right file on the left. */
  swap(comparison: Comparison): void {
    [comparison.left, comparison.right] = [comparison.right, comparison.left];
    comparison.orderedBy = null;
    this.state.emit('tabs');
  }
}
