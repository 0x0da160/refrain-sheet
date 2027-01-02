// SPDX-License-Identifier: MIT
/** Sheet > Convert (`convert.*`): the sheet in front as another format, in a new tab (`../convert.ts`). */
import { t } from '../../i18n';
import { convertActive, convertBlocked, holdsTable, type ConvertTarget } from '../convert';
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
  // On the toolbar of JSON and YAML, whose text may hold a table: as what to open it is asked for.
  'convert.table': {
    ...oncePerPress(
      takingTyping(
        withTab(
          async ({ parts, ui, commands }, tab) => {
            const target = await ui.chooseTableFormat(commands.isEnabled('source.editAsTable'));
            if (target === 'here') {
              await commands.run('source.editAsTable');
            } else if (target) {
              await convertActive(parts.fileIo, tab, target);
            }
          },
          (_, tab) => holdsTable(tab) === true,
        ),
      ),
    ),
    disabledReason: ({ tab }) =>
      t(tab && holdsTable(tab) === false ? 'convert.notTable' : 'convert.onlyData'),
  },
  'convert.toSheet': into('sheet'),
  'convert.toCsv': into('csv'),
  'convert.toTsv': into('tsv'),
  'convert.toJson': into('json'),
  'convert.toJsonl': into('jsonl'),
  'convert.toYaml': into('yaml'),
  'convert.toMarkdown': into('markdown'),
} satisfies Record<string, CommandSpec>;
