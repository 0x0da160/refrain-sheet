// SPDX-License-Identifier: MIT
/** Sheet > Convert (`convert.*`): the sheet in front as another format, in a new tab (`../convert.ts`). */
import { t } from '../../i18n';
import { convertActive, convertBlocked, type ConvertTarget } from '../convert';
import { oncePerPress, takingTyping, withTab, type CommandSpec } from './types';

const into = (target: ConvertTarget): CommandSpec => ({
  ...oncePerPress(
    takingTyping(
      withTab(
        ({ parts }, tab) => convertActive(parts.fileIo, tab, target),
        (_, tab) => convertBlocked(tab, target) === null,
      ),
    ),
  ),
  disabledReason: ({ tab }) => (tab ? convertBlocked(tab, target) : t('convert.noTable')),
});

export const CONVERT_COMMANDS = {
  'convert.toSheet': into('sheet'),
  'convert.toCsv': into('csv'),
  'convert.toTsv': into('tsv'),
  'convert.toJson': into('json'),
  'convert.toJsonl': into('jsonl'),
  'convert.toYaml': into('yaml'),
  'convert.toMarkdown': into('markdown'),
} satisfies Record<string, CommandSpec>;
