// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Find & Replace in a Markdown sheet's formatted view (見たまま): the view stays
 * as it is, the text it shows is what is searched, marked and replaced, and
 * the Markdown around that text is left alone. jsdom has neither the CSS
 * Custom Highlight API nor layout, so both are stood in for here.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Grid } from '../../../src/ui/grid';
import { FindBar } from '../../../src/ui/find/bar';
import { formattedSheet, selectIn, type MarkdownSheet } from '../../support/markdown-sheet';

/** What each highlight paints, by the names `find-bar.css` styles. */
const highlights = new Map<string, Set<Range>>();

beforeEach(() => {
  vi.useFakeTimers();
  highlights.clear();
  vi.stubGlobal('CSS', { highlights });
  vi.stubGlobal(
    'Highlight',
    class extends Set<Range> {
      priority = 0;
      constructor(...ranges: Range[]) {
        super(ranges);
      }
    },
  );
  Range.prototype.getBoundingClientRect = () => new DOMRect();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (Range.prototype as { getBoundingClientRect?: unknown }).getBoundingClientRect;
  document.body.textContent = '';
});

interface Finding extends MarkdownSheet {
  bar: FindBar;
  type(text: string, field?: 'find' | 'replace'): void;
  press(button: string): void;
  count(): string;
  source(): string;
}

/** A formatted Markdown sheet of `text` with the find panel open over it, looking for `query`. */
async function finding(text: string, query: string): Promise<Finding> {
  const sheet = await formattedSheet(text);
  const grid = { reveal: vi.fn(), setFindHighlight: vi.fn(), refresh: vi.fn() } as unknown as Grid;
  const bar = new FindBar(sheet.state, sheet.commands, grid, [sheet.view]);
  sheet.state.subscribe((event) => {
    if (event !== 'view') {
      sheet.view.refresh();
      bar.refresh();
    }
  });
  document.body.append(bar.element);
  const finding: Finding = {
    ...sheet,
    bar,
    type(value, field = 'find') {
      const input = bar.element.querySelector<HTMLInputElement>(`.${field}-input`)!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
      vi.advanceTimersByTime(200);
    },
    press(button) {
      bar.element.querySelector<HTMLButtonElement>(`.${button}`)!.click();
      vi.advanceTimersByTime(200);
    },
    count: () => bar.element.querySelector('.find-count')!.textContent,
    source: () => sheet.workbook.sheetById(sheet.notes.id)!.markdownText!,
  };
  bar.open(false);
  finding.type(query);
  return finding;
}

/** The text painted in `name`, one entry for each match. */
function painted(name: 'markdown-find' | 'markdown-find-current'): string[] {
  return [...(highlights.get(name) ?? [])].map(String);
}

/** The block of the page the current match is painted in. */
function currentBlock(): string | undefined {
  const [range] = highlights.get('markdown-find-current') ?? [];
  return range?.startContainer.parentElement?.closest('h1, h2, p, li, td, th, pre')?.textContent;
}

describe('Find in the formatted view', () => {
  it('stays in the formatted view, and marks the matches there without touching the document', async () => {
    const { view, bar, count } = await finding('# Plan one\n\nPlan **two**', 'plan');
    const before = view.element.querySelector('.markdown-visual')!.innerHTML;
    expect(view.formatted()).toBe(true);
    expect(count()).toMatch(/^2 matches/);
    expect(painted('markdown-find')).toEqual(['Plan', 'Plan']);

    bar.next(1);
    expect(currentBlock()).toBe('Plan one');
    bar.next(1);
    expect(currentBlock()).toBe('Plan two');
    bar.next(1);
    expect(currentBlock()).toBe('Plan one');
    bar.next(-1);
    expect(currentBlock()).toBe('Plan two');
    expect(view.formatted()).toBe(true);
    expect(view.element.querySelector('.markdown-visual')!.innerHTML).toBe(before);

    bar.close();
    expect(view.formatted()).toBe(true);
    expect(highlights.size).toBe(0);
  });

  it('finds what is shown: text across a mark, but no markup and no link address', async () => {
    const { type, count } = await finding(
      'Some **bold** text, [a link](https://example.com/bold)',
      'bold text',
    );
    expect(count()).toMatch(/^1 matches/);
    expect(painted('markdown-find')).toEqual(['bold text']);
    type('**');
    expect(count()).toBe('No matches');
    type('example');
    expect(count()).toBe('No matches');
  });

  it('finds text in lists, quotes, tables, code and the frontmatter, which opens to show it', async () => {
    const { view, bar, type } = await finding(
      '---\ntitle: word 0\n---\n- word 1\n- x\n  - word 2\n\n> word 3\n\n| word 4 | x |\n| --- | --- |\n| x | word 5 |\n\n```\nword 6\n```',
      'word',
    );
    expect(painted('markdown-find')).toHaveLength(7);
    type('word \\d');
    bar.element.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1].click();
    vi.advanceTimersByTime(200);
    expect(painted('markdown-find')).toEqual([0, 1, 2, 3, 4, 5, 6].map((n) => `word ${n}`));

    const frontmatter = view.element.querySelector('details')!;
    expect(frontmatter.open).toBe(false);
    bar.next(1);
    expect(painted('markdown-find-current')).toEqual(['word 0']);
    expect(frontmatter.open).toBe(true);
  });

  it('goes on from where the caret was left', async () => {
    const { view, bar } = await finding('one x\n\ntwo x\n\nthree x', 'x');
    const [, , third] = view.element.querySelectorAll<HTMLElement>('.markdown-visual p');
    selectIn(third);
    document.dispatchEvent(new Event('selectionchange'));
    bar.next(1);
    expect(currentBlock()).toBe('three x');
    bar.next(-1);
    expect(currentBlock()).toBe('two x');
  });

  it('goes on from a click made just before Find took the keyboard, whose selectionchange is still to come', async () => {
    const { view, bar } = await finding('one x\n\ntwo x\n\nthree x', 'x');
    const [, , third] = view.element.querySelectorAll<HTMLElement>('.markdown-visual p');
    selectIn(third);
    third.dispatchEvent(
      new FocusEvent('focusout', { bubbles: true, relatedTarget: bar.element.querySelector('input') }),
    );
    bar.next(1);
    expect(currentBlock()).toBe('three x');
  });

  it('moves to the view the reader switches to while Find is open, and searches what that one shows', async () => {
    const { view, bar, commands, count } = await finding('**a** and a', '*');
    expect(count()).toBe('No matches');
    await commands.run('markdown.source');
    vi.advanceTimersByTime(200);
    expect(count()).toMatch(/^4 matches/);
    bar.next(1);
    expect(view.editor.textarea.selectionStart).toBe(0);
    expect(view.editor.textarea.selectionEnd).toBe(1);

    await commands.run('markdown.formatted');
    vi.advanceTimersByTime(200);
    expect(count()).toBe('No matches');
    // The reader's own choice stays when Find closes.
    bar.close();
    expect(view.formatted()).toBe(true);
  });

  it('lists every match in its line as shown, numbered, and goes to the one picked', async () => {
    const { bar, press } = await finding('# Plan\n\nThe **big** plan', 'plan');
    press('find-all');
    const rows = [...bar.element.querySelectorAll<HTMLElement>('.find-results li')];
    expect(rows).toHaveLength(2);
    expect(rows[1].textContent).toContain('The big plan');
    expect(rows[1].textContent).toContain('2');
    expect(rows[1].textContent).not.toContain(':');
    (rows[1].querySelector('button') ?? rows[1]).click();
    expect(currentBlock()).toBe('The big plan');
  });

  it('marks nothing past 2,000 matches but the current one', async () => {
    const { bar } = await finding('a '.repeat(2001).trim(), 'a');
    expect(painted('markdown-find')).toEqual([]);
    bar.next(1);
    expect(painted('markdown-find-current')).toEqual(['a']);
  });

  it('still goes to a match in a browser that cannot paint highlights', async () => {
    vi.stubGlobal('CSS', {});
    const { bar, count } = await finding('one\n\ntwo', 'two');
    bar.next(1);
    expect(count()).toContain('1 of 1');
    expect(painted('markdown-find-current')).toEqual([]);
  });
});

describe('Leaving Find in the formatted view', () => {
  /** The bar gives the keyboard back when it closes; here the block takes it. */
  function giveKeyboard(view: MarkdownSheet['view'], bar: FindBar): void {
    const [block] = view.element.querySelectorAll<HTMLElement>('.markdown-visual-block');
    block.tabIndex = 0;
    block.focus();
    bar.close();
  }

  it('selects the match last shown, so typing or Bold acts on it', async () => {
    const { view, bar } = await finding('one\n\ntwo words', 'words');
    bar.next(1);
    giveKeyboard(view, bar);
    expect(document.getSelection()!.toString()).toBe('words');
  });

  it('puts the caret back when no match was gone to', async () => {
    const { view, bar } = await finding('one\n\ntwo words', 'nothing');
    selectIn(view.element.querySelectorAll<HTMLElement>('.markdown-visual p')[1], 4);
    document.dispatchEvent(new Event('selectionchange'));
    document.getSelection()!.removeAllRanges();
    giveKeyboard(view, bar);
    const range = document.getSelection()!.getRangeAt(0);
    expect([range.startContainer.textContent, range.startOffset]).toEqual(['two words', 4]);
  });
});

describe('Replace in the formatted view', () => {
  it('changes the current match only, keeps the Markdown around it, and goes to the next', async () => {
    const { view, state, tab, bar, type, press, source } = await finding(
      '* one **old** thing\n* two old things\n\n[old](https://example.com/old)',
      'old',
    );
    type('new', 'replace');
    bar.next(1);
    press('find-replace');
    expect(source()).toBe('* one **new** thing\n* two old things\n\n[old](https://example.com/old)');
    expect(view.element.querySelector('.markdown-visual strong')!.textContent).toBe('new');
    expect(currentBlock()).toBe('two old things');

    press('find-replace');
    press('find-replace');
    expect(source()).toBe('* one **new** thing\n* two new things\n\n[new](https://example.com/old)');
    expect(view.formatted()).toBe(true);

    state.undo(tab);
    expect(source()).toBe('* one **new** thing\n* two new things\n\n[old](https://example.com/old)');
    expect(view.element.querySelector('.markdown-visual a')!.textContent).toBe('old');
  });

  it('goes on to the match right after one replaced by Markdown', async () => {
    const { type, bar, press, source } = await finding('a a a', 'a');
    type('**b**', 'replace');
    bar.next(1);
    press('find-replace');
    expect(source()).toBe('**b** a a');
    const [current] = highlights.get('markdown-find-current')!;
    expect(current.startContainer.textContent).toBe(' a a');
    expect(current.startOffset).toBe(1);
  });

  it('replaces nothing when the caret is on no match: it goes to the next one and says so', async () => {
    const { type, press, source, count } = await finding('one\n\ntwo', 'two');
    type('2', 'replace');
    press('find-replace');
    expect(source()).toBe('one\n\ntwo');
    expect(count()).toContain('1 of 1');
    press('find-replace');
    expect(source()).toBe('one\n\n2');
  });

  it('changes every match shown in one step with Replace All, and leaves addresses alone', async () => {
    const { state, tab, type, press, source } = await finding(
      '# old\n\n[old](https://example.com/old) and `old`\n\n| old | x |\n| --- | --- |\n| y | old |',
      'old',
    );
    const before = source();
    type('a|b', 'replace');
    press('find-replace-all');
    await vi.runAllTimersAsync();
    expect(source()).toBe(
      '# a|b\n\n[a|b](https://example.com/old) and `a|b`\n\n| a\\|b | x |\n| --- | --- |\n| y | a\\|b |',
    );
    state.undo(tab);
    expect(source()).toBe(before);
  });

  it('counts and replaces the same matches in every Markdown sheet of the workbook', async () => {
    const { bar, state, commands, tab, workbook, type, press, count, source } = await finding(
      '**old** one',
      'old',
    );
    const more = workbook.createMarkdownWorksheet('More');
    workbook.insertSheetAt(2, more);
    state.setActiveSheet(tab, more.id);
    await commands.commitCellEdit(tab, 0, 0, '[old](old.md)');
    const scope = bar.element.querySelector('select')!;
    scope.value = 'workbook';
    scope.dispatchEvent(new Event('change'));
    type('new', 'replace');
    vi.advanceTimersByTime(200);
    expect(count()).toMatch(/^2 matches in 2 cells across 2 sheets/);
    press('find-replace-all');
    await vi.runAllTimersAsync();
    expect(source()).toBe('**new** one');
    expect(workbook.sheetById(more.id)!.markdownText).toBe('[new](old.md)');
  });
});
