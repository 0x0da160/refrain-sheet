// SPDX-License-Identifier: MIT
/**
 * Explanatory text drawn so it can be scanned (design system D-61,
 * `knowledge/ui/ui-writing-and-wording.md` §3.2). A catalog value stays
 * plain text with two optional marks; this module turns it into DOM nodes —
 * never HTML:
 *
 * - `**…**` → `<strong>`: the point a reader must not miss (the result, the
 *   impact on the file).
 * - `` `…` `` → a key cap (`<kbd>`) when it names a key (`` `Enter` ``,
 *   `` `Esc` ``), otherwise `<code>`: a formula, a value, an extension.
 * - A key combination written out (`Ctrl+S`, `Cmd+Shift+Z`, `Alt+/`) →
 *   key caps, without any mark.
 * - A menu location (`File > This File > Protect File`, 「ファイル > 保存」)
 *   → one chip, its steps joined by chevrons, without any mark.
 *
 * What is read stays exactly what `t()` returns: the marks are dropped and
 * nothing is added or removed. A chevron is an `aria-hidden` icon beside the
 * visually hidden " > " it stands for, and the corner brackets around a
 * Japanese menu location are only hidden from view (`.fmt-path-quote`), so
 * `textContent`, the search of a help panel and a screen reader all get the
 * same characters as before.
 *
 * A `{param}` value — a file name, a cell value, a count — is inserted after
 * the marks are read and is never formatted: asterisks or backquotes in a
 * file name are shown as they are. A parameter may instead be a node (a key
 * cap from {@link keyCaps}) to place it as it is.
 */
import { ChevronRight } from 'lucide';
import { CATALOGS, LOCALES, markedTemplate } from '../app/i18n';
import { el } from './dom';
import { createIcon } from './icon';

/** A `{param}` value: text (shown as it is) or a node to place as it is. */
export type FormattedParam = string | number | Node;

/** The menus a menu location starts from (`menu.<id>` in the catalogs). */
const TOP_MENUS = ['file', 'edit', 'view', 'insert', 'format', 'data', 'sheet', 'help'] as const;

const MODIFIER = '(?:Ctrl|Cmd|Alt|Option|Shift)';
/** A key named by a word, as the app writes it (`displayShortcut`, `src/app/shortcuts.ts`). */
const NAMED_KEY =
  '(?:Enter|Tab|Esc|Space|Delete|Backspace|Home|End|PageUp|PageDown|Insert|Up|Down|Left|Right|F(?:1[0-2]|[1-9]))';
/** The last key of a combination: a named key, a letter or digit, or one punctuation key (`Alt+/`). */
const FINAL_KEY = `(?:${NAMED_KEY}(?![A-Za-z0-9])|[A-Z0-9](?![A-Za-z0-9])|[/\\\\=;\\[\\]'-](?![A-Za-z0-9]))`;
/** Alternatives for the last key written together (`Ctrl+N/T/W`, `Ctrl+PageUp/PageDown`). */
const KEY_ALTERNATIVES = `(?:/(?:${NAMED_KEY}|[A-Z0-9])(?![A-Za-z0-9]))*`;
const COMBO = `${MODIFIER}(?:\\+${MODIFIER})*\\+${FINAL_KEY}${KEY_ALTERNATIVES}`;
/** A key combination inside running text: a modifier, then `+` and keys. */
const COMBO_IN_TEXT = new RegExp(`(?<![A-Za-z0-9+])${COMBO}`, 'g');
/** The whole of a `` `…` `` that names a key or a combination. */
const KEY_ONLY = new RegExp(`^(?:${COMBO}|${NAMED_KEY}${KEY_ALTERNATIVES})$`);

const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

interface MenuLabels {
  /** Every menu's own name, in both languages. */
  tops: string[];
  /** Every menu item's name, in both languages, longest first. */
  items: string[];
}

let labels: MenuLabels | null = null;

/** The menu names a location may be made of, read once from both catalogs. */
function menuLabels(): MenuLabels {
  if (!labels) {
    const tops = new Set<string>();
    const items = new Set<string>();
    for (const locale of LOCALES) {
      const catalog = CATALOGS[locale];
      for (const id of TOP_MENUS) {
        tops.add(catalog[`menu.${id}`]);
      }
      for (const [key, value] of Object.entries(catalog)) {
        if (key.startsWith('menu.') && value.length <= 48) {
          items.add(value);
        }
      }
    }
    labels = { tops: [...tops], items: [...items].sort((a, b) => b.length - a.length) };
  }
  return labels;
}

/**
 * Key caps for one key or combination: `Ctrl+Shift+V` is three caps joined by
 * "+", inside one `<kbd>` that names the whole combination (the HTML way of
 * marking up a combination). Alternatives written together (`N/T/W`) share a
 * cap.
 */
export function keyCaps(combo: string): HTMLElement {
  const keys = combo.split(/\+(?=.)/);
  if (keys.length === 1) {
    return el('kbd', { className: 'fmt-key', text: combo });
  }
  const caps = el('kbd', { className: 'fmt-keys' });
  keys.forEach((key, i) => {
    if (i > 0) {
      caps.append(el('span', { className: 'fmt-key-plus', text: '+' }));
    }
    caps.append(el('kbd', { className: 'fmt-key', text: key }));
  });
  return caps;
}

/**
 * A menu location as one chip, its steps joined by chevrons. The " > " text
 * stays (visually hidden) for screen readers and the search of a help panel;
 * `quotes` are the corner brackets the text wrote around it, kept in the
 * text but hidden from view, since the chip itself shows where it starts
 * and ends.
 */
function menuPath(steps: string[], quotes: readonly [string, string] | null): HTMLElement {
  const path = el('span', { className: 'fmt-path' });
  if (quotes) {
    path.append(el('span', { className: 'fmt-path-quote', text: quotes[0] }));
  }
  steps.forEach((step, i) => {
    if (i > 0) {
      path.append(
        el('span', { className: 'fmt-path-sep' }, [
          createIcon(ChevronRight, 'fmt-path-chevron', 12),
          el('span', { className: 'visually-hidden', text: ' > ' }),
        ]),
      );
    }
    path.append(el('span', { className: 'fmt-path-step', text: step }));
  });
  if (quotes) {
    path.append(el('span', { className: 'fmt-path-quote', text: quotes[1] }));
  }
  return path;
}

interface Hit {
  start: number;
  end: number;
  node: () => Node;
}

const SEPARATOR = ' > ';

/** The longest menu item name at `pos` that ends on a word boundary. */
function labelAt(text: string, pos: number, items: readonly string[]): string | null {
  for (const label of items) {
    if (text.startsWith(label, pos)) {
      const next = text.charAt(pos + label.length);
      const last = label.charAt(label.length - 1);
      if (!next || !LETTER_OR_DIGIT.test(last) || !LETTER_OR_DIGIT.test(next)) {
        return label;
      }
    }
  }
  return null;
}

/**
 * The menu locations in `text`: 「Top > … > Item」 (the corner brackets end
 * it), or `Top > … > Item` written without brackets, where each step must be
 * the name of a menu item so the location ends where the item's name does
 * (`Help > Formula and Function Help explains…`).
 */
function findMenuPaths(text: string): Hit[] {
  if (!text.includes(SEPARATOR)) {
    return [];
  }
  const { tops, items } = menuLabels();
  const hits: Hit[] = [];
  let from = 0;
  while (from < text.length) {
    let best: { start: number; top: string } | null = null;
    for (const top of tops) {
      const at = text.indexOf(top + SEPARATOR, from);
      if (at !== -1 && (!best || at < best.start)) {
        best = { start: at, top };
      }
    }
    if (!best) {
      break;
    }
    const { start, top } = best;
    from = start + top.length;
    if (text.charAt(start - 1) === '「') {
      const close = text.indexOf('」', start);
      const steps = close === -1 ? [] : text.slice(start, close).split(SEPARATOR);
      if (steps.length >= 2 && steps.every((step) => step.trim() !== '')) {
        hits.push({ start: start - 1, end: close + 1, node: () => menuPath(steps, ['「', '」']) });
        from = close + 1;
      }
      continue;
    }
    // A name that only ends with a menu's name ("This File > …") is not a location's start.
    const before = text.charAt(start - 1);
    const end = start + top.length;
    if (
      (before && LETTER_OR_DIGIT.test(before)) ||
      items.some(
        (label) => label.endsWith(` ${top}`) && text.slice(Math.max(0, end - label.length), end) === label,
      )
    ) {
      continue;
    }
    const steps = [top];
    let pos = start + top.length;
    while (text.startsWith(SEPARATOR, pos)) {
      const label = labelAt(text, pos + SEPARATOR.length, items);
      if (!label) {
        break;
      }
      steps.push(label);
      pos += SEPARATOR.length + label.length;
    }
    if (steps.length >= 2) {
      hits.push({ start, end: pos, node: () => menuPath(steps, null) });
      from = pos;
    }
  }
  return hits;
}

/** The key combinations written out in `text`. */
function findKeyCombos(text: string): Hit[] {
  if (!text.includes('+')) {
    return [];
  }
  return Array.from(text.matchAll(COMBO_IN_TEXT), (match) => ({
    start: match.index,
    end: match.index + match[0].length,
    node: () => keyCaps(match[0]),
  }));
}

/** Appends `text` to `parent`, with its key combinations and menu locations drawn as such. */
function appendRecognized(parent: Node, text: string): void {
  const hits = [...findMenuPaths(text), ...findKeyCombos(text)].sort((a, b) => a.start - b.start);
  let pos = 0;
  for (const hit of hits) {
    if (hit.start < pos) {
      continue;
    }
    if (hit.start > pos) {
      parent.appendChild(document.createTextNode(text.slice(pos, hit.start)));
    }
    parent.appendChild(hit.node());
    pos = hit.end;
  }
  if (pos < text.length) {
    parent.appendChild(document.createTextNode(text.slice(pos)));
  }
}

/**
 * Plain text — a message the app layer already translated, a notification —
 * with its key combinations and menu locations drawn as such. Nothing is
 * read as a mark, so a file name in it is shown as it is.
 */
export function formattedText(text: string): DocumentFragment {
  const fragment = document.createDocumentFragment();
  appendRecognized(fragment, text);
  return fragment;
}

/** A `<p>` of {@link formattedText}. */
export function formattedParagraph(text: string, className?: string): HTMLParagraphElement {
  const p = el('p', className ? { className } : {});
  p.append(formattedText(text));
  return p;
}

/**
 * Text with its marks (`**…**` and `` `…` ``) drawn and nothing else looked
 * for: a release note names keys and menus as they were in its version, which
 * need not be there any more.
 */
export function markedText(text: string): DocumentFragment {
  const fragment = document.createDocumentFragment();
  for (const part of text.split(/(\*\*[^*]+\*\*|`[^`]+`)/)) {
    if (part.length > 4 && part.startsWith('**') && part.endsWith('**')) {
      fragment.append(el('strong', { className: 'fmt-strong' }, [markedText(part.slice(2, -2))]));
    } else if (part.length > 2 && part.startsWith('`') && part.endsWith('`')) {
      fragment.append(el('code', { className: 'fmt-code', text: part.slice(1, -1) }));
    } else if (part !== '') {
      fragment.append(part);
    }
  }
  return fragment;
}

const PLACEHOLDER = /\{(\w+)\}/g;

/** A template's run of text with its parameters: template text recognized, values inserted as they are. */
function appendWithParams(
  parent: Node,
  text: string,
  params: Record<string, FormattedParam> | undefined,
): void {
  let pos = 0;
  const used = new Set<string>();
  for (const match of text.matchAll(PLACEHOLDER)) {
    const name = match[1];
    if (!params || !Object.prototype.hasOwnProperty.call(params, name)) {
      continue;
    }
    appendRecognized(parent, text.slice(pos, match.index));
    const value = params[name];
    if (value instanceof Node) {
      parent.appendChild(used.has(name) ? value.cloneNode(true) : value);
      used.add(name);
    } else {
      parent.appendChild(document.createTextNode(String(value)));
    }
    pos = match.index + match[0].length;
  }
  appendRecognized(parent, text.slice(pos));
}

/** The text of a `` `…` `` with its parameters' values in place. */
function interpolate(text: string, params: Record<string, FormattedParam> | undefined): string {
  return text.replace(PLACEHOLDER, (whole, name: string) =>
    params && Object.prototype.hasOwnProperty.call(params, name)
      ? String(params[name] instanceof Node ? (params[name] as Node).textContent : params[name])
      : whole,
  );
}

/** Appends one stretch of a template that holds no `**`: its text and its `` `…` `` literals. */
function appendLiterals(
  parent: Node,
  text: string,
  params: Record<string, FormattedParam> | undefined,
): void {
  const parts = text.split('`');
  // An odd backquote is shown as it is (`tests/app/i18n.test.ts` keeps the catalogs balanced).
  const closed = parts.length % 2 === 1 ? parts.length : parts.length - 1;
  parts.forEach((part, i) => {
    if (i >= closed) {
      appendWithParams(parent, `\`${part}`, params);
    } else if (i % 2 === 0) {
      appendWithParams(parent, part, params);
    } else {
      const literal = interpolate(part, params);
      parent.appendChild(
        KEY_ONLY.test(literal) ? keyCaps(literal) : el('code', { className: 'fmt-code', text: literal }),
      );
    }
  });
}

/** Appends one line of a marked template. */
function appendMarked(parent: Node, line: string, params: Record<string, FormattedParam> | undefined): void {
  const parts = line.split('**');
  const closed = parts.length % 2 === 1 ? parts.length : parts.length - 1;
  parts.forEach((part, i) => {
    if (i >= closed) {
      appendLiterals(parent, `**${part}`, params);
    } else if (i % 2 === 0) {
      appendLiterals(parent, part, params);
    } else {
      const strong = el('strong', { className: 'fmt-strong' });
      appendLiterals(strong, part, params);
      parent.appendChild(strong);
    }
  });
}

/**
 * A catalog value drawn as formatted text: its marks, key combinations and
 * menu locations, with `params` inserted as they are. Its `textContent` is
 * what `t(key, params)` returns. A line break in the value stays a line
 * break; use {@link tFormattedParagraphs} for one paragraph per line.
 */
export function tFormatted(key: string, params?: Record<string, FormattedParam>): DocumentFragment {
  const fragment = document.createDocumentFragment();
  appendMarked(fragment, markedTemplate(key), params);
  return fragment;
}

/** A `<p>` of {@link tFormatted}. */
export function tFormattedParagraph(
  key: string,
  params?: Record<string, FormattedParam>,
  className?: string,
): HTMLParagraphElement {
  const p = el('p', className ? { className } : {});
  p.append(tFormatted(key, params));
  return p;
}

/**
 * A help text as paragraphs, one per line of the catalog value (the point
 * first, then the details), each formatted like {@link tFormatted}.
 */
export function tFormattedParagraphs(
  key: string,
  params?: Record<string, FormattedParam>,
): HTMLParagraphElement[] {
  return markedTemplate(key)
    .split('\n')
    .map((line) => {
      const p = el('p');
      appendMarked(p, line, params);
      return p;
    });
}
