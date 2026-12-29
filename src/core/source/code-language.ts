// SPDX-License-Identifier: MIT
/**
 * The code, settings and log files that open as text, told apart by their
 * names' extensions. What each looks like is in `code-syntax.ts`.
 */
import type { CodeLanguage } from './code-syntax';

const EXTENSIONS: Readonly<Record<CodeLanguage, readonly string[]>> = {
  sql: ['.sql'],
  log: ['.log'],
  ini: ['.ini', '.cfg', '.conf', '.properties', '.env', '.reg'],
  toml: ['.toml'],
  python: ['.py', '.pyw'],
  javascript: ['.js', '.mjs', '.cjs', '.jsx'],
  typescript: ['.ts', '.mts', '.cts', '.tsx'],
  css: ['.css'],
  html: ['.html', '.htm', '.xml', '.xsl', '.xsd'],
  bash: ['.sh', '.bash', '.zsh'],
  powershell: ['.ps1', '.psm1', '.psd1'],
  batch: ['.bat', '.cmd'],
  vba: ['.bas', '.cls', '.frm', '.vbs', '.vb'],
  rust: ['.rs'],
  go: ['.go'],
};

const LANGUAGE_OF: ReadonlyMap<string, CodeLanguage> = new Map(
  (Object.keys(EXTENSIONS) as CodeLanguage[]).flatMap((language) =>
    EXTENSIONS[language].map((extension) => [extension, language] as const),
  ),
);

/** Every extension above, each with its dot. */
export const CODE_EXTENSIONS: readonly string[] = [...LANGUAGE_OF.keys()];

/** The language of a file with this name, or null when its extension names none. */
export function codeLanguageOf(name: string): CodeLanguage | null {
  const dot = name.lastIndexOf('.');
  return dot < 0 ? null : (LANGUAGE_OF.get(name.slice(dot).toLowerCase()) ?? null);
}
