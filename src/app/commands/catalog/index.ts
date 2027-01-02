// SPDX-License-Identifier: MIT
/**
 * The command catalog: every command id the application knows, grouped by
 * menu family. `CommandId` is derived from it, so a command cannot exist
 * without a definition. See `./types.ts` for what an entry holds.
 */
import { APP_COMMANDS } from './app';
import { CONVERT_COMMANDS } from './convert';
import { CURSOR_COMMANDS } from './cursors';
import { DATA_COMMANDS } from './data';
import { EDIT_COMMANDS } from './edit';
import { FILE_COMMANDS } from './file';
import { FORMAT_COMMANDS } from './format';
import { INSERT_COMMANDS } from './insert';
import { LINE_COMMANDS } from './lines';
import { MARKDOWN_COMMANDS } from './markdown';
import { PREVIEW_COMMANDS } from './preview';
import { SEARCH_COMMANDS } from './search';
import { SHEET_COMMANDS } from './sheet';
import { SOURCE_COMMANDS } from './source';
import type { CommandSpec } from './types';
import { VIEW_COMMANDS } from './view';
import { WORKSHEET_COMMANDS } from './worksheet';

const CATALOG = {
  ...FILE_COMMANDS,
  ...CONVERT_COMMANDS,
  ...EDIT_COMMANDS,
  ...CURSOR_COMMANDS,
  ...LINE_COMMANDS,
  ...SEARCH_COMMANDS,
  ...SHEET_COMMANDS,
  ...INSERT_COMMANDS,
  ...FORMAT_COMMANDS,
  ...MARKDOWN_COMMANDS,
  ...SOURCE_COMMANDS,
  ...PREVIEW_COMMANDS,
  ...DATA_COMMANDS,
  ...WORKSHEET_COMMANDS,
  ...VIEW_COMMANDS,
  ...APP_COMMANDS,
};

export type CommandId = keyof typeof CATALOG;

/** Every command id, in catalog order. */
export const COMMAND_IDS = Object.keys(CATALOG) as CommandId[];

export function commandSpec(id: CommandId): CommandSpec {
  return CATALOG[id];
}
