// SPDX-License-Identifier: MIT
/**
 * The Markdown sheet's visual mode: the document shown as formatted text and
 * edited in place, while what is saved stays Markdown text in cell (0, 0).
 *
 * Each top-level block (heading, paragraph, list, quote, code block, table)
 * is its own editable element, tied to the source lines it came from
 * (`parseMarkdownRanges`). Editing a block rewrites only those lines
 * (`blockToMarkdown` of the block read back from the page); every other line
 * of the source stays exactly as it was, so switching to visual mode and
 * back never reformats a document by itself. A horizontal rule is not
 * editable here. A frontmatter block at the top (`src/core/markdown/frontmatter.ts`) is
 * shown collapsed above the blocks and is not editable here either: it stays
 * in the source exactly as written, and the Markdown text is where it is
 * edited. An empty paragraph at the end takes new text.
 *
 * Each block sits in a row with its tools (`block-tools.ts`): drag
 * it by the grip, or move it up or down, add a paragraph below it, or
 * delete it (also Alt+Shift+Up/Down to move the block holding the caret).
 * A move swaps whole source blocks (`moveMarkdownBlock`) and reloads.
 * A table has a tool for its rows and columns: they are added beside the
 * caret's cell, or deleted, and the table is written anew (`editTable`). Its
 * columns are laid out by `table-layout.ts`, in a frame that scrolls sideways.
 *
 * The parts around the editor are in their own modules: reading a block back
 * from the page and the block kinds (`visual-blocks.ts`), the bold,
 * italic and code marks on a selection (`visual-marks.ts`) and the link
 * (`visual-link.ts`), moving a
 * block by its grip or a held finger (`visual-move.ts`), a checklist
 * item's box (`visual-tasks.ts`), the cells of a table (`table-cells.ts`),
 * and Find's matches (`formatted-find.ts`).
 *
 * Content is only ever rendered through `el()`/`textContent`
 * (`render.ts`), and paste and drop insert plain text, so nothing
 * pasted into the page can add markup or run anything.
 */
import { parseMarkdownRanges, type MarkdownBlock } from '../../core/markdown';
import { frontmatterOf } from '../../core/markdown/frontmatter';
import { blockToMarkdown } from '../../core/markdown/serialize';
import {
  canEditTable,
  editTable,
  emptyTable,
  type MarkdownTableEdit,
  type MarkdownTablePlace,
} from '../../core/markdown/table-edit';
import { t } from '../../app/i18n';
import { el } from '../dom';
import { caretAtStart, insertText, placeCaret, selectionRange } from '../caret';
import { onKeyboardOpenChange } from '../popup';
import { renderMarkdownBlock, renderMarkdownFrontmatter, setTaskBoxEnabled } from './render';
import { moveMarkdownBlock } from '../../core/markdown/blocks';
import { buildBlockTools, type BlockAction, type BlockCommand } from './block-tools';
import { typedBlock, typedCodeFence } from '../../core/markdown/typed-blocks';
import { blockKind, convertBlock, HEADING_LEVEL, markdownOf, readBlock, splitAtCaret } from './visual-blocks';
import type { MarkdownBlockKind } from '../../core/markdown/block-kinds';
import type { MarkdownPickedBlock } from '../../app/ports/markdown-port';
import { markAround, markedThroughout, textOffset, toggleMarkOver, type InlineMark } from './visual-marks';
import { LinkTool } from './visual-link';
import { FormattedFind } from './formatted-find';
import { GripDrag, HoldToMove } from './visual-move';
import { cellOfTable, nameEmptyHeadings, placeInTable } from './table-cells';
import { tableFrame } from './table-layout';
import { taskKey, tidyTaskItem } from './visual-tasks';

/**
 * How long after a composition ends its confirming Enter can still arrive and
 * count as that conversion's Enter. Safari sends `compositionend` before the
 * keydown that confirms a candidate (WebKit bug 165004), so that keydown has
 * `isComposing` false; in practice it follows within a few milliseconds. A
 * person's next Enter comes much later than this.
 */
const CONFIRMING_ENTER_MS = 100;

// ----- The editor -----

interface VisualBlock {
  element: HTMLElement;
  /** The block's row: its tools and `element`. */
  row: HTMLElement;
  /** What the source held for this block (for blocks shown as text only). */
  block: MarkdownBlock;
  start: number;
  end: number;
}

export class MarkdownVisualEditor {
  readonly element: HTMLElement;
  /** Called with the whole new source after every edit. */
  onChange: ((source: string) => void) | null = null;
  /** Called when the block holding the caret changes (for Paragraph Type… and Bulleted List on the toolbar). */
  onFocusBlock: ((block: MarkdownBlock | null) => void) | null = null;
  /** Called with the marks the selection is entirely in, as it changes inside the editor (for the toolbar buttons' pressed state). */
  onInlineState: ((state: Record<InlineMark, boolean>) => void) | null = null;
  /** Called before and after an edit that is a step of its own for Undo, apart from the typing around it. */
  onStep: (() => void) | null = null;
  /** Called when a tool that runs a command, `button`, is pressed: its block is the picked one. */
  onTool: ((command: BlockCommand, button: HTMLElement) => void) | null = null;
  /** Find's matches in the document as it is shown. */
  readonly find: FormattedFind;
  private readonly onSelectionChange = (): void => {
    this.find.caretMoved();
    this.updateInlineState();
  };

  private lines: string[] = [''];
  private blocks: VisualBlock[] = [];
  private focused = -1;
  /** The table cell that the caret was last in, or null when it was elsewhere. */
  private cell: Element | null = null;
  private readOnly = false;
  /** The block that holds the caret or was last pressed, which can be one that takes no caret. */
  private picked: VisualBlock | null = null;
  /** Insert > Link…: the selection is kept while the address is typed elsewhere. */
  private readonly link = new LinkTool();
  /** Moving a block, by its grip or by a finger resting on it (`visual-move.ts`). */
  private readonly moving = {
    rows: (): HTMLElement[] => this.blocks.map((b) => b.row),
    canMove: (index: number): boolean => !this.readOnly && this.sourceIndex(index) >= 0,
    moveNear: (dragged: number, index: number, before: boolean, focus: boolean): void =>
      this.moveNear(dragged, index, before, focus),
  };
  private readonly gripDrag = new GripDrag(this.moving);
  private readonly holdToMove = new HoldToMove(this.moving);
  /** When the last composition ended (`performance.now()`); see `CONFIRMING_ENTER_MS`. */
  private compositionEndedAt = Number.NEGATIVE_INFINITY;

  constructor() {
    this.element = el('div', {
      className: 'markdown-visual markdown-editor-preview',
      attrs: { role: 'document', 'aria-label': t('dialog.markdownEditor.visual') },
    });
    this.find = new FormattedFind({
      element: this.element,
      shownElements: () => [
        ...this.element.querySelectorAll<HTMLElement>(':scope > .md-frontmatter > pre'),
        ...this.blocks.map((b) => b.element),
      ],
      reload: () => this.load(this.source),
    });
    this.element.addEventListener('input', (event) => this.onInput(event));
    // A marker typed through an input method is only final once composing ends.
    this.element.addEventListener('compositionend', (event) => {
      this.compositionEndedAt = performance.now();
      const index = this.indexOf(event.target);
      if (index >= 0 && !this.readOnly && !this.convertTyped(index) && this.tidyList(index, '')) {
        this.blockEdited(index);
      }
    });
    this.element.addEventListener('keydown', (event) => this.onKeyDown(event));
    this.element.addEventListener('paste', (event) => this.onPaste(event));
    this.element.addEventListener('drop', (event) => event.preventDefault());
    for (const type of ['pointerdown', 'focusin']) {
      this.element.addEventListener(type, (event) => {
        this.pick(this.blocks.find((b) => b.row.contains(event.target as Node)) ?? null);
      });
    }
    this.element.addEventListener('focusin', (event) => {
      this.focused = this.indexOf(event.target);
      this.cell = event.target instanceof Element ? event.target.closest('th, td') : null;
      this.onFocusBlock?.(this.focused >= 0 ? readBlock(this.blocks[this.focused].element) : null);
      document.addEventListener('selectionchange', this.onSelectionChange);
      this.updateInlineState();
    });
    this.element.addEventListener('focusout', (event) => {
      const next = event.relatedTarget;
      if (!(next instanceof Node) || !this.element.contains(next)) {
        document.removeEventListener('selectionchange', this.onSelectionChange);
        if (next) {
          // `selectionchange` comes late: when Find takes the keyboard right after a click, only this has the caret.
          this.find.caretMoved();
        }
        this.onInlineState?.({ strong: false, em: false, code: false });
      }
    });
    // With the keyboard up, a phone shows only the block being typed in (see
    // markdown-sheet.css). When the keyboard closes, bring that block back into
    // view: the pane's scroll position was reset while it was the only block.
    onKeyboardOpenChange((open) => {
      const block = this.focused >= 0 ? this.blocks[this.focused] : undefined;
      if (!open && block) {
        block.row.scrollIntoView({ block: 'nearest' });
      }
    });
  }

  /** The Markdown source as it stands. */
  get source(): string {
    return this.lines.join('\n');
  }

  /** Show `source`, replacing whatever was shown. */
  load(source: string): void {
    this.find.keepPlace();
    this.lines = source.replace(/\r\n?/g, '\n').split('\n');
    const ranges = parseMarkdownRanges(source);
    this.blocks = ranges.map(({ block, start, end }) => this.makeBlock(block, start, end));
    // A trailing empty paragraph takes new text at the end of the document.
    const blank = this.lines.every((line) => line.trim() === '');
    const at = blank ? 0 : this.lines.length;
    const tail = this.makeBlock({ type: 'paragraph', children: [] }, at, blank ? this.lines.length : at);
    tail.element.dataset.placeholder = t('dialog.markdownEditor.newParagraph');
    this.blocks.push(tail);
    // The frontmatter sits above the blocks, outside them: no block can move above it.
    const frontmatter = frontmatterOf(this.lines);
    const open = this.element.querySelector<HTMLDetailsElement>(':scope > .md-frontmatter')?.open ?? false;
    this.element.replaceChildren(
      ...(frontmatter ? [renderMarkdownFrontmatter(frontmatter.yaml, open)] : []),
      ...this.blocks.map((b) => b.row),
    );
    this.focused = -1;
    this.pick(null);
  }

  private pick(block: VisualBlock | null): void {
    this.picked?.row.classList.remove('is-picked');
    this.picked = block;
    block?.row.classList.add('is-picked');
  }

  /** The block that holds the caret or was last pressed, with its source lines; null when none was, or it is empty. */
  pickedBlock(): MarkdownPickedBlock | null {
    const { element, start, end } = this.picked ?? { element: null, start: 0, end: 0 };
    return element === null || start === end || element.tagName === 'HR'
      ? null
      : { block: readBlock(element), source: this.lines.slice(start, end).join('\n') };
  }

  setReadOnly(readOnly: boolean): void {
    this.readOnly = readOnly;
    this.element.classList.toggle('read-only', readOnly);
    this.element.querySelectorAll<HTMLElement>('[contenteditable]:not(.md-task)').forEach((node) => {
      node.contentEditable = readOnly ? 'false' : 'true';
    });
    this.element.querySelectorAll<HTMLInputElement>('.md-task > input').forEach((box) => {
      setTaskBoxEnabled(box, !readOnly);
    });
  }

  /** Turn the block holding the caret into `kind`. */
  setBlockKind(kind: MarkdownBlockKind): void {
    const index = this.focused;
    if (this.readOnly || index < 0) {
      return;
    }
    const block = readBlock(this.blocks[index].element);
    if (block.type === 'table' || block.type === 'hr') {
      return;
    }
    const next = convertBlock(block, kind);
    this.replace(index, blockToMarkdown(next));
    this.show(index, next, 0);
  }

  /**
   * Make the selected text bold, italic or code, or take that mark off it when
   * all of the selected text already has it. Only the selected characters
   * change: marked text beside the selection keeps its mark. A caret inside
   * marked text takes the mark off all of that element.
   */
  toggleInline(mark: InlineMark): void {
    const range = selectionRange();
    const index = range ? this.indexOf(range.commonAncestorContainer) : -1;
    if (this.readOnly || !range || index < 0) {
      return;
    }
    const root = this.blocks[index].element;
    if (range.collapsed) {
      const holder = markAround(range.startContainer, mark, root);
      if (holder) {
        holder.replaceWith(...Array.from(holder.childNodes));
        this.blockEdited(index);
      }
      this.updateInlineState();
      return;
    }
    const start = textOffset(root, range.startContainer, range.startOffset);
    const end = textOffset(root, range.endContainer, range.endOffset);
    if (start >= end) {
      return;
    }
    toggleMarkOver(root, start, end, mark);
    this.blockEdited(index);
    this.updateInlineState();
  }

  /** Report which marks the selection is entirely in (see `onInlineState`). */
  updateInlineState(): void {
    this.onInlineState?.(this.inlineState());
  }

  /** Which marks the selection is entirely in; all off when it is not in this editor. */
  inlineState(): Record<InlineMark, boolean> {
    const state: Record<InlineMark, boolean> = { strong: false, em: false, code: false };
    const range = selectionRange();
    const index = range ? this.indexOf(range.commonAncestorContainer) : -1;
    if (range && index >= 0) {
      const root = this.blocks[index].element;
      const start = textOffset(root, range.startContainer, range.startOffset);
      const end = textOffset(root, range.endContainer, range.endOffset);
      for (const mark of ['strong', 'em', 'code'] as const) {
        state[mark] = range.collapsed
          ? markAround(range.startContainer, mark, root) !== null
          : markedThroughout(root, start, end, mark);
      }
    }
    return state;
  }

  /** The block the caret was last in, or undefined (none since the document was shown). */
  private caretBlock(): MarkdownBlock | undefined {
    return this.focused >= 0 ? this.blocks[this.focused]?.block : undefined;
  }

  /** The kind of the block the caret is in, or null: no caret yet, or a block with no kind (a table). */
  caretKind(): MarkdownBlockKind | null {
    const block = this.caretBlock();
    return block ? blockKind(block) : null;
  }

  /** Whether the caret is in text that takes marks and links: any block but a code block or a rule. */
  caretInText(): boolean {
    const type = this.caretBlock()?.type;
    return type !== undefined && type !== 'codeBlock' && type !== 'hr';
  }

  /**
   * Remember the selection a link is being chosen for, and say what it links
   * to now: the address, an empty string when it is no link, or null when
   * there is no text to link.
   */
  beginLink(): string | null {
    const range = selectionRange();
    const block = range ? this.blocks[this.indexOf(range.commonAncestorContainer)] : undefined;
    const linkable = !this.readOnly && block !== undefined && block.block.type !== 'codeBlock';
    return this.link.begin(linkable ? block.element : null, range);
  }

  /**
   * Link the remembered selection to `href` (an empty `href` takes its link
   * off), or with null, only put the selection back. The caret ends up after
   * the link.
   */
  endLink(href: string | null): void {
    const changed = this.link.end(this.readOnly ? null : href);
    if (changed) {
      this.blockEdited(this.indexOf(changed));
      this.updateInlineState();
    }
  }

  /**
   * Put a new table after the block the caret is in (or at the end): a
   * header row of `columns` empty cells that show their names (Column 1, …)
   * until typed in, and `rows` empty rows. The caret goes into its first
   * header cell, and Tab moves from cell to cell.
   */
  insertTable(columns: number, rows: number): void {
    if (this.readOnly) {
      return;
    }
    const table = emptyTable(columns, rows);
    // After the caret's block; with no caret, or with the caret in the empty
    // paragraph at the end (just after Enter), in front of that paragraph, so
    // the caret goes into the table and the paragraph still takes later text.
    const tail = this.blocks.length - 1;
    const inEmptyTail = this.focused === tail && this.blocks[tail].element.textContent === '';
    const after = this.focused >= 0 && this.focused <= tail && !inEmptyTail ? this.focused : -1;
    const at = after >= 0 ? this.blocks[after].end : this.blocks[tail].start;
    const index = after >= 0 ? after + 1 : tail;
    const added = this.makeBlock(table, at, at);
    if (index <= tail) {
      this.blocks[index].row.before(added.row);
    } else {
      this.element.append(added.row);
    }
    this.blocks.splice(index, 0, added);
    this.replace(index, blockToMarkdown(table));
    if (index === this.blocks.length - 1) {
      // Last now: shown afresh, so an empty paragraph after it takes the next text.
      this.reload(index);
    } else {
      this.show(index, table, 0);
    }
    nameEmptyHeadings(this.blocks[index].element);
  }

  /** Which cell of which size of table the caret was last in; null when it was in none. */
  tablePlace(): MarkdownTablePlace | null {
    const block = this.blocks[this.focused] as VisualBlock | undefined;
    return block?.element.tagName === 'TABLE' ? placeInTable(block.element, this.cell) : null;
  }

  /** Add a row or column beside the caret's cell, or delete its row or column; the caret goes along. */
  editTable(edit: MarkdownTableEdit): void {
    const place = this.tablePlace();
    if (this.readOnly || !place || !canEditTable(edit, place)) {
      return;
    }
    this.onStep?.();
    const index = this.focused;
    const block = readBlock(this.blocks[index].element);
    if (block.type === 'table') {
      const { table, at } = editTable(block, edit, place);
      this.replace(index, blockToMarkdown(table));
      this.show(index, table, 0, at);
      nameEmptyHeadings(this.blocks[index].element);
    }
    this.onStep?.();
  }

  /** A tool of block `index` was pressed. Rows and columns are about the caret's cell: the last one when the caret is elsewhere. */
  private runTool(index: number, command: BlockCommand, button: HTMLElement): void {
    this.pick(this.blocks[index]);
    if (command === 'markdown.rowsAndColumns' && (this.focused !== index || !this.tablePlace())) {
      this.focused = index;
      this.cell = cellOfTable(this.blocks[index].element) ?? null;
      (this.cell as HTMLElement | null)?.focus();
    }
    this.onTool?.(command, button);
  }

  /** A block with its row, tools and drop handling. */
  private makeBlock(block: MarkdownBlock, start: number, end: number): VisualBlock {
    const element = this.render(block);
    const row = el('div', { className: 'markdown-visual-row' });
    const at = (): number => this.blocks.findIndex((b) => b.row === row);
    row.append(
      ...buildBlockTools(
        {
          act: (action) => this.act(at(), action),
          drag: (event) => this.gripDrag.start(row, event),
          run: (command, button) => this.runTool(at(), command, button),
        },
        block.type,
      ),
      block.type === 'table' ? tableFrame(element) : element,
    );
    this.gripDrag.attach(row);
    // A finger held on a block moves it; a tap is left to the browser.
    this.holdToMove.attach(row);
    return { block, start, end, element, row };
  }

  /** The position of block `index` among the blocks that have source lines (-1 for an empty one). */
  private sourceIndex(index: number): number {
    const target = this.blocks[index];
    if (!target || target.start === target.end) {
      return -1;
    }
    return this.blocks.slice(0, index).filter((b) => b.start !== b.end).length;
  }

  /** Run one of block `index`'s tools. */
  private act(index: number, action: BlockAction): void {
    if (this.readOnly || index < 0) {
      return;
    }
    if (action === 'add') {
      this.addParagraphAfter(index);
      return;
    }
    const from = this.sourceIndex(index);
    if (action === 'delete') {
      if (from < 0 && index === this.blocks.length - 1) {
        return; // the empty paragraph at the end always stays, for new text
      }
      if (from >= 0) {
        this.replace(index, '');
      }
      this.blocks.splice(index, 1)[0].row.remove();
      if (this.blocks.length === 0 || from >= 0) {
        this.reload(Math.max(0, Math.min(from, this.blocks.length - 2)));
      }
      return;
    }
    if (from >= 0) {
      this.moveTo(from, from + (action === 'up' ? -1 : 1));
    }
  }

  /** Move source block `from` to position `to`, reload, and (unless `focus` is off) put the caret in it. */
  private moveTo(from: number, to: number, focus = true): void {
    const ranges = parseMarkdownRanges(this.source);
    if (to < 0 || to >= ranges.length || to === from) {
      return;
    }
    this.lines = moveMarkdownBlock(this.lines, ranges, from, to);
    this.onChange?.(this.source);
    this.reload(to, focus);
  }

  /** Show the source afresh and focus block `index` (unless `focus` is off). */
  private reload(index: number, focus = true): void {
    this.load(this.source);
    if (focus) {
      this.focusBlock(Math.min(index, this.blocks.length - 1));
    }
  }

  /** Put the keyboard at the start of the document, where a text sheet's editor takes it. */
  focusStart(): void {
    if (this.blocks.length > 0) {
      this.focusBlock(0);
    }
  }

  /** Focus block `index`'s text, with the caret at its start. */
  private focusBlock(index: number): void {
    const target = this.blocks[index];
    const editable =
      target.element.contentEditable === 'true'
        ? target.element
        : target.element.querySelector<HTMLElement>('[contenteditable="true"]');
    (editable ?? target.row).focus();
    if (editable) {
      placeCaret(editable, 0);
    }
  }

  /** An empty paragraph right after block `index`, with the caret in it. */
  private addParagraphAfter(index: number): void {
    const paragraph: MarkdownBlock = { type: 'paragraph', children: [] };
    const at = this.blocks[index].end;
    const added = this.makeBlock(paragraph, at, at);
    this.blocks.splice(index + 1, 0, added);
    this.blocks[index].row.after(added.row);
    this.show(index + 1, paragraph, 0);
    this.blocks[index + 1].element.dataset.placeholder = t('dialog.markdownEditor.newParagraph');
  }

  /** Move block `dragged` (its index in `blocks`) to just before or after block `index`. */
  private moveNear(dragged: number, index: number, before: boolean, focus: boolean): void {
    const from = this.sourceIndex(dragged);
    if (from < 0) {
      return;
    }
    // Blocks with source lines before the drop edge: where the block lands.
    const edge = before ? index : index + 1;
    const slot = this.blocks.slice(0, edge).filter((b) => b.start !== b.end).length;
    this.moveTo(from, slot > from ? slot - 1 : slot, focus);
  }

  private render(block: MarkdownBlock): HTMLElement {
    const element = renderMarkdownBlock(block);
    element.classList.add('markdown-visual-block');
    if (block.type === 'codeBlock' && block.lang) {
      element.dataset.lang = block.lang;
    }
    const editable = (node: HTMLElement): void => {
      node.contentEditable = this.readOnly ? 'false' : 'true';
      node.spellcheck = false;
    };
    if (block.type === 'table') {
      element.querySelectorAll<HTMLElement>('th, td').forEach(editable);
    } else if (block.type !== 'hr') {
      editable(element);
    }
    // A checklist's boxes can be ticked here (an edit like any other).
    element.querySelectorAll<HTMLInputElement>('.md-task > input').forEach((box) => {
      setTaskBoxEnabled(box, !this.readOnly);
    });
    return element;
  }

  /** In list block `index`, give the caret's item a checkbox when it needs one (`tidyTaskItem`). */
  private tidyList(index: number, inputType: string): boolean {
    const element = this.blocks[index].element;
    return (element.tagName === 'UL' || element.tagName === 'OL') && tidyTaskItem(element, inputType);
  }

  /** The block holding `node`, or -1. */
  private indexOf(node: EventTarget | Node | null): number {
    return node instanceof Node ? this.blocks.findIndex((b) => b.element.contains(node)) : -1;
  }

  /**
   * Replace block `index`'s source lines with `text` (none when empty),
   * keeping a blank line between it and its neighbours so it cannot run
   * into them.
   */
  private replace(index: number, text: string): void {
    const target = this.blocks[index];
    const newLines = text === '' ? [] : text.split('\n');
    const padBefore =
      target.start > 0 && this.lines[target.start - 1].trim() !== '' && text !== '' ? [''] : [];
    const padAfter =
      target.end < this.lines.length && this.lines[target.end].trim() !== '' && text !== '' ? [''] : [];
    const inserted = [...padBefore, ...newLines, ...padAfter];
    this.lines.splice(target.start, target.end - target.start, ...inserted);
    let delta = inserted.length - (target.end - target.start);
    target.start += padBefore.length;
    // A removed block leaves one blank line between its neighbours, not two.
    const blank = (at: number): boolean => at >= this.lines.length || this.lines[at].trim() === '';
    if (newLines.length === 0 && target.start > 0 && blank(target.start - 1) && blank(target.start)) {
      this.lines.splice(target.start - 1, 1);
      target.start -= 1;
      delta -= 1;
    }
    target.end = target.start + newLines.length;
    for (const later of this.blocks.slice(index + 1)) {
      later.start += delta;
      later.end += delta;
    }
    this.onChange?.(this.source);
  }

  private blockEdited(index: number): void {
    this.replace(index, markdownOf(readBlock(this.blocks[index].element)));
  }

  /** Show `block` as block `index` and put the caret `offset` characters into it, or into the cell `at` of a table. */
  private show(
    index: number,
    block: MarkdownBlock,
    offset: number,
    at?: { row: number; column: number },
  ): void {
    const target = this.blocks[index];
    const fresh = this.render(block);
    target.element.replaceWith(fresh);
    target.element = fresh;
    target.block = block;
    const editable = at
      ? cellOfTable(fresh, at)
      : fresh.contentEditable === 'true'
        ? fresh
        : fresh.querySelector<HTMLElement>('[contenteditable="true"]');
    if (editable) {
      this.cell = editable.closest('th, td');
      editable.focus();
      placeCaret(editable, offset);
    }
  }

  private onInput(event: Event): void {
    const index = this.indexOf(event.target);
    if (index < 0 || this.readOnly) {
      return;
    }
    // A ticked checkbox sends a plain `input` event, not an InputEvent.
    const input = event instanceof InputEvent ? event : null;
    if (input?.isComposing || !this.convertTyped(index)) {
      if (!input?.isComposing) {
        this.tidyList(index, input?.inputType ?? '');
      }
      this.blockEdited(index);
    }
  }

  /**
   * Turn paragraph `index` into a heading, list or quote when it now starts
   * with the Markdown for one (`# `, `- `, `1. `, `> `: see `typedBlock`),
   * dropping the marker and keeping the caret where it was in the text.
   * True when it did.
   */
  private convertTyped(index: number): boolean {
    const element = this.blocks[index].element;
    if (element.tagName !== 'P') {
      return false;
    }
    const typed = typedBlock(readBlock(element));
    if (!typed) {
      return false;
    }
    const range = selectionRange();
    let caret = 0;
    if (range && element.contains(range.startContainer)) {
      const before = document.createRange();
      before.selectNodeContents(element);
      before.setEnd(range.startContainer, range.startOffset);
      caret = before.toString().length;
    }
    delete element.dataset.placeholder;
    this.replace(index, blockToMarkdown(typed.block));
    this.show(index, typed.block, Math.max(0, caret - typed.marker));
    this.onFocusBlock?.(typed.block);
    return true;
  }

  private onKeyDown(event: KeyboardEvent): void {
    const index = this.indexOf(event.target);
    const range = selectionRange();
    if (index < 0 || !range || this.readOnly || event.isComposing) {
      return;
    }
    const element = this.blocks[index].element;
    if (event.altKey && event.shiftKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault();
      this.act(index, event.key === 'ArrowUp' ? 'up' : 'down');
    } else if (taskKey(event, element)) {
      event.preventDefault();
      this.blockEdited(index);
    } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && element.tagName === 'TABLE') {
      event.preventDefault();
      this.editTable('rowBelow');
    } else if (event.key === 'Enter' && !event.shiftKey) {
      if (this.takeConfirmingEnter()) {
        // The Enter that confirmed a conversion ends it; it must not also start a new paragraph.
        event.preventDefault();
        return;
      }
      this.onEnter(event, index, element, range);
    } else if (event.key === 'Backspace' && (element.tagName === 'P' || element.tagName in HEADING_LEVEL)) {
      this.onBackspace(event, index, element, range);
    }
  }

  /**
   * True once for the Enter that confirms a conversion when the browser sends it
   * after `compositionend` (see `CONFIRMING_ENTER_MS`). Every Enter clears the
   * window, so at most one Enter is taken this way.
   */
  private takeConfirmingEnter(): boolean {
    const confirming = performance.now() - this.compositionEndedAt < CONFIRMING_ENTER_MS;
    this.compositionEndedAt = Number.NEGATIVE_INFINITY;
    return confirming;
  }

  private onEnter(event: KeyboardEvent, index: number, element: HTMLElement, range: Range): void {
    const tag = element.tagName;
    if (tag === 'PRE') {
      event.preventDefault();
      insertText(range, '\n');
      this.blockEdited(index);
    } else if (tag === 'TABLE') {
      event.preventDefault();
    } else if (tag === 'P' && typedCodeFence(readBlock(element))) {
      // A paragraph of just ``` (or ```js …): Enter opens a code block there.
      event.preventDefault();
      const code = typedCodeFence(readBlock(element)) as MarkdownBlock;
      this.replace(index, blockToMarkdown(code));
      this.show(index, code, 0);
      this.onFocusBlock?.(code);
    } else if (tag === 'P' || tag in HEADING_LEVEL) {
      // Enter starts a new paragraph; Shift+Enter (browser default) breaks the line.
      event.preventDefault();
      const [before, after] = splitAtCaret(element, range);
      const current = readBlock(element);
      const head: MarkdownBlock =
        current.type === 'heading'
          ? { ...current, children: before }
          : { type: 'paragraph', children: before };
      const tail: MarkdownBlock = { type: 'paragraph', children: after };
      this.replace(index, markdownOf(head));
      this.show(index, head, 0);
      const at = this.blocks[index].end;
      this.blocks.splice(index + 1, 0, this.makeBlock(tail, at, at));
      this.blocks[index].row.after(this.blocks[index + 1].row);
      this.replace(index + 1, markdownOf(tail));
      this.show(index + 1, tail, 0);
    }
  }

  private onBackspace(event: KeyboardEvent, index: number, element: HTMLElement, range: Range): void {
    const previous = this.blocks[index - 1];
    if (
      !previous ||
      !caretAtStart(element, range) ||
      !['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6'].includes(previous.element.tagName)
    ) {
      return;
    }
    // Join this block onto the end of the one before it.
    event.preventDefault();
    const into = readBlock(previous.element);
    const from = readBlock(element);
    if (
      (into.type !== 'paragraph' && into.type !== 'heading') ||
      (from.type !== 'paragraph' && from.type !== 'heading')
    ) {
      return;
    }
    const offset = previous.element.textContent?.length ?? 0;
    const merged: MarkdownBlock = { ...into, children: [...into.children, ...from.children] };
    this.replace(index, '');
    this.blocks.splice(index, 1)[0].row.remove();
    this.replace(index - 1, markdownOf(merged));
    this.show(index - 1, merged, offset);
  }

  private onPaste(event: ClipboardEvent): void {
    event.preventDefault();
    const index = this.indexOf(event.target);
    const range = selectionRange();
    if (index < 0 || !range || this.readOnly) {
      return;
    }
    insertText(range, event.clipboardData?.getData('text/plain') ?? '');
    this.blockEdited(index);
  }
}
