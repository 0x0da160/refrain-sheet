// SPDX-License-Identifier: MIT
import { copyFileSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { asciiScript } from './scripts/lib/ascii-script.mjs';
import { bootScript } from './scripts/lib/boot-script.mjs';
import { assertBuildMode, buildCsp } from './scripts/lib/csp.mjs';
import { applyHostedPageMetadata } from './scripts/lib/hosted-page.mjs';
import { packedData } from './scripts/lib/packed-data.mjs';
import { releaseNotesScript, unreleasedCount } from './scripts/lib/release-notes.mjs';
import {
  APPLE_TOUCH_ICON_NAME,
  buildServiceWorkerSource,
  buildWebManifest,
  contentVersion,
  iconFileNames,
  MANIFEST_FILE,
  SERVICE_WORKER_FILE,
  selectPrecacheList,
} from './scripts/lib/pwa.mjs';
import { APP_HEADERS, HEADERS_FILE, headersFile } from './scripts/lib/site-headers.mjs';
import { testProjects } from './scripts/lib/test-projects.mjs';

/**
 * The build must work when dist/index.html is opened directly via file://.
 * ES module scripts are blocked by CORS on file:// in Chromium, so the bundle
 * is emitted as a single classic IIFE script and the injected tags are
 * rewritten to plain <script defer> / <link> without crossorigin attributes.
 *
 * Two build modes share everything below except their output directory and the
 * Content-Security-Policy injected into index.html (see scripts/lib/csp.mjs):
 *
 *   vite build                → offline, dist/        (file:// + release ZIP)
 *   vite build --mode hosted  → hosted,  dist-hosted/ (app.refrain-sheet.com)
 *   vite build --mode minimal → offline, dist-minimal/ (the CSV-only minimal
 *                               edition: src/app/edition.ts)
 *
 * The two policies are byte-identical today. The split exists so that a future
 * hosted-only CSP relaxation for the opt-in cloud sync described in
 * knowledge/operations/security-threat-model.md can never reach the offline artifact or the release ZIP.
 */
/** The favicon master; the build emits it as dist/favicon.svg (no copy is kept in the repo). */
const FAVICON_MASTER = 'design-system/foundations/icons/favicon.svg';

/** The brand's icon masters. The hosted build copies only the ones its manifest names. */
const BRAND_ICON_DIR = 'design-system/foundations/icons';
const BRAND_MANIFEST = `${BRAND_ICON_DIR}/site.webmanifest`;

/** Every file under `dir`, as forward-slashed paths relative to it, sorted. */
function listFiles(dir: string, sub = ''): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(join(dir, sub)).sort()) {
    const relative = sub ? `${sub}/${entry}` : entry;
    if (statSync(join(dir, relative)).isDirectory()) {
      out.push(...listFiles(dir, relative));
    } else {
      out.push(relative);
    }
  }
  return out;
}

/**
 * The hosted build's offline support (scripts/lib/pwa.mjs): the web app
 * manifest, its icons, the versioned service worker, and the response headers
 * (scripts/lib/site-headers.mjs). The worker is written
 * once the bundle is on disk, so its precache list and version describe the
 * files exactly as they are served. Enabled only for `vite build --mode hosted`;
 * the offline build keeps its single-file output and gets none of this.
 */
function hostedOfflinePlugin(enabled: boolean): Plugin {
  return {
    name: 'hosted-offline-support',
    transformIndexHtml(html) {
      if (!enabled) {
        return html;
      }
      if (!html.includes('</head>')) {
        throw new Error('index.html has no </head> to hold the hosted manifest links');
      }
      // The favicon link is root-absolute too, so a deep address finds it.
      return html
        .replace('href="./favicon.svg"', 'href="/favicon.svg"')
        .replace(
          '</head>',
          `    <link rel="manifest" href="/${MANIFEST_FILE}" />\n    <link rel="apple-touch-icon" href="/icons/${APPLE_TOUCH_ICON_NAME}" />\n  </head>`,
        );
    },
    writeBundle(options) {
      if (!enabled) {
        return;
      }
      const out = resolve(options.dir ?? 'dist-hosted');
      const master = JSON.parse(readFileSync(BRAND_MANIFEST, 'utf8'));
      mkdirSync(join(out, 'icons'), { recursive: true });
      for (const name of [...iconFileNames(master), APPLE_TOUCH_ICON_NAME]) {
        copyFileSync(join(BRAND_ICON_DIR, name), join(out, 'icons', name));
      }
      writeFileSync(join(out, MANIFEST_FILE), `${JSON.stringify(buildWebManifest(master), null, 2)}\n`);
      const precache = selectPrecacheList(listFiles(out));
      const version = contentVersion(
        precache.map((path) => ({ path, bytes: readFileSync(join(out, path)) })),
      );
      writeFileSync(join(out, SERVICE_WORKER_FILE), buildServiceWorkerSource({ version, precache }));
      writeFileSync(join(out, HEADERS_FILE), headersFile([['/*', APP_HEADERS]]));
    },
  };
}

export default defineConfig(({ command, mode }) => {
  // Vite's own defaults — 'development' for `vite dev`, 'production' for
  // `vite build` — both mean the offline policy. Only an explicit
  // `--mode hosted` selects the hosted one.
  const buildMode = assertBuildMode(mode === 'hosted' ? 'hosted' : 'offline');
  const csp = buildCsp(buildMode);
  // Only the hosted production build gets the service worker and the manifest.
  const hostedPwa = command === 'build' && buildMode === 'hosted';

  // Google Drive credentials reach the bundle only in the hosted build. The
  // offline build is hardcoded to empty strings whatever the environment
  // holds, so the release ZIP can never carry a credential or a code path that
  // would reach the network; scripts/check/dist.mjs asserts that mechanically.
  // These are public identifiers delivered as repository *variables*, never
  // secrets — see knowledge/operations/security-supply-chain.md.
  const hostedEnv = (name: string) => JSON.stringify(buildMode === 'hosted' ? (process.env[name] ?? '') : '');

  return {
    // The hosted site is served from its root, so its assets load from there at any
    // address, a deep link such as /settings/deep included. The offline file:// build
    // keeps relative paths, which is what lets it open from any folder.
    base: buildMode === 'hosted' ? '/' : './',
    // No public/ directory: the only static file (the favicon) comes from the
    // design-system master through the brand-favicon plugin below.
    publicDir: false,
    define: {
      // Lets the offline production build compile the Drive client out
      // entirely (see src/app/commands/index.ts). Only `vite build` in offline mode;
      // dev and Vitest keep it false so the Drive code stays testable.
      __OFFLINE_BUILD__: JSON.stringify(command === 'build' && buildMode === 'offline'),
      // The CSV-only minimal edition (src/app/edition.ts): offline policy,
      // its own output directory. Dev and Vitest keep the full edition.
      __MINIMAL_BUILD__: JSON.stringify(command === 'build' && mode === 'minimal'),
      // The hosted build's offline support (src/ui/shell/index.ts): the service
      // worker registration and the update notice. False everywhere else.
      __HOSTED_PWA__: JSON.stringify(hostedPwa),
      // How many changes this build has that no release has (src/app/version.ts).
      // Vitest shows the plain version, whatever CHANGELOG.md holds that day.
      __UNRELEASED_CHANGES__: JSON.stringify(process.env.VITEST ? 0 : unreleasedCount(import.meta.dirname)),
      __DRIVE_CLIENT_ID__: hostedEnv('VITE_GOOGLE_OAUTH_CLIENT_ID'),
      __DRIVE_API_KEY__: hostedEnv('VITE_GOOGLE_DRIVE_API_KEY'),
    },
    build: {
      outDir: buildMode === 'hosted' ? 'dist-hosted' : mode === 'minimal' ? 'dist-minimal' : 'dist',
      target: 'es2020',
      modulePreload: false,
      cssCodeSplit: false,
      rolldownOptions: {
        output: {
          format: 'iife' as const,
          // One classic script: IIFE output cannot be split into chunks.
          codeSplitting: false,
          entryFileNames: 'assets/[name]-[hash].js',
          assetFileNames: 'assets/[name]-[hash][extname]',
        },
      },
    },
    plugins: [
      packedData(import.meta.dirname),
      asciiScript(),
      bootScript(import.meta.dirname),
      // The CSV-only edition has no release notes to show (src/app/edition.ts).
      ...(mode === 'minimal' ? [] : [releaseNotesScript(import.meta.dirname)]),
      hostedOfflinePlugin(hostedPwa),
      {
        // The hosted page's search title and description (scripts/lib/hosted-page.mjs).
        // The offline and minimal builds keep index.html's own title and no description.
        name: 'hosted-page-metadata',
        transformIndexHtml(html: string) {
          return buildMode === 'hosted' ? applyHostedPageMetadata(html) : html;
        },
      },
      {
        name: 'brand-favicon',
        configureServer(server) {
          server.middlewares.use('/favicon.svg', (_req, res) => {
            res.setHeader('Content-Type', 'image/svg+xml');
            res.end(readFileSync(FAVICON_MASTER));
          });
        },
        generateBundle() {
          this.emitFile({ type: 'asset', fileName: 'favicon.svg', source: readFileSync(FAVICON_MASTER) });
        },
      },
      {
        name: 'csp-inject',
        enforce: 'post' as const,
        transformIndexHtml(html: string) {
          if (!html.includes('__CSP__')) {
            throw new Error('index.html is missing the __CSP__ placeholder (see scripts/lib/csp.mjs)');
          }
          return html.replace('__CSP__', csp);
        },
      },
      {
        name: 'file-protocol-compat',
        enforce: 'post' as const,
        transformIndexHtml(html: string) {
          return html
            .replace(
              /<script type="module"[^>]*? src="([^"]+)"><\/script>/g,
              '<script defer src="$1"></script>',
            )
            .replace(/<link rel="stylesheet"[^>]*? href="([^"]+)">/g, '<link rel="stylesheet" href="$1">');
        },
      },
    ],
    test: {
      environment: 'node',
      setupFiles: ['tests/support/load-catalogs.ts'],
      // Which test files run in which pool, and why (scripts/lib/test-projects.mjs).
      projects: testProjects(import.meta.dirname),
      // `npm run test:coverage`. The thresholds are a floor, not a target: a
      // restructuring change must not leave code less tested than before.
      coverage: {
        provider: 'v8',
        include: ['src/**/*.ts'],
        exclude: ['src/generated/**'],
        reporter: ['text-summary', 'json-summary'],
        thresholds: { statements: 81, branches: 75, functions: 79, lines: 82 },
      },
    },
  };
});
