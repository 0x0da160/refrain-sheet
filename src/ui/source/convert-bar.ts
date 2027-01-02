// SPDX-License-Identifier: MIT
import type { CommandId } from '../../app/commands';
import { t } from '../../app/i18n';
import { looksTabular, yamlToJson } from '../../core/interchange/convert';
import { el } from '../dom';
import { textButton } from '../components/button';

/** How long after the last keystroke the text is looked at again. */
const CHECK_DEBOUNCE_MS = 400;
/** A YAML text longer than this is not read a second time only to offer the buttons. */
const LONG_YAML = 200_000;

const CHOICES: ReadonlyArray<{ command: CommandId; labelKey: string }> = [
  { command: 'convert.toSheet', labelKey: 'convert.bar.toSheet' },
  { command: 'convert.toCsv', labelKey: 'menu.convert.toCsv' },
  { command: 'convert.toJsonl', labelKey: 'menu.convert.toJsonl' },
];

/** Whether the JSON or YAML `text` is an array of objects, which a table can show. */
function isTable(text: string, kind: 'json' | 'yaml'): boolean {
  if (kind === 'json') {
    return looksTabular(text);
  }
  if (!/^\s*(?:-\s|\[)/m.test(text.slice(0, 2000)) || text.length > LONG_YAML) {
    return false;
  }
  const json = yamlToJson(text);
  return json !== null && looksTabular(json);
}

/**
 * The line over a JSON or YAML text that holds a table: buttons that open it
 * as one in a new tab (Sheet > Convert has the rest). Not there for any other
 * text.
 */
export class ConvertBar {
  readonly element: HTMLElement;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly kind: 'json' | 'yaml',
    run: (command: CommandId) => void,
  ) {
    const buttons = CHOICES.map(({ command, labelKey }) => {
      const button = textButton({ label: t(labelKey), small: true });
      button.addEventListener('click', () => run(command));
      return button;
    });
    this.element = el('div', { className: 'source-convert-bar' }, [
      el('span', { text: t('convert.bar') }),
      ...buttons,
    ]);
    this.element.hidden = true;
  }

  /** Look at `text` now. */
  check(text: string): void {
    this.cancel();
    this.element.hidden = !isTable(text, this.kind);
  }

  /** Look at the text once typing has paused. */
  schedule(text: () => string): void {
    this.cancel();
    this.timer = setTimeout(() => this.check(text()), CHECK_DEBOUNCE_MS);
  }

  private cancel(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
