// SPDX-License-Identifier: MIT
// Build validation for the embedded-WASM distribution.
//
// Asserts that the built artifact is self-contained, for both embedded WASM
// binaries — the Rust performance core (refrain_csv_core) and the sql.js
// (SQLite) engine behind Data > Run SQL Query…:
//   1. no .wasm file is shipped or referenced — the WASM binaries must be
//      packed into the JS bundle (scripts/lib/packed-data.mjs),
//   2. the binaries and the texts packed into the bundle, and the release
//      notes in their own script, unpack to exactly their committed sources,
//      and the scripts are ASCII around them,
//   3. no URL-based WASM fallback survived into the bundle,
//   4. the CSP matches scripts/lib/csp.mjs byte-for-byte for the build mode, allows
//      WebAssembly ('wasm-unsafe-eval'), and names no origin beyond what that
//      file permits for the mode,
//   5./6. the offline bundle carries no Google credential and no Google
//      endpoint at all (the Drive client is compiled out of it),
//   7. the JS bundle stays within a size budget,
//   8. no build ships the AI assistant's runtime (the assistant was removed;
//      knowledge/decisions/ai-assistant-frozen.md), and the offline bundle
//      names none of its runtimes or the model host,
//   9. the service worker and manifest belong to the hosted build alone,
//  10. only the hosted page carries the search title and description,
//  11. only the hosted build carries response headers, those of
//      scripts/lib/site-headers.mjs,
//  12. the theme script runs before anything is drawn (scripts/lib/boot-script.mjs).
//
// Usage:
//   node scripts/check/dist.mjs [--dir <path>] [--mode offline|hosted]
//                               [--expect-credential]
//
// The defaults (dist/, offline) are the historical behaviour, so a bare
// `npm run check:dist` still validates the offline artifact exactly as before.
// In offline mode the no-network guarantee is absolute: connect-src must be
// 'none' and no http:/https: source may appear anywhere, and the bundle must
// carry no Google OAuth client id. In hosted mode every origin the policy names
// must appear in scripts/lib/csp.mjs's HOSTED_ALLOWLIST, and a bare http:/https:
// scheme source is rejected in either mode. --expect-credential additionally
// requires a hosted bundle to CARRY the client id, so a release can never ship
// a build with Drive sync silently compiled out.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, dirname, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { allowedKeywords, allowedOrigins, assertBuildMode, buildCsp } from '../lib/csp.mjs';
import { HOSTED_DESCRIPTION, HOSTED_TITLE } from '../lib/hosted-page.mjs';
import { PACKED, readPackedSource } from '../lib/packed-data.mjs';
import { releaseNotesData } from '../lib/release-notes.mjs';
import { APP_HEADERS, HEADERS_FILE, headersFile } from '../lib/site-headers.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

function readOption(flag, fallback) {
  const at = process.argv.indexOf(flag);
  if (at === -1) return fallback;
  const value = process.argv[at + 1];
  if (!value || value.startsWith('--')) {
    console.error(`check-dist: FAIL: ${flag} requires a value`);
    process.exit(1);
  }
  return value;
}

// Release builds pass --expect-credential so a hosted artifact that silently
// compiled Drive sync out (an unset GOOGLE_OAUTH_CLIENT_ID variable) fails the
// release instead of shipping a build whose Drive menu never appears.
const expectCredential = process.argv.includes('--expect-credential');

const targetDir = readOption('--dir', 'dist');
const dist = isAbsolute(targetDir) ? targetDir : join(root, targetDir);

let mode;
try {
  mode = assertBuildMode(readOption('--mode', 'offline'));
} catch (error) {
  console.error(`check-dist: FAIL: ${error.message}`);
  process.exit(1);
}

let failures = 0;
const fail = (msg) => {
  failures += 1;
  console.error(`check-dist: FAIL: ${msg}`);
};
const ok = (msg) => console.warn(`check-dist: ok: ${msg}`);

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      out.push(...walk(path));
    } else {
      out.push(path);
    }
  }
  return out;
}

const allFiles = walk(dist);

// The AI assistant served its inference runtime from ai-runtime/ until it was
// removed (knowledge/decisions/ai-assistant-frozen.md). No build ships it now.
const AI_RUNTIME_DIR = join(dist, 'ai-runtime');
const aiRuntimeFiles = allFiles.filter((f) => f.startsWith(AI_RUNTIME_DIR + '/'));
const files = allFiles;

// 1. No .wasm asset may ship with the distribution.
const wasmFiles = files.filter((f) => f.endsWith('.wasm'));
if (wasmFiles.length > 0) {
  fail(`found .wasm files in ${targetDir}: ${wasmFiles.join(', ')} — the binary must be embedded`);
} else {
  ok(`no separate .wasm asset in ${targetDir}`);
}

// Checks 2 and 3 below are about what is packed into the main application
// bundle: the Rust/WASM core, the sql.js (SQLite) engine and the texts.
const jsFiles = files.filter((f) => f.endsWith('.js'));
if (jsFiles.length === 0) {
  fail('no JS bundle found in dist/');
}
const bundle = jsFiles.map((f) => readFileSync(f, 'utf8')).join('\n');

// 2. What was packed into the bundle must unpack to its source, byte for byte.
const unpacked = [...bundle.matchAll(/[A-Za-z0-9+/]{10000,}={0,2}/g)].flatMap(([base64]) => {
  try {
    return [inflateRawSync(Buffer.from(base64, 'base64'))];
  } catch {
    return [];
  }
});
for (const name of Object.keys(PACKED)) {
  const source = readPackedSource(root, name);
  if (unpacked.some((bytes) => bytes.equals(source))) {
    ok(`packed:${name} in the bundle unpacks to its source (${source.length} bytes)`);
  } else {
    fail(`nothing in the JS bundle unpacks to packed:${name} (${PACKED[name].sources.join(', ')})`);
  }
}

// 2a. The release notes are in a script of their own, which the page loads after the
// app (scripts/lib/release-notes.mjs). The CSV-only edition has none.
const notesFiles = jsFiles.filter((f) => /^release-notes-[\w-]+\.js$/.test(basename(f)));
if (basename(dist) === 'dist-minimal') {
  if (notesFiles.length > 0) {
    fail('the minimal edition ships release notes, which it has no way to show');
  } else {
    ok('minimal edition ships no release notes');
  }
} else if (notesFiles.length !== 1 || !unpacked.some((bytes) => bytes.equals(releaseNotesData(root)))) {
  fail(`${targetDir} has no script whose data unpacks to the release notes in CHANGELOG.md`);
} else {
  ok('the release notes unpack to CHANGELOG.md and docs/changelog/');
}

// What the checks below search for traces: the code, and the texts it no longer shows.
const shippedText = `${bundle}\n${readPackedSource(root, 'catalogs').toString('utf8')}`;

// 2b. One character past ASCII doubles the memory the whole script takes
// (scripts/lib/ascii-script.mjs).
// eslint-disable-next-line no-control-regex -- the range is ASCII itself
const pastAscii = /[^\x00-\x7f]/.exec(bundle);
if (pastAscii) {
  fail(`the JS bundle is not ASCII: ${JSON.stringify(bundle.slice(pastAscii.index, pastAscii.index + 40))}`);
} else {
  ok('the JS bundle is ASCII');
}

// 3. No URL-based .wasm reference may survive in the bundle, for the Rust
// core's own generated glue code (unlike sql.js below, wasm-bindgen's
// `--target web` output has no URL-fallback path at all once bytes are
// passed directly, so this string's mere presence is a reliable signal).
if (/_bg\.wasm/.test(bundle)) {
  fail('the bundle still references a refrain_csv_core_bg.wasm URL');
} else {
  ok('no URL reference to a .wasm file in the bundle');
}

// 3b. sql.js's vendored runtime (node_modules/sql.js/dist/sql-wasm.js) keeps
// a `locateFile()`/fetch fallback path for when no `wasmBinary` is supplied,
// so the literal string "sql-wasm.wasm" is always present in the bundle
// regardless of how we call it — scanning the bundle for it would be a
// false positive, not a real signal. What actually matters is that *our*
// call site never takes that fallback path: it must pass `wasmBinary` and
// must never pass `locateFile`.
const sqlEngineSource = readFileSync(join(root, 'src', 'core', 'sql', 'engine.ts'), 'utf8');
if (!/initSqlJs\(\{\s*wasmBinary:/.test(sqlEngineSource)) {
  fail(
    'src/core/sql/engine.ts no longer calls initSqlJs with wasmBinary — sql.js could fall back to a network fetch',
  );
} else if (/\blocateFile\s*:/.test(sqlEngineSource)) {
  fail(
    'src/core/sql/engine.ts sets locateFile() — sql.js must only load the embedded wasmBinary, never a URL',
  );
} else {
  ok('sql.js is instantiated only from the embedded wasmBinary (no locateFile fallback)');
}

// 4. index.html: the CSP must be exactly what scripts/lib/csp.mjs defines for this
// build mode, so the two modes can never silently drift apart.
const indexHtml = readFileSync(join(dist, 'index.html'), 'utf8');
if (indexHtml.includes('__CSP__')) {
  fail('index.html still contains the __CSP__ placeholder — the build injected no policy');
}
const cspMatch = /content="([^"]*)"/.exec(indexHtml);
const csp = cspMatch?.[1] ?? '';
const expectedCsp = buildCsp(mode);
if (csp !== expectedCsp) {
  fail(
    `index.html CSP does not match scripts/lib/csp.mjs for mode "${mode}"\n` +
      `    expected: ${expectedCsp}\n` +
      `    actual:   ${csp}`,
  );
} else {
  ok(`CSP matches scripts/lib/csp.mjs byte-for-byte (mode: ${mode})`);
}

if (!csp.includes('wasm-unsafe-eval')) {
  fail("index.html CSP is missing 'wasm-unsafe-eval' (WebAssembly would be blocked)");
} else {
  ok("CSP allows local WebAssembly compilation ('wasm-unsafe-eval')");
}

const connectSrc = /connect-src\s+([^;]+);/.exec(csp)?.[1]?.trim();
if (mode === 'offline') {
  // The offline artifact — file:// and the release ZIP — must keep making zero
  // network connections of any kind. This pair of assertions is the mechanical
  // form of that guarantee and must never be relaxed (knowledge/operations/security-threat-model.md).
  if (connectSrc !== "'none'") {
    fail(`index.html CSP's connect-src is "${connectSrc ?? '(missing)'}", expected "'none'"`);
  } else {
    ok(`CSP forbids real network connections (connect-src ${connectSrc})`);
  }
  if (/(?:connect|worker|script)-src[^;]*\bhttps?:/.test(csp)) {
    fail('index.html CSP names an http:/https: source — the offline guarantee requires none');
  } else {
    ok('CSP names no http:/https: source anywhere');
  }
} else {
  // The hosted artifact may name origins, but only ones scripts/lib/csp.mjs lists.
  // Widening that list is therefore a visible, reviewable edit to one file.
  const allowed = new Set(allowedOrigins(mode));
  const named = [...csp.matchAll(/\bhttps?:\/\/[^\s;]+/g)].map((m) => m[0]);
  const unexpected = named.filter((origin) => !allowed.has(origin));
  if (unexpected.length > 0) {
    fail(
      `index.html CSP names origin(s) absent from HOSTED_ALLOWLIST in scripts/lib/csp.mjs: ${unexpected.join(', ')}`,
    );
  } else {
    ok(`CSP names only allowlisted origins (${allowed.size} allowed, ${named.length} used)`);
  }
  // Keyword grants are the dangerous kind of relaxation, so they are checked
  // separately from origins: any 'unsafe-*' the policy uses must be declared in
  // HOSTED_KEYWORD_GRANTS. ('wasm-unsafe-eval' is part of the base policy and
  // does not match this pattern.)
  const declared = new Set(allowedKeywords(mode));
  const usedKeywords = [...new Set(csp.match(/'unsafe-[a-z-]+'/g) ?? [])];
  const undeclared = usedKeywords.filter((keyword) => !declared.has(keyword));
  if (undeclared.length > 0) {
    fail(
      `index.html CSP uses keyword(s) absent from HOSTED_KEYWORD_GRANTS in scripts/lib/csp.mjs: ${undeclared.join(', ')}`,
    );
  } else if (usedKeywords.length > 0) {
    ok(`CSP uses only declared keyword grants (${usedKeywords.join(', ')})`);
  } else {
    ok('CSP uses no unsafe-* keyword grant');
  }

  // A bare `https:` source would permit every origin — never acceptable, even
  // in the hosted build. Origins must always be spelled out.
  if (/(?:connect|worker|script)-src[^;]*\bhttps?:(?!\/\/)/.test(csp)) {
    fail('index.html CSP names a bare http:/https: scheme source — origins must be explicit');
  } else {
    ok('CSP names no bare http:/https: scheme source');
  }
  if (allowed.size === 0 && connectSrc !== "'none'") {
    fail(
      `HOSTED_ALLOWLIST is empty, so connect-src must still be "'none'" — found "${connectSrc ?? '(missing)'}"`,
    );
  }
}
// 5. The offline artifact must carry no Google credential. The client id is
// injected only in the hosted build (vite.config.ts), so finding one here
// would mean the offline release ZIP had shipped a credential and a live code
// path with it. This is the mechanical form of that guarantee — see #416.
const credential = /[A-Za-z0-9-_.]+\.apps\.googleusercontent\.com/.exec(shippedText)?.[0];
if (mode === 'offline') {
  if (credential) {
    fail('the offline bundle contains a Google OAuth client id — it must only ever reach the hosted build');
  } else {
    ok('offline bundle carries no Google OAuth client id');
  }
} else if (expectCredential) {
  // The inverse guarantee, asserted on the release path only: a hosted build
  // with no credential compiles Drive sync out entirely — `driveConfigured()`
  // is false, every command is disabled, and the File > Google Drive submenu
  // is never rendered. That failure is invisible in the artifact, so it has to
  // be caught here rather than by someone noticing the menu is missing.
  if (!credential) {
    fail(
      'the hosted bundle carries no Google OAuth client id — set the GOOGLE_OAUTH_CLIENT_ID repository variable, or Drive sync ships silently disabled',
    );
  } else {
    ok('hosted bundle carries a Google OAuth client id (Drive sync is enabled)');
  }
}

// 6. The offline artifact must not even contain the Google Drive client: it is
// compiled out through the __OFFLINE_BUILD__ define (src/app/commands/index.ts), so
// no Google endpoint may appear in it at all — defence in depth behind the
// connect-src 'none' CSP above.
if (mode === 'offline') {
  const endpoints = [
    ...new Set(shippedText.match(/\b(?:[a-z0-9-]+\.)*(?:googleapis\.com|google\.com)\b/g) ?? []),
  ];
  if (endpoints.length > 0) {
    fail(
      `the offline bundle references Google endpoint(s): ${endpoints.join(', ')} — the Drive client must be compiled out`,
    );
  } else {
    ok('offline bundle contains no Google endpoint (Drive client compiled out)');
  }
}

// 7. Size budget. The JS bundle holds both WASM binaries and every text, so growth is
// easy to miss; a deliberate increase raises this number in the same pull request.
// The release notes do not count: they grow with every release and load after the app.
const MAX_JS_BYTES = 4_300_000;
const jsBytes = jsFiles.filter((f) => !notesFiles.includes(f)).reduce((sum, f) => sum + statSync(f).size, 0);
if (jsBytes > MAX_JS_BYTES) {
  fail(
    `JS bundle is ${jsBytes} bytes, over the ${MAX_JS_BYTES}-byte budget — shrink it or raise MAX_JS_BYTES deliberately`,
  );
} else {
  ok(`JS bundle is ${jsBytes} bytes (budget ${MAX_JS_BYTES})`);
}

// 8. The AI assistant was removed (knowledge/decisions/ai-assistant-frozen.md).
// No build ships its runtime files, and the offline bundle names none of its
// runtimes or the model host. (The hosted bundle may name the old runtimes'
// storage, which src/app/ai-model-cleanup.ts clears from the browser.)
if (aiRuntimeFiles.length > 0) {
  fail(`the build ships AI runtime files: ${aiRuntimeFiles.join(', ')}`);
} else {
  ok('build ships no AI runtime files');
}
if (mode === 'offline') {
  const aiTraces = [
    ...new Set(shippedText.match(/huggingface\.co|\bhf\.co\b|wllama|webllm|web-llm|MLCEngine/gi) ?? []),
  ];
  if (aiTraces.length > 0) {
    fail(`the offline bundle contains the AI assistant (${aiTraces.join(', ')})`);
  } else {
    ok('offline bundle contains no AI assistant');
  }
}

if (/<script[^>]*type="module"/.test(indexHtml)) {
  fail('index.html still uses a module script (breaks file:// in Chromium)');
} else {
  ok('index.html uses classic scripts (file:// compatible)');
}

// 9. The offline support (service worker, manifest, icons) belongs to the hosted
//    build alone. The offline artifact (the file:// build and the release ZIP)
//    carries none of it and registers no worker. The hosted artifact carries all
//    of it: its worker precaches only files that exist, never itself, and names
//    no absolute URL, so it never reaches beyond the app's origin.
//    Opening files from the operating system (the manifest's file_handlers, taken
//    on window.launchQueue) is part of the installed hosted app alone. A launch
//    while the app is open goes to the open window ('focus-existing'), never one
//    that reloads it ('navigate-existing') and would lose unsaved edits.
if (mode === 'offline') {
  const shipped = ['sw.js', 'manifest.webmanifest', 'icons'].filter((name) => existsSync(join(dist, name)));
  if (shipped.length > 0) {
    fail(`the offline build ships ${shipped.join(', ')} — the service worker and manifest are hosted-only`);
  } else {
    ok('offline build ships no service worker, manifest, or icons');
  }
  // The bundle is minified, so the registration appears as the worker's URL and its
  // update message, not as a readable `serviceWorker.register` call.
  if (/rel="manifest"/.test(indexHtml) || /\/sw\.js|SKIP_WAITING/.test(bundle)) {
    fail('the offline build links a manifest or registers a service worker — both are hosted-only');
  } else {
    ok('offline build neither links a manifest nor registers a service worker');
  }
  if (/launchQueue/.test(bundle)) {
    fail(
      'the offline build takes files from window.launchQueue — opening files from the system is hosted-only',
    );
  } else {
    ok('offline build does not take files from window.launchQueue');
  }
} else {
  const workerPath = join(dist, 'sw.js');
  const manifestPath = join(dist, 'manifest.webmanifest');
  if (!existsSync(workerPath) || !existsSync(manifestPath)) {
    fail(`hosted build in ${targetDir} is missing sw.js or manifest.webmanifest`);
  } else {
    if (/\/sw\.js/.test(bundle) && /SKIP_WAITING/.test(bundle)) {
      ok('hosted bundle registers /sw.js and answers SKIP_WAITING');
    } else {
      fail('hosted bundle does not register /sw.js or does not answer SKIP_WAITING');
    }
    const worker = readFileSync(workerPath, 'utf8');
    const precacheMatch = /const PRECACHE = (\[[^\n]*\]);/.exec(worker);
    const precache = precacheMatch ? JSON.parse(precacheMatch[1]) : [];
    const missing = precache.filter((path) => !existsSync(join(dist, path)));
    const forbidden = precache.filter((path) => ['./sw.js', `./${HEADERS_FILE}`].includes(path));
    if (precache.length === 0) {
      fail('sw.js has no PRECACHE list');
    } else if (missing.length > 0) {
      fail(`sw.js precaches files missing from ${targetDir}: ${missing.join(', ')}`);
    } else if (forbidden.length > 0) {
      fail(`sw.js precaches ${forbidden.join(', ')} — never the worker itself, nor a file no address serves`);
    } else {
      ok(`sw.js precaches ${precache.length} files, all present (the worker excluded)`);
    }
    if (/https?:\/\//.test(worker)) {
      fail('sw.js names an absolute URL — the worker must stay on its own origin');
    } else {
      ok('sw.js names no absolute URL');
    }
    if (!/<link rel="manifest" href="\/manifest\.webmanifest"/.test(indexHtml)) {
      fail('index.html does not link /manifest.webmanifest');
    } else {
      ok('index.html links the web app manifest');
    }
    // A deep address such as /settings/deep resolves a relative path under that address,
    // so the hosted page must name every file from the site root.
    if (/(?:src|href)="\.\//.test(indexHtml) || !/src="\/assets\//.test(indexHtml)) {
      fail('index.html names a file with a relative path, so a deep address cannot load it');
    } else {
      ok('index.html names its files from the site root');
    }
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    const handlers = Array.isArray(manifest.file_handlers) ? manifest.file_handlers : [];
    if (handlers.length === 0 || !/launchQueue/.test(bundle)) {
      fail(
        'the hosted manifest declares no file_handlers, or the bundle does not take files from window.launchQueue',
      );
    } else if (handlers.some((handler) => handler.action !== './')) {
      fail('a manifest file handler opens somewhere other than the app itself (./)');
    } else {
      ok(`manifest declares ${handlers.length} file handler(s), taken from window.launchQueue`);
    }
    const clientMode = manifest.launch_handler?.client_mode;
    if (clientMode !== 'focus-existing') {
      fail(
        `the hosted manifest's launch_handler.client_mode is ${JSON.stringify(clientMode)}, not "focus-existing" — a launch must join the open window without reloading it`,
      );
    } else {
      ok('manifest sends a launch to the open window (launch_handler focus-existing)');
    }
    const missingIcons = manifest.icons.map((icon) => icon.src).filter((src) => !existsSync(join(dist, src)));
    if (missingIcons.length > 0) {
      fail(`manifest icons missing from ${targetDir}: ${missingIcons.join(', ')}`);
    } else {
      ok(`manifest icons are all present (${manifest.icons.length})`);
    }
  }
}

// 10. The hosted page is found through search, so it carries a title and a
//     description that say what the tool is (scripts/lib/hosted-page.mjs). The
//     offline page keeps its own title and carries no description.
const hasDescription = /<meta name="description"/.test(indexHtml);
const hasHostedTitle = indexHtml.includes(`<title>${HOSTED_TITLE}</title>`);
if (mode === 'offline') {
  if (hasDescription || hasHostedTitle) {
    fail('the offline index.html carries the hosted search title or description');
  } else {
    ok('offline index.html keeps its own title and carries no description');
  }
} else if (
  !hasHostedTitle ||
  !indexHtml.includes(`<meta name="description" content="${HOSTED_DESCRIPTION}" />`)
) {
  fail('the hosted index.html lacks the search title or description from scripts/lib/hosted-page.mjs');
} else {
  ok('hosted index.html carries the search title and description');
}

// 11. The response headers are Cloudflare Pages' to send, so they exist for the
//     hosted build alone. frame-ancestors works only as a header: without this
//     file any site could show the app in a frame.
const headerRules = join(dist, HEADERS_FILE);
const headerText = existsSync(headerRules) ? readFileSync(headerRules, 'utf8') : null;
if (mode === 'offline') {
  if (headerText !== null) {
    fail(`the offline build ships ${HEADERS_FILE}, which only a web host reads`);
  } else {
    ok(`offline build ships no ${HEADERS_FILE}`);
  }
} else if (headerText !== headersFile([['/*', APP_HEADERS]])) {
  fail(`${HEADERS_FILE} is not the one scripts/lib/site-headers.mjs defines`);
} else {
  ok(`${HEADERS_FILE} holds the response headers of scripts/lib/site-headers.mjs`);
}

// 12. The first frame has the theme the person chose only if the script that sets
//     it is the page's first and holds the page back until it has run.
const firstScript = /<script\b[^>]*>/.exec(indexHtml)?.[0] ?? '';
if (!/^<script src="\.?\/assets\/boot-[\w-]+\.js">$/.test(firstScript)) {
  fail(`index.html does not start with the theme script: ${firstScript || '(no script)'}`);
} else {
  ok('index.html sets the theme before the first frame');
}

if (failures > 0) {
  console.error(`check-dist: ${failures} failure(s) in ${targetDir} (mode: ${mode})`);
  process.exit(1);
}
console.warn(
  `check-dist: ${targetDir} is self-contained (embedded WASM, mode: ${mode}, CSP matches scripts/lib/csp.mjs)`,
);
