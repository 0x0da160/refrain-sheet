// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  getMarkdownLineSpacing,
  getMarkdownTableView,
  getMarkdownTextWidth,
  getMarkdownTheme,
  getMarkdownThemeId,
  setMarkdownLineSpacing,
  setMarkdownTableView,
  setMarkdownTextWidth,
  setMarkdownThemeId,
} from '../../src/app/markdown-theme';
import { builtInMarkdownTheme, MARKDOWN_MEASURE } from '../../src/core/markdown/theme';

const CHOSEN = 'refrain-csv-html.markdownTheme';
const WIDTH = 'refrain-csv-html.markdownTextWidth';
const SPACING = 'refrain-csv-html.markdownLineSpacing';

beforeEach(() => {
  localStorage.clear();
});

describe('the chosen Markdown theme', () => {
  it('is the standard theme until one is chosen, and the standard one is stored as no choice', () => {
    expect(getMarkdownThemeId()).toBe('standard');
    setMarkdownThemeId('docs');
    expect(localStorage.getItem(CHOSEN)).toBe('docs');
    expect(getMarkdownTheme()).toEqual({ id: 'docs', settings: builtInMarkdownTheme('docs') });
    setMarkdownThemeId('standard');
    expect(localStorage.getItem(CHOSEN)).toBeNull();
  });

  it('keeps the text width and how tables are shown apart from the theme, their usual ones as no choice', () => {
    expect([getMarkdownTextWidth(), getMarkdownTableView()]).toEqual(['standard', 'fit']);
    setMarkdownTextWidth('wide');
    setMarkdownTableView('scroll');
    setMarkdownThemeId('docs');
    expect([getMarkdownTextWidth(), getMarkdownTableView()]).toEqual(['wide', 'scroll']);
    setMarkdownTextWidth(52.5);
    expect(getMarkdownTextWidth()).toBe(52.5);
    setMarkdownThemeId('standard');
    setMarkdownTextWidth('standard');
    setMarkdownTableView('fit');
    expect(localStorage.length).toBe(0);
  });

  it('reads a stored width it cannot use as the standard one, and one out of range as the nearest', () => {
    localStorage.setItem(WIDTH, 'huge');
    expect(getMarkdownTextWidth()).toBe('standard');
    localStorage.setItem(WIDTH, '9999');
    expect(getMarkdownTextWidth()).toBe(MARKDOWN_MEASURE.max);
  });

  it('keeps the line spacing apart from the theme, and the standard one as no choice', () => {
    expect(getMarkdownLineSpacing()).toBe('standard');
    setMarkdownLineSpacing('wide');
    setMarkdownThemeId('docs');
    expect(getMarkdownLineSpacing()).toBe('wide');
    setMarkdownLineSpacing('standard');
    expect(localStorage.getItem(SPACING)).toBeNull();
    localStorage.setItem(SPACING, 'huge');
    expect(getMarkdownLineSpacing()).toBe('standard');
  });

  it('moves a theme of an earlier release to the theme that took its place', () => {
    for (const [old, now] of [
      ['reading', 'standard'],
      ['paper', 'book'],
      ['dark', 'standard'],
      ['contrast', 'contrast'],
      ['nonsense', 'standard'],
      // A theme of the user's own, from a release that could make them.
      ['user-a1', 'standard'],
    ]) {
      localStorage.setItem(CHOSEN, old);
      expect(getMarkdownThemeId(), old).toBe(now);
    }
  });
});
