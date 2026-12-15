// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Explanatory text drawn so it can be scanned (design system D-61): the
 * `**…**` and `` `…` `` marks of a catalog value, key combinations and menu
 * locations. What is read must stay exactly what `t()` returns, and a
 * parameter's value — a file name — is never read as a mark.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CATALOGS, getLocale, LOCALES, setLocale, t } from '../../src/app/i18n';
import { callout } from '../../src/ui/callout';
import { keyCaps, formattedText, tFormatted, tFormattedParagraphs } from '../../src/ui/formatted-text';

const host = (...nodes: Node[]): HTMLElement => {
  const div = document.createElement('div');
  div.append(...nodes);
  return div;
};

const texts = (root: ParentNode, selector: string): string[] =>
  Array.from(root.querySelectorAll(selector), (node) => node.textContent ?? '');

describe('rich text', () => {
  const locale = getLocale();

  beforeEach(() => setLocale('en'));
  afterEach(() => setLocale(locale));

  it('draws **…** as strong and `…` as code, and t() drops the marks', () => {
    setLocale('ja');
    const p = host(tFormatted('dialog.convert.commandNote'));
    expect(texts(p, 'strong.fmt-strong')).toEqual(['元のCSVのタブとファイルは変更しません']);
    expect(texts(p, 'code.fmt-code')).toEqual(['.rsf']);
    expect(p.textContent).toBe(t('dialog.convert.commandNote'));
    expect(t('dialog.convert.commandNote')).not.toMatch(/\*\*|`/);
  });

  it('draws a `…` that names a key as a key cap, not as code', () => {
    const p = host(tFormatted('dialog.formulaHelp.autocompleteBody'));
    expect(texts(p, 'kbd.fmt-key')).toEqual(['Tab', 'Enter', 'Esc']);
    expect(p.querySelector('code')).toBeNull();
  });

  it('draws a key combination as one <kbd> of caps joined by "+"', () => {
    const caps = keyCaps('Ctrl+Shift+V');
    expect(caps.tagName).toBe('KBD');
    expect(caps.textContent).toBe('Ctrl+Shift+V');
    expect(texts(caps, 'kbd.fmt-key')).toEqual(['Ctrl', 'Shift', 'V']);
    expect(keyCaps('Esc').className).toBe('fmt-key');
  });

  it('finds key combinations written out in running text, alternatives included', () => {
    const p = host(formattedText('Use Ctrl+C / Cmd+Shift+Z, Alt+/ and Ctrl+N/T/W. Ctrl+Z.'));
    expect(texts(p, '.fmt-keys')).toEqual(['Ctrl+C', 'Cmd+Shift+Z', 'Alt+/', 'Ctrl+N/T/W', 'Ctrl+Z']);
    expect(p.textContent).toBe('Use Ctrl+C / Cmd+Shift+Z, Alt+/ and Ctrl+N/T/W. Ctrl+Z.');
  });

  it('leaves words that are not keys alone', () => {
    const p = host(formattedText('Enter a name, then Delete it. A1:F40 and F2 stay text.'));
    expect(p.querySelector('kbd')).toBeNull();
  });

  it('draws a Japanese menu location as one chip and keeps its brackets in the text', () => {
    setLocale('ja');
    const p = host(
      formattedText('「ファイル > このファイル > 文字コードを指定して開き直す…」で選び直します。'),
    );
    const path = p.querySelector('.fmt-path')!;
    expect(texts(path, '.fmt-path-step')).toEqual([
      'ファイル',
      'このファイル',
      '文字コードを指定して開き直す…',
    ]);
    expect(path.querySelectorAll('.fmt-path-chevron')).toHaveLength(2);
    expect(texts(path, '.fmt-path-quote')).toEqual(['「', '」']);
    expect(p.textContent).toBe('「ファイル > このファイル > 文字コードを指定して開き直す…」で選び直します。');
  });

  it('ends an English menu location where the last item name ends', () => {
    const p = host(
      formattedText(
        'Help > Formula and Function Help explains every function. Use Data > Clear Sort or Format > Conditional Formatting….',
      ),
    );
    expect(texts(p, '.fmt-path')).toEqual([
      'Help > Formula and Function Help',
      'Data > Clear Sort',
      'Format > Conditional Formatting…',
    ]);
  });

  it('starts an English menu location at the menu, not at an item named after it', () => {
    const p = host(formattedText('choose another in File > This File > Reopen with Encoding….'));
    expect(texts(p, '.fmt-path-step')).toEqual(['File', 'This File', 'Reopen with Encoding…']);
  });

  it('inserts a parameter as it is: never read as a mark, a key or a menu location', () => {
    const name = '**draft** `v2` Ctrl+S File > Open….csv';
    const p = host(tFormatted('dialog.unsaved.messageOne', { name }));
    expect(p.textContent).toBe(t('dialog.unsaved.messageOne', { name }));
    expect(texts(p, 'strong')).toEqual(['Closing without saving discards them']);
    expect(p.querySelector('code, kbd, .fmt-path')).toBeNull();
  });

  it('places a node parameter as it is', () => {
    const p = host(tFormatted('dialog.gettingStarted.save.body', { save: keyCaps('Ctrl+S') }));
    expect(texts(p, ':scope > kbd')).toEqual(['Ctrl+S']);
  });

  it('makes one paragraph per line of the catalog value', () => {
    const paragraphs = tFormattedParagraphs('dialog.terms.encoding.body');
    expect(paragraphs.map((p) => p.textContent)).toEqual(t('dialog.terms.encoding.body').split('\n'));
    expect(texts(host(...paragraphs), '.fmt-path')).toEqual([
      'File > This File > Reopen with Encoding…',
      'File > Save with Options…',
    ]);
  });

  it('reads every catalog value as the same text t() returns, in both languages', () => {
    for (const lang of LOCALES) {
      setLocale(lang);
      for (const key of Object.keys(CATALOGS[lang])) {
        if (key.startsWith('sample.')) continue;
        expect(host(...tFormattedParagraphs(key)).textContent, `${lang} ${key}`).toBe(
          t(key).replace(/\n/g, ''),
        );
      }
    }
  });

  it('recognizes every menu location the catalogs write', () => {
    for (const lang of LOCALES) {
      setLocale(lang);
      const tops = ['file', 'edit', 'view', 'insert', 'format', 'data', 'sheet', 'help'].map((id) =>
        t(`menu.${id}`),
      );
      const start = new RegExp(`(?:^|[\\s「(（])(?:${tops.join('|')}) > `);
      for (const key of Object.keys(CATALOGS[lang])) {
        if (key.startsWith('sample.') || key.startsWith('menu.')) continue;
        const root = host(...tFormattedParagraphs(key));
        root.querySelectorAll('.fmt-path').forEach((path) => path.remove());
        expect(start.test(root.textContent ?? ''), `${lang} ${key}: ${root.textContent}`).toBe(false);
      }
    }
  });
});

describe('callout', () => {
  it('sets a statement apart with its kind, an icon hidden from screen readers, and its words', () => {
    const box = callout('warning', 'Press Ctrl+Z to undo.');
    expect(box.className).toBe('callout callout-warning');
    expect(box.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(box.querySelector('.callout-body')?.textContent).toBe('Press Ctrl+Z to undo.');
    expect(box.querySelector('.fmt-keys')?.textContent).toBe('Ctrl+Z');
  });

  it('holds formatted text as it is', () => {
    const box = callout('impact', tFormatted('dialog.convert.note'));
    expect(box.querySelector('strong')?.textContent).toBe('The original CSV file is not changed');
  });
});
