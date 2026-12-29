// SPDX-License-Identifier: MIT
/**
 * One icon for each kind of file and worksheet, wherever it is named: the
 * New menus and the home screen, the worksheet tabs, Add Sheet, Open As and
 * the lists of recent files (design system D-83).
 */
import {
  FileBraces,
  FileCode,
  FileJson,
  FileSpreadsheet,
  FileText,
  FileType,
  Grid3x3,
  Table,
  type IconNode,
} from 'lucide';

export const KIND_ICONS = {
  grid: Table,
  rsf: Table,
  csv: FileSpreadsheet,
  tsv: FileSpreadsheet,
  jsonl: FileBraces,
  jsonTable: FileJson,
  paper: Grid3x3,
  markdown: FileText,
  json: FileJson,
  yaml: FileCode,
  text: FileType,
} as const satisfies Record<string, IconNode>;

const KIND_BY_ENDING: ReadonlyArray<readonly [RegExp, keyof typeof KIND_ICONS]> = [
  [/\.(rsf|rcsv|xlsx)$/i, 'rsf'],
  [/\.(csv|tsv)$/i, 'csv'],
  [/\.(jsonl|ndjson)$/i, 'jsonl'],
  [/\.(md|markdown)$/i, 'markdown'],
  [/\.json$/i, 'json'],
  [/\.ya?ml$/i, 'yaml'],
];

/** A file's icon from the ending of its name; a text file's when that says nothing. */
export function fileIcon(name: string): IconNode {
  return KIND_ICONS[KIND_BY_ENDING.find(([ending]) => ending.test(name))?.[1] ?? 'text'];
}
