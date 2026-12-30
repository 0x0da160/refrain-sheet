// SPDX-License-Identifier: MIT
/**
 * What the JSON, YAML and text worksheets' editor draws under its text: the
 * text again, with a line number before each line and a band on the caret's
 * line, coloured by its language (`src/core/source/data-syntax.ts`,
 * `src/core/source/code-syntax.ts`), and for JSON and YAML the bracket beside
 * the caret and its partner, and a wavy line under the syntax error. The
 * textarea above it (`SourceEditor`) keeps doing all the typing, selecting,
 * IME composition and undo; its own text is transparent, so what the reader
 * sees is this layer.
 *
 * Both lay the text out the same way (the same font, padding and wrapping;
 * see `source-code.css`), and both sit in one scrolling box, so they never
 * drift apart while scrolling. One element per line, in blocks that are laid
 * out only near the view (`./line-blocks.ts`); an edit rebuilds only
 * the lines it changed (and those whose syntax state it changed), and a
 * caret move only the lines whose marks moved. Text is only ever set as
 * text (`textContent`).
 */
import { tokenizeCodeLine, type CodeLanguage } from '../../core/source/code-syntax';
import {
  matchBracket,
  START_STATE,
  tokenizeDataLine,
  type DataBracket,
  type DataLanguage,
  type DataLineState,
  type DataLineTokens,
  type DataToken,
} from '../../core/source/data-syntax';
import { el } from '../dom';
import { LineBlocks } from './line-blocks';

/** Past this many characters the text is not coloured: the layer shows it plain, with its line numbers. */
export const MAX_COLORED_SOURCE = 256 * 1024;

/** Past this many tokens a line is not coloured: a caret move draws the whole line again, a span for each. */
export const MAX_COLORED_TOKENS = 20_000;

/** A span of a line to mark, and the class that marks it. */
interface LineMark {
  readonly from: number;
  readonly to: number;
  readonly className: string;
}

/** The class of each kind of token (colours in `source-code.css`). */
const TOKEN_CLASS: Record<DataToken['kind'], string> = {
  key: 'syn-key',
  string: 'syn-string',
  number: 'syn-number',
  literal: 'syn-literal',
  punct: 'syn-punct',
  comment: 'syn-comment',
  anchor: 'syn-anchor',
  tag: 'syn-anchor',
  marker: 'syn-marker',
  plain: 'syn-plain',
  keyword: 'syn-key',
  variable: 'syn-anchor',
  alert: 'syn-alert',
};

/** The languages the layer colours; null draws the text without colours. */
export type SourceLanguage = DataLanguage | CodeLanguage | null;

function tokenizeLine(language: SourceLanguage, line: string, state: DataLineState): DataLineTokens {
  if (language === null) {
    return { tokens: [], state };
  }
  return language === 'json' || language === 'yaml'
    ? tokenizeDataLine(language, line, state)
    : tokenizeCodeLine(language, line, state);
}

export class SourceCodeLayer {
  readonly element: HTMLElement;
  private readonly blocks: LineBlocks;
  /** The text the lines show now. */
  private text = '';
  private lines: string[] = [];
  /** The state each line leaves for the next (see `tokenizeDataLine`). */
  private states: DataLineState[] = [];
  private tokens: (readonly DataToken[])[] = [];
  private elements: HTMLElement[] = [];
  /** Where each line starts in the text. */
  private starts: number[] = [];
  private colored = true;
  /** Every bracket in the text, rebuilt lazily after an edit. */
  private brackets: DataBracket[] | null = null;
  private caret = 0;
  private currentLine = -1;
  private bracketPair: { at: number; partner: number } | null = null;
  private problem: number | null = null;
  /** Lines that carry a mark now (bracket or error), so a change re-renders the old ones too. */
  private marked = new Set<number>();

  constructor(private language: SourceLanguage) {
    this.element = el('div', { className: 'source-code-layer', attrs: { 'aria-hidden': 'true' } });
    this.blocks = new LineBlocks(this.element);
  }

  /** Colour the text by `language` from the next `update` on. Returns whether that draws every line anew. */
  setLanguage(language: SourceLanguage): boolean {
    if (language === this.language) {
      return false;
    }
    this.language = language;
    this.forget();
    return true;
  }

  /** Have the next `update` draw every line anew. */
  private forget(): void {
    this.lines = [];
    this.elements = [];
    this.blocks.clear();
  }

  /** The text shown now. */
  get shownText(): string {
    return this.text;
  }

  /** How many lines the text has. */
  get lineCount(): number {
    return this.lines.length;
  }

  /** The element of line `index` (0-based), for scrolling to it. */
  lineElement(index: number): HTMLElement | undefined {
    return this.elements[index];
  }

  /** The 0-based line that holds `offset`. */
  lineOf(offset: number): number {
    let low = 0;
    let high = this.starts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (this.starts[mid] <= offset) {
        low = mid;
      } else {
        high = mid - 1;
      }
    }
    return low;
  }

  /** How far (px) the top of line `index` is from the top of the layer. */
  lineTop(index: number): number {
    const line = this.elements[index];
    return line ? line.getBoundingClientRect().top - this.element.getBoundingClientRect().top : 0;
  }

  /** Where line `index` starts in the text. */
  lineStart(index: number): number {
    return this.starts[Math.max(0, Math.min(index, this.starts.length - 1))] ?? 0;
  }

  /** The line drawn at `y` pixels from the top of the layer. */
  lineAtY(y: number): number {
    let low = 0;
    let high = this.elements.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (this.lineTop(mid) <= y) {
        low = mid;
      } else {
        high = mid - 1;
      }
    }
    return low;
  }

  /**
   * Show `text`, rebuilding only the lines that changed: those between the
   * unchanged lines at its top and bottom, and below them any whose syntax
   * state changed (a quote or block scalar opened or closed above).
   */
  update(text: string): void {
    if (text === this.text && this.elements.length > 0) {
      return;
    }
    const colored = text.length <= MAX_COLORED_SOURCE;
    if (colored !== this.colored) {
      // Colours on or off: every line is drawn anew.
      this.colored = colored;
      this.forget();
    }
    const next = text.split('\n');
    const prev = this.lines;
    const max = Math.min(prev.length, next.length);
    let top = 0;
    while (top < max && prev[top] === next[top]) {
      top += 1;
    }
    let bottom = 0;
    while (bottom < max - top && prev[prev.length - 1 - bottom] === next[next.length - 1 - bottom]) {
      bottom += 1;
    }
    const shift = next.length - prev.length;
    const states = this.states.slice(0, top);
    const tokens = this.tokens.slice(0, top);
    let state = top > 0 ? this.states[top - 1] : START_STATE;
    let i = top;
    for (; i < next.length; i += 1) {
      const old = i - shift;
      if (i >= next.length - bottom) {
        // An unchanged line below the edit: done once it starts in the state it started in before.
        const oldStart = old > 0 ? this.states[old - 1] : START_STATE;
        if (oldStart === state) {
          break;
        }
      }
      const result = this.colored
        ? tokenizeLine(this.language, next[i], state)
        : { tokens: [] as readonly DataToken[], state };
      tokens.push(result.tokens);
      states.push(result.state);
      state = result.state;
    }
    const rebuiltTo = i;
    for (; i < next.length; i += 1) {
      tokens.push(this.tokens[i - shift]);
      states.push(this.states[i - shift]);
    }
    const oldRebuiltTo = rebuiltTo - shift;
    // An error below the edit moves with the text until the next check places it again.
    const editStart = this.starts[top] ?? 0;
    if (this.problem !== null && this.problem >= editStart) {
      this.problem = Math.max(editStart, this.problem + text.length - this.text.length);
    }
    this.bracketPair = null;
    const marked = [...this.marked].flatMap((line) =>
      line < top ? [line] : line >= oldRebuiltTo ? [line + shift] : [],
    );
    const fresh: HTMLElement[] = [];
    this.lines = next;
    this.tokens = tokens;
    this.states = states;
    this.text = text;
    this.brackets = null;
    this.starts = [];
    let at = 0;
    for (const line of next) {
      this.starts.push(at);
      at += line.length + 1;
    }
    // The band goes where `placeMarks` puts it, once the lines are in place.
    this.elements[this.currentLine]?.classList.remove('is-current');
    this.currentLine = -1;
    for (let j = top; j < rebuiltTo; j += 1) {
      fresh.push(this.renderLine(j));
    }
    this.elements = [...this.elements.slice(0, top), ...fresh, ...this.elements.slice(oldRebuiltTo)];
    this.blocks.replace(top, oldRebuiltTo, fresh, this.elements, next);
    // Marks were on lines that may have moved or gone: place them again.
    this.marked = new Set(marked);
    this.placeMarks();
  }

  /** Put the caret at `offset`: its line gets the band, and a bracket beside it is paired. */
  setCaret(offset: number): void {
    this.caret = offset;
    this.placeMarks();
  }

  /** Mark the syntax error at `offset`, or none (null). */
  setProblem(offset: number | null): void {
    if (offset === this.problem) {
      return;
    }
    this.problem = offset;
    this.placeMarks();
  }

  /** Every bracket the tokens hold, by offset. */
  private allBrackets(): DataBracket[] {
    if (this.brackets === null) {
      const found: DataBracket[] = [];
      this.tokens.forEach((line, i) => {
        for (const token of line) {
          const char = this.lines[i][token.from];
          if (token.kind === 'punct' && token.to - token.from === 1 && '{}[]'.includes(char)) {
            found.push({ offset: this.starts[i] + token.from, char: char as DataBracket['char'] });
          }
        }
      });
      this.brackets = found;
    }
    return this.brackets;
  }

  /** Bring the band, the bracket pair and the error mark to where they belong now. */
  private placeMarks(): void {
    const line = this.lineOf(Math.min(this.caret, this.text.length));
    if (line !== this.currentLine) {
      this.elements[this.currentLine]?.classList.remove('is-current');
      this.elements[line]?.classList.add('is-current');
      this.currentLine = line;
    }
    this.bracketPair = this.colored ? matchBracket(this.allBrackets(), this.caret) : null;
    const wanted = new Set<number>();
    if (this.bracketPair) {
      wanted.add(this.lineOf(this.bracketPair.at));
      wanted.add(this.lineOf(this.bracketPair.partner));
    }
    const problemLine = this.problem === null ? -1 : this.lineOf(Math.min(this.problem, this.text.length));
    if (problemLine >= 0) {
      wanted.add(problemLine);
    }
    for (const index of new Set([...this.marked, ...wanted])) {
      const element = this.elements[index];
      if (element) {
        this.fillLine(element, index);
        element.classList.toggle('has-problem', index === problemLine);
      }
    }
    this.marked = wanted;
  }

  /** The marks that fall on line `index`. */
  private marksOn(index: number): LineMark[] {
    const start = this.starts[index];
    const length = this.lines[index].length;
    const marks: LineMark[] = [];
    if (this.bracketPair) {
      for (const offset of [this.bracketPair.at, this.bracketPair.partner]) {
        if (offset >= start && offset < start + length) {
          marks.push({ from: offset - start, to: offset - start + 1, className: 'code-bracket' });
        }
      }
    }
    if (this.problem !== null) {
      const at = Math.min(this.problem, this.text.length) - start;
      if (at >= 0 && at <= length && this.lineOf(Math.min(this.problem, this.text.length)) === index) {
        // Underline the token the error is on, or one character; at the line's end, the last one.
        const token = this.tokens[index].find((t) => t.from <= at && at < t.to);
        const from = token ? token.from : Math.max(0, Math.min(at, length - 1));
        const to = token ? token.to : Math.min(length, from + 1);
        if (to > from) {
          marks.push({ from, to, className: 'code-problem' });
        }
      }
    }
    return marks;
  }

  /** A line: its number (drawn by CSS) beside its text, which `fillLine` fills. */
  private renderLine(index: number): HTMLElement {
    const element = el('div', { className: 'source-code-line' }, [
      el('span', { className: 'source-code-text' }),
    ]);
    this.fillLine(element, index);
    return element;
  }

  /** Lay line `index` out as coloured spans, with its marks. */
  private fillLine(element: HTMLElement, index: number): void {
    const line = this.lines[index];
    const tokens = this.tokens[index].length > MAX_COLORED_TOKENS ? [] : this.tokens[index];
    const marks = this.marksOn(index);
    // Cut the line where any token or mark starts or ends, then give each piece its classes.
    const cuts = new Set<number>([0, line.length]);
    for (const piece of [...tokens, ...marks]) {
      cuts.add(piece.from);
      cuts.add(piece.to);
    }
    const points = [...cuts].filter((n) => n >= 0 && n <= line.length).sort((a, b) => a - b);
    const children: Node[] = [];
    let next = 0; // the first token that ends after `from`: tokens and points are both in order
    for (let i = 0; i + 1 < points.length; i += 1) {
      const from = points[i];
      const to = points[i + 1];
      while (next < tokens.length && tokens[next].to <= from) {
        next += 1;
      }
      const token = next < tokens.length && tokens[next].from <= from ? tokens[next] : undefined;
      const classes = [
        ...(token ? [TOKEN_CLASS[token.kind]] : []),
        ...marks.filter((m) => m.from <= from && to <= m.to).map((m) => m.className),
      ];
      const text = line.slice(from, to);
      children.push(
        classes.length > 0
          ? el('span', { className: classes.join(' '), text })
          : document.createTextNode(text),
      );
    }
    (element.firstElementChild ?? element).replaceChildren(...children);
  }
}
