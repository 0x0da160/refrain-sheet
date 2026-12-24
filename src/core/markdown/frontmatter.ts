// SPDX-License-Identifier: MIT
/**
 * YAML frontmatter at the top of a Markdown document: a `---` line, the YAML,
 * and a closing `---` line, the form Jekyll, Hugo, Astro and Obsidian read.
 * It is metadata, not body text, so the parser leaves it out of the blocks
 * (`index.ts`), and the Markdown sheet shows it apart as a collapsed block
 * (`src/ui/markdown/render.ts`). The YAML is only ever read here, never rewritten:
 * the source keeps it exactly as the user wrote it.
 *
 * Only a block that starts on the document's first line counts, and only when
 * a second `---` line closes it. A document that opens with `---` and never
 * closes it has no frontmatter, and its `---` stays a horizontal rule, as it
 * always was.
 */

/** A frontmatter block at the top of a document. */
export interface MarkdownFrontmatter {
  /** The YAML between the two delimiter lines, as written (no delimiters, `\n` line endings). */
  readonly yaml: string;
  /** Where the body starts: the lines `[0, end)` are the frontmatter, both delimiters included. */
  readonly end: number;
}

/** A delimiter line: `---`, with spaces or tabs allowed after it. */
const DELIMITER_RE = /^---[ \t]*$/;

/**
 * The frontmatter block that starts `lines` (source lines, already split on
 * `\n`), or null when the document does not start with one.
 */
export function frontmatterOf(lines: readonly string[]): MarkdownFrontmatter | null {
  if (lines.length < 2 || !DELIMITER_RE.test(lines[0])) {
    return null;
  }
  const close = lines.findIndex((line, i) => i > 0 && DELIMITER_RE.test(line));
  return close < 0 ? null : { yaml: lines.slice(1, close).join('\n'), end: close + 1 };
}

/** {@link frontmatterOf} for a whole source string, whatever its line endings. */
export function readFrontmatter(source: string): MarkdownFrontmatter | null {
  return frontmatterOf(source.replace(/\r\n?/g, '\n').split('\n'));
}
