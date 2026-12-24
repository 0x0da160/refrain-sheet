// SPDX-License-Identifier: MIT
import {
  parseMarkdown,
  type MarkdownBlock,
  type MarkdownInline,
  type MarkdownTableAlign,
} from '../../core/markdown';
import { readFrontmatter } from '../../core/markdown/frontmatter';
import { tokenizeCode } from '../../core/source/syntax-highlight';
import { t } from '../../app/i18n';
import { el } from '../dom';

const HEADING_TAGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const;

const TABLE_ALIGN_CLASS: Record<Exclude<MarkdownTableAlign, null>, string> = {
  left: 'md-align-left',
  center: 'md-align-center',
  right: 'md-align-right',
};

function tableCellClass(align: MarkdownTableAlign): string {
  return align === null ? '' : TABLE_ALIGN_CLASS[align];
}

/** Render a fenced code block's text as DOM nodes, one `<span class="tok-*">` per highlighted token. */
function renderCode(text: string, lang: string | null): Array<Node | string> {
  return tokenizeCode(text, lang).map((token) =>
    token.type === 'text'
      ? document.createTextNode(token.text)
      : el('span', { className: `tok-${token.type}`, text: token.text }),
  );
}

/**
 * Render a parsed Markdown AST (`src/core/markdown/index.ts`) as DOM nodes via
 * `el()`/`textContent` — never as an HTML string — so arbitrary Markdown
 * source (including an embedded `<script>` or other HTML-looking text) can
 * only ever render as literal displayed text (a `<br>` tag renders as a line
 * break instead), the same guarantee every other
 * surface in this app gives untrusted content (`src/ui/dom.ts`). Used by the
 * in-workbook Markdown worksheet (`sheet.ts`, #433).
 */
function renderInline(nodes: MarkdownInline[]): Array<Node | string> {
  const out: Array<Node | string> = [];
  for (const node of nodes) {
    switch (node.type) {
      case 'text':
        out.push(document.createTextNode(node.text));
        break;
      case 'break':
        out.push(el('br'));
        break;
      case 'htmlBreak':
        // The tag's text rides along as an attribute, so the visual editor writes it back as typed.
        out.push(el('br', { attrs: { 'data-md-raw': node.raw } }));
        break;
      case 'strong':
        out.push(el('strong', {}, renderInline(node.children)));
        break;
      case 'em':
        out.push(el('em', {}, renderInline(node.children)));
        break;
      case 'code':
        out.push(el('code', { text: node.text }));
        break;
      case 'link':
        out.push(
          el(
            'a',
            { attrs: { href: node.href, target: '_blank', rel: 'noopener noreferrer' } },
            renderInline(node.children),
          ),
        );
        break;
    }
  }
  return out;
}

/**
 * Let a checklist item's box be ticked, or not. One that cannot be keeps its
 * look (a disabled box is too faint to tell ticked from not) but is marked
 * `aria-disabled`, left out of Tab, and ignores clicks (`renderTaskBox`).
 */
export function setTaskBoxEnabled(box: HTMLInputElement, enabled: boolean): void {
  box.setAttribute('aria-disabled', String(!enabled));
  box.tabIndex = enabled ? 0 : -1;
}

/**
 * A checklist item's box: a checkbox named Done, inside a span the editor
 * leaves out of its editable text (`contenteditable="false"`). It cannot be
 * ticked unless `enabled`: the preview and print show it, and only the
 * formatted editor lets it be ticked (`visual.ts`).
 */
export function renderTaskBox(checked: boolean, enabled = false): HTMLElement {
  const box = el('input', {
    attrs: { type: 'checkbox', 'aria-label': t('dialog.markdownEditor.taskDone') },
  });
  box.checked = checked;
  setTaskBoxEnabled(box, enabled);
  box.addEventListener('click', (event) => {
    if (box.getAttribute('aria-disabled') === 'true') {
      event.preventDefault();
    }
  });
  return el('span', { className: 'md-task', attrs: { contenteditable: 'false' } }, [box]);
}

/** Render one block as a DOM element. */
export function renderMarkdownBlock(block: MarkdownBlock): HTMLElement {
  switch (block.type) {
    case 'heading':
      return el(HEADING_TAGS[block.level - 1], {}, renderInline(block.children));
    case 'paragraph':
      return el('p', {}, renderInline(block.children));
    case 'blockquote':
      return el('blockquote', {}, block.children.map(renderMarkdownBlock));
    case 'hr':
      return el('hr');
    case 'codeBlock':
      return el('pre', {}, [el('code', {}, renderCode(block.text, block.lang))]);
    case 'list':
      return el(
        block.ordered ? 'ol' : 'ul',
        {},
        block.items.map((item, i) => {
          const box = block.tasks?.[i];
          return el('li', {}, [
            ...(box === true || box === false ? [renderTaskBox(box)] : []),
            ...renderInline(item),
          ]);
        }),
      );
    case 'table':
      return el('table', {}, [
        el('thead', {}, [
          el(
            'tr',
            {},
            block.header.map((cell, index) =>
              el('th', { className: tableCellClass(block.align[index] ?? null) }, renderInline(cell)),
            ),
          ),
        ]),
        el(
          'tbody',
          {},
          block.rows.map((row) =>
            el(
              'tr',
              {},
              row.map((cell, index) =>
                el('td', { className: tableCellClass(block.align[index] ?? null) }, renderInline(cell)),
              ),
            ),
          ),
        ),
      ]);
  }
}

/** Render a full Markdown block AST as an array of DOM nodes, one per block. */
export function renderMarkdownBlocks(blocks: MarkdownBlock[]): Node[] {
  return blocks.map(renderMarkdownBlock);
}

/**
 * A document's YAML frontmatter as a collapsed block (`open` expands it): a
 * "Frontmatter" summary over its YAML, highlighted as a `yaml` code block.
 */
export function renderMarkdownFrontmatter(yaml: string, open = false): HTMLElement {
  const details = el('details', { className: 'md-frontmatter' }, [
    el('summary', { text: t('dialog.markdownEditor.frontmatter') }),
    renderMarkdownBlock({ type: 'codeBlock', text: yaml, lang: 'yaml' }),
  ]);
  details.open = open;
  return details;
}

/**
 * A whole Markdown document as DOM nodes: its frontmatter block first when it
 * has one (`src/core/markdown/frontmatter.ts`), then its blocks. The frontmatter
 * starts collapsed unless `frontmatterOpen` is set.
 */
export function renderMarkdownDocument(source: string, frontmatterOpen = false): Node[] {
  const frontmatter = readFrontmatter(source);
  return [
    ...(frontmatter ? [renderMarkdownFrontmatter(frontmatter.yaml, frontmatterOpen)] : []),
    ...renderMarkdownBlocks(parseMarkdown(source)),
  ];
}
