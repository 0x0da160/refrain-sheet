// SPDX-License-Identifier: MIT
/**
 * Where the caret is in a JSON or YAML text's structure, shown at the start
 * of the line under the editor: the keys from the top down to the caret's
 * (`owners › 0 › name`), and a button that copies that path as most tools
 * write it (`owners[0].name`, see `formatDataPath`). Keys are set as text.
 */
import { Copy } from 'lucide';
import { t } from '../app/i18n';
import { formatDataPath, type DataPathStep } from '../core/data-tree';
import { el } from './dom';
import { createIcon } from './icon';

export class DataPathBar {
  readonly element: HTMLElement;
  private readonly crumbs: HTMLElement;
  private readonly copy: HTMLButtonElement;
  private path: readonly DataPathStep[] = [];
  /** Told after a copy, with the text copied (or null when the copy failed). */
  onCopied: ((text: string | null) => void) | null = null;

  constructor() {
    this.crumbs = el('span', { className: 'data-path-crumbs' });
    this.copy = el('button', {
      className: 'data-path-copy',
      attrs: { type: 'button', 'aria-label': t('dataPath.copy'), title: t('dataPath.copy') },
    }) as HTMLButtonElement;
    this.copy.append(createIcon(Copy, 'data-path-copy-icon', 14));
    this.copy.addEventListener('click', () => void this.copyPath());
    this.element = el(
      'div',
      { className: 'data-path', attrs: { role: 'group', 'aria-label': t('dataPath.label') } },
      [this.crumbs, this.copy],
    );
    this.element.hidden = true;
  }

  /** Show `path` under `label` (a YAML document's name when the text has several); null hides the bar. */
  show(path: readonly DataPathStep[] | null, label: string | null = null): void {
    if (path === null || (path.length === 0 && label === null)) {
      this.path = [];
      this.element.hidden = true;
      this.crumbs.replaceChildren();
      return;
    }
    this.path = path;
    this.element.hidden = false;
    const parts = [...(label === null ? [] : [{ text: label, index: false, doc: true }])].concat(
      path.map((step) => ({ text: step.key, index: step.index, doc: false })),
    );
    const children: Node[] = [];
    parts.forEach((part, i) => {
      if (i > 0) {
        children.push(
          el('span', { className: 'data-path-sep', text: '›', attrs: { 'aria-hidden': 'true' } }),
        );
      }
      const classes = ['data-path-step'];
      if (part.index) classes.push('is-index');
      if (part.doc) classes.push('is-doc');
      if (i === parts.length - 1) classes.push('is-last');
      children.push(el('span', { className: classes.join(' '), text: part.text }));
    });
    this.crumbs.replaceChildren(...children);
    const written = formatDataPath(path);
    this.copy.hidden = written === '';
    this.crumbs.title = written;
  }

  private async copyPath(): Promise<void> {
    const text = formatDataPath(this.path);
    if (text === '') {
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      this.onCopied?.(text);
    } catch {
      this.onCopied?.(null);
    }
  }
}
