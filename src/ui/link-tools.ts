// SPDX-License-Identifier: MIT
/**
 * A link of a cell or an object in the small bar beside it: where it leads,
 * which a press follows, and buttons to change it and to take it off. The
 * address is shown as the file has it, so a person sees where a press goes
 * before it does; one that is not followed (`openableAddress`) is text to
 * read only.
 */
import { Pencil, Unlink } from 'lucide';
import type { CommandId } from '../app/commands';
import { t } from '../app/i18n';
import { linkPlace, openableAddress, shownTarget } from '../core/link-target';
import type { LinkGoal } from '../core/workbook/sheet/links';
import { noteInvoker } from './anchored-popover';
import { iconButton, linkButton } from './components/button';
import { el } from './dom';

type Run = (command: CommandId) => void;

/** The parts of the bar for `link`, with the buttons when it is `editable`. */
export function linkTools(link: LinkGoal, editable: boolean, run: Run): HTMLElement[] {
  /** Edit the link in a popover under the button, where the bar and what has the link stay in sight. */
  const edit = (event: MouseEvent): void => {
    const anchor = event.currentTarget as HTMLElement;
    noteInvoker({ kind: 'below', rect: anchor.getBoundingClientRect(), anchor });
    run('insert.link');
  };
  const buttons = [
    iconButton({ label: t('linkBar.edit'), icon: Pencil, onClick: edit }),
    iconButton({ label: t('linkBar.remove'), icon: Unlink, onClick: () => run('insert.removeLink') }),
  ];
  return [goalOf(link, run), ...(editable ? buttons : [])];
}

/** Where the link leads: an address or a place to press, or text when it is not followed. */
function goalOf({ target }: LinkGoal, run: Run): HTMLElement {
  const text = shownTarget(target);
  const attrs = { 'data-tooltip': text };
  if (linkPlace(target)) {
    const className = 'cell-link-goal';
    return linkButton({ label: text, className, attrs, onClick: () => run('insert.openLink') });
  }
  const href = openableAddress(target);
  if (href === null) {
    return el('span', { className: 'cell-link-goal dialog-note', text, attrs });
  }
  return el('a', {
    className: 'cell-link-goal dialog-link',
    text,
    attrs: { ...attrs, href, target: '_blank', rel: 'noopener noreferrer' },
  });
}
