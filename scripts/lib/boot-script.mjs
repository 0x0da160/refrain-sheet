// SPDX-License-Identifier: MIT
// Bundles src/boot.ts into a script of its own and puts it in the page's head,
// without `defer`: the browser draws nothing before it has run, so the first
// frame already has the person's theme. Vite would join it with src/main.ts,
// which takes a moment to start, and an inline script would need the
// Content-Security-Policy to allow one.
//
// The dev server goes without it: there the first frame has the system's theme.

import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { build } from 'vite';

/** Where the script's tag goes in index.html. */
const BEFORE = '<title>';

/**
 * @param {string} root the repository
 * @returns {Promise<string>} src/boot.ts as one classic script
 */
async function bundleBoot(root) {
  const result = await build({
    root,
    configFile: false,
    publicDir: false,
    logLevel: 'warn',
    build: {
      write: false,
      target: 'es2020',
      modulePreload: false,
      rolldownOptions: {
        input: join(root, 'src/boot.ts'),
        output: { format: 'iife', codeSplitting: false },
      },
    },
  });
  const outputs = [result].flat().flatMap((one) => ('output' in one ? one.output : []));
  const chunk = outputs.find((file) => file.type === 'chunk');
  if (outputs.length !== 1 || !chunk) {
    throw new Error(`boot-script: expected src/boot.ts to be one script, got ${outputs.length} files`);
  }
  return chunk.code;
}

/**
 * @param {string} root the repository
 * @returns {import('vite').Plugin}
 */
export function bootScript(root) {
  let code = '';
  let base = './';
  const fileName = () =>
    `assets/boot-${createHash('sha256').update(code).digest('base64url').slice(0, 8)}.js`;
  return {
    name: 'boot-script',
    apply: 'build',
    configResolved(config) {
      base = config.base;
    },
    async buildStart() {
      code = await bundleBoot(root);
    },
    transformIndexHtml(html) {
      if (!html.includes(BEFORE)) {
        throw new Error(`boot-script: index.html has no ${BEFORE} to put the script before`);
      }
      return html.replace(BEFORE, `<script src="${base}${fileName()}"></script>\n    ${BEFORE}`);
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: fileName(), source: code });
    },
  };
}
