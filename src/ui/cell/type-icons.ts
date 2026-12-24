// SPDX-License-Identifier: MIT
/**
 * The icon and the name of each type a cell can have, the same in the cells,
 * in the key above the sheet and at the end of the formula bar.
 */
import { Calendar, CircleSlash, Clock, Hash, type IconNode, ToggleLeft, Type } from 'lucide';
import { t } from '../../app/i18n';
import type { CellType } from '../../core/workbook/cell/types';

export const CELL_TYPE_ICONS: Record<CellType, IconNode> = {
  number: Hash,
  date: Calendar,
  time: Clock,
  text: Type,
  boolean: ToggleLeft,
  error: CircleSlash,
};

export const cellTypeName = (type: CellType): string => t(`cellType.${type}`);

/** The type for a sentence: its name, and the word for it inside an English one. */
export function cellTypeWords(type: CellType): { type: string; word: string } {
  const name = cellTypeName(type);
  return { type: name, word: name.toLowerCase() };
}
