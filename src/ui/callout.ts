// SPDX-License-Identifier: MIT
/**
 * A callout (design system D-61): a short statement set apart from the
 * running text by a tinted box, a stripe at its start and an icon, so the
 * kind of statement is seen before it is read. The words still carry the
 * meaning on their own (the icon is `aria-hidden`; colour is never the only
 * cue), so a callout says the same thing to a screen reader as a paragraph.
 *
 * - `impact`: what an action does to the file, said before it is done —
 *   "the original CSV is not changed", "unsaved edits are discarded".
 * - `warning`: something that cannot be undone or may lose data.
 * - `info`: background worth seeing at once (not folded behind "More details").
 * - `tip`: a way to undo or a shortcut that helps next.
 */
import { FileCheck, Info, Lightbulb, TriangleAlert, type IconNode } from 'lucide';
import { el } from './dom';
import { createIcon } from './icon';
import { formattedText } from './formatted-text';

export type CalloutKind = 'impact' | 'warning' | 'info' | 'tip';

const CALLOUT_ICONS: Record<CalloutKind, IconNode> = {
  impact: FileCheck,
  warning: TriangleAlert,
  info: Info,
  tip: Lightbulb,
};

/**
 * A callout of `kind` holding `content`: text (its key combinations and menu
 * locations drawn as such, see `formattedText`) or nodes already built (`tFormatted`).
 */
export function callout(kind: CalloutKind, content: string | Node, icon?: IconNode): HTMLDivElement {
  const body = el('p', { className: 'callout-body' });
  body.append(typeof content === 'string' ? formattedText(content) : content);
  return el('div', { className: `callout callout-${kind}` }, [
    createIcon(icon ?? CALLOUT_ICONS[kind], 'callout-icon', 16),
    body,
  ]);
}
