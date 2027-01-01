// SPDX-License-Identifier: MIT
/**
 * What the window shows while files are dragged over it: where to drop them to
 * open them, to check one before sending it, and to compare two. The overlay
 * lets the pointer through, so the place under it is worked out from its position.
 */
import { Files, FolderOpen, GitCompare, ShieldCheck, type IconNode } from 'lucide';
import { isCommandAvailable } from '../../app/edition';
import { t } from '../../app/i18n';
import { clearChildren, el } from '../dom';
import { createIcon } from '../icon';

/** `check`: open it, then list what is worth a look in it. `compareWith`: with the file in front. */
export type DropChoice = 'open' | 'check' | 'compare' | 'compareWith';

interface Zone {
  choice: DropChoice;
  icon: IconNode;
  title: string;
  note: string;
}

/**
 * The places to drop `count` files on, the likely one first. `count` is null
 * when the browser does not tell it before the drop.
 */
function zonesFor(count: number | null, openFile: string | null): Zone[] {
  const open = (titleKey: string): Zone => ({
    choice: 'open',
    icon: count === 1 ? FolderOpen : Files,
    title: t(titleKey),
    note: t('drop.open.note'),
  });
  if (!isCommandAvailable('data.compareDiff') || (count !== null && count > 2)) {
    return [open('drop.open')];
  }
  if (count === 1) {
    if (openFile === null) {
      return [
        open('drop.open'),
        { choice: 'check', icon: ShieldCheck, title: t('drop.check'), note: t('drop.check.note') },
      ];
    }
    const note = t('drop.compareWith.note', { name: openFile });
    return [
      open('drop.open'),
      { choice: 'compareWith', icon: GitCompare, title: t('drop.compareWith'), note },
    ];
  }
  const note = t(count === null ? 'drop.compare.unknownNote' : 'drop.compare.note');
  return [{ choice: 'compare', icon: GitCompare, title: t('drop.compare'), note }, open('drop.openEach')];
}

export class DropOverlay {
  readonly element = el('div', { className: 'drop-overlay', attrs: { 'aria-hidden': 'true' } });
  private zones: Array<{ choice: DropChoice; element: HTMLElement }> = [];
  private shown = '';

  /** Show the places for `count` files, `openFile` being the name of the file in front. */
  show(count: number | null, openFile: string | null): void {
    const zones = zonesFor(count, openFile);
    const key = JSON.stringify(zones.map(({ title, note }) => [title, note]));
    if (this.shown === key) return;
    this.shown = key;
    clearChildren(this.element);
    this.zones = zones.map(({ choice, icon, title, note }) => ({
      choice,
      element: el('div', { className: 'drop-zone' }, [
        createIcon(icon, 'drop-zone-icon', 40),
        el('div', { className: 'drop-zone-title', text: title }),
        el('div', { className: 'drop-zone-note', text: note }),
      ]),
    }));
    this.element.append(...this.zones.map(({ element }) => element));
    this.element.classList.add('active');
  }

  hide(): void {
    this.shown = '';
    this.element.classList.remove('active');
  }

  /** The place under the pointer, or the nearest one, which is marked. */
  at(x: number, y: number): DropChoice {
    let nearest = this.zones[0];
    let away = Infinity;
    for (const zone of this.zones) {
      const box = zone.element.getBoundingClientRect();
      const distance = Math.max(box.left - x, 0, x - box.right) + Math.max(box.top - y, 0, y - box.bottom);
      if (distance < away) {
        away = distance;
        nearest = zone;
      }
    }
    for (const zone of this.zones) zone.element.classList.toggle('current', zone === nearest);
    return nearest?.choice ?? 'open';
  }
}
