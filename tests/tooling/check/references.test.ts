// SPDX-License-Identifier: MIT
// Guards the references gate (scripts/check/references.mjs): it reads comments
// in code, everything in other text files, and accepts only names that exist.
import { describe, expect, it } from 'vitest';
import { commentLines, missingReferences } from '../../../scripts/check/references.mjs';

const tracked = [
  'src/ui/grid/index.ts',
  'src/ui/grid/core.ts',
  'src/styles/grid.css',
  'scripts/check/eol.mjs',
];
const names = (file: string, source: string) => missingReferences(file, source, tracked).map((m) => m.name);

describe('commentLines', () => {
  it('keeps comments on their own line and drops code', () => {
    const source = ["import a from 'src/gone.ts'; // why", '/** one', ' * two */ const b = 1;', 'c();'].join(
      '\n',
    );
    expect(commentLines(source)).toEqual([' // why', '/** one', ' * two ', '']);
  });

  it('does not take a URL inside a string for a comment', () => {
    expect(commentLines("const u = 'https://example.com/src/gone.ts';")).toEqual(['']);
  });
});

describe('missingReferences', () => {
  it('reports a renamed file and its line', () => {
    expect(missingReferences('src/a.ts', '// ok\n// see `src/ui/grid.ts`', tracked)).toEqual([
      { line: 2, name: 'src/ui/grid.ts' },
    ]);
  });

  it('accepts files, directories and the tail of a path', () => {
    const source = '// `src/ui/grid/index.ts`, `src/ui/grid/`, `grid/core.ts`, core.ts and grid.css';
    expect(names('src/a.ts', source)).toEqual([]);
  });

  it('reports a bare source file name in a comment', () => {
    expect(names('src/a.css', '/* kept in step with grid.ts */')).toEqual(['grid.ts']);
  });

  it('leaves globs, placeholders and paths outside the repository alone', () => {
    const source = '// src/styles/*.css, src/<area>/x.ts, node_modules/src/a.ts, https://a.example/src/b.ts';
    expect(names('src/a.ts', source)).toEqual([]);
  });

  it('reads the whole of a workflow or a document', () => {
    expect(names('.github/workflows/ci.yml', 'run: node scripts/check/gone.mjs')).toEqual([
      'scripts/check/gone.mjs',
    ]);
  });
});
