// SPDX-License-Identifier: MIT
/**
 * Check Import's Fix Cells: before anything changes, the Clean Up Values
 * tools it runs on the cells that fail one rule, shown as steps, how many
 * of those cells they fix, and the first fixes as examples. The command
 * layer plans and applies the fix (`src/app/commands/import-fix.ts`).
 * Values are user data, shown as text, never as HTML.
 */
import { Undo2 } from 'lucide';
import { t } from '../../app/i18n';
import type { ImportFixDialogInput } from '../../app/ports/ui-port';
import { callout } from '../callout';
import { el } from '../dom';
import { tFormatted } from '../formatted-text';
import { sampleTable } from './clean-up';
import { stepList } from './csv/steps';
import { dialogButton, helpDetails, openDialog } from './shared';

const number = (n: number): string => n.toLocaleString('en-US');

/** Resolves true to fix the cells, false when cancelled. */
export function confirmImportFix(input: ImportFixDialogInput): Promise<boolean> {
  return openDialog<boolean>(
    t('fixCells.title'),
    false,
    (body, buttons, close) => {
      body.append(
        el('p', { text: t('fixCells.intro', { rule: input.rule }) }),
        stepList(input.steps, t('fixCells.tools')),
        el('p', {
          text: t('fixCells.summary', { n: number(input.fixed), total: number(input.failing) }),
        }),
      );
      if (input.failing > input.fixed) {
        body.append(
          el('p', {
            className: 'dialog-note',
            text: t('fixCells.rest', { n: number(input.failing - input.fixed) }),
          }),
        );
      }
      body.append(
        ...sampleTable(input.sample, input.fixed),
        callout('tip', tFormatted('cleanUp.undoNote'), Undo2),
        helpDetails(tFormatted('fixCells.help')),
      );
      buttons.append(
        dialogButton(t('fixCells.cancel'), false, false, () => close(false)),
        dialogButton(t('fixCells.apply', { n: number(input.fixed) }), true, true, () => close(true)),
      );
    },
    'md',
  );
}
