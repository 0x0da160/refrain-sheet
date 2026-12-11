// SPDX-License-Identifier: MIT
// Single source of truth for the application's Content-Security-Policy.
//
// Two build modes share one policy definition so they cannot silently drift:
//
//   offline  dist/ — opened directly via file:// and shipped in the release
//            ZIP. Makes zero network connections of any kind. This is the
//            artifact `knowledge/operations/security-threat-model.md`'s no-network guarantee covers, and it
//            is deliberately unaffected by anything below.
//   hosted   dist-hosted/ — served at app.refrain-sheet.com. This is the only
//            artifact the approved opt-in cloud-sync exception in
//            `knowledge/operations/security-threat-model.md` applies to.
//
// The offline policy is fixed and is asserted byte-for-byte by tests/tooling/csp.test.ts:
// nothing in HOSTED_ALLOWLIST can move it. Every extra permission the hosted
// build has lives in that one constant, so widening it is always a deliberate,
// reviewable edit to a single place — `scripts/check/dist.mjs` fails the build
// on any origin the built policy names that is not listed here.

/** @typedef {'offline' | 'hosted'} BuildMode */

/** @type {readonly BuildMode[]} */
export const BUILD_MODES = ['offline', 'hosted'];

// Origins the hosted build may load code from, frame, or connect to. Every
// entry here relaxes the hosted CSP and nothing else — the offline artifact
// never consults this list, so widening it cannot affect the release ZIP.
//
// These are the origins Google Drive sync needs (issue #416):
//   apis.google.com        the gapi loader that hosts the Google Picker
//   accounts.google.com    Google Identity Services: the token client and its
//                          consent popup (script, frame, and token endpoint)
//   www/content.googleapis.com  the Drive REST API and Picker's own backend
//   docs.google.com        the iframe the Picker itself renders in
//   *.googleusercontent.com, ssl/www.gstatic.com  Picker thumbnails and icons
//
// And these are what the opt-in AI assistant needs (hosted build only;
// src/app/ai/model.ts). None is used until the user presses Download or the
// panel starts a model already stored in the browser:
//   'self'                 the inference runtimes' own WebAssembly files,
//                          served next to the app from ai-runtime/ (the
//                          WebLLM script there needs no grant: script-src
//                          already allows 'self')
//   huggingface.co, *.hf.co  the model files, the model repository's file
//                          list, and the CDN hosts Hugging Face redirects a
//                          download to
//   worker-src blob:       the runtime runs the model in a Web Worker it
//                          builds from its own bundled code
//
// And these are what the hosted build's offline support needs: the service
// worker that lets the app work offline, and the web app manifest that lets it
// be installed (scripts/lib/pwa.mjs). Both come from the app's own origin:
//   'self' (worker-src)    sw.js, which answers only this app's own requests
//                          and opens no connection of its own
//   'self' (manifest-src)  the web app manifest, served beside the app
//
// Keyword grants are NOT in this list — see HOSTED_KEYWORD_GRANTS below.
//
// A directive named here that is absent from DIRECTIVES below (frame-src,
// worker-src, manifest-src) is emitted for the hosted build only, so the offline
// policy keeps its fallback (default-src 'none' for frames, workers, manifests).
/** @type {Record<string, string[]>} */
export const HOSTED_ALLOWLIST = {
  'script-src': ['https://apis.google.com', 'https://accounts.google.com'],
  'connect-src': [
    'https://www.googleapis.com',
    'https://content.googleapis.com',
    'https://accounts.google.com',
    "'self'",
    'https://huggingface.co',
    'https://*.hf.co',
  ],
  'frame-src': ['https://docs.google.com', 'https://content.googleapis.com', 'https://accounts.google.com'],
  'img-src': ['https://*.googleusercontent.com', 'https://ssl.gstatic.com', 'https://www.gstatic.com'],
  'worker-src': ['blob:', "'self'"],
  'manifest-src': ["'self'"],
};

// Keyword grants for the hosted build, kept deliberately separate from the
// origin allowlist above because they are categorically more dangerous: an
// origin permits one host, a keyword like 'unsafe-inline' applies to every
// source in that directive. Anything added here should be justified inline.
//
//   style-src 'unsafe-inline'  REQUIRED by the Google Picker. Google's api.js
//     styles the picker dialog and its backdrop with inline style attributes
//     and <style> elements injected into the parent page. #416 first shipped
//     without this grant on purpose; a real browser test then showed the picker
//     chrome renders broken, so the grant is evidence-based rather than
//     precautionary. There is no nonce or hash alternative — the markup is
//     generated by Google's script at runtime, not by this application.
//
//     Scope of the risk: the hosted build only. The offline build and the
//     release ZIP never see it. It grants no script capability: cell values are
//     still rendered as text and never as HTML, and there is no `eval` or
//     `new Function` anywhere in the application.
/** @type {Record<string, string[]>} */
export const HOSTED_KEYWORD_GRANTS = {
  'style-src': ["'unsafe-inline'"],
};

// The policy itself, in emission order. Keep this ordering stable: the offline
// artifact's CSP is asserted byte-for-byte, so reordering is a visible change.
/** @type {ReadonlyArray<readonly [string, readonly string[]]>} */
const DIRECTIVES = [
  ['default-src', ["'none'"]],
  ['script-src', ["'self'", 'file:', "'wasm-unsafe-eval'"]],
  ['style-src', ["'self'", 'file:']],
  ['img-src', ["'self'", 'file:', 'data:']],
  ['font-src', ["'self'", 'file:']],
  ['connect-src', ["'none'"]],
  ['object-src', ["'none'"]],
  ['base-uri', ["'none'"]],
  ['form-action', ["'none'"]],
];

// Directives only the offline policy carries, emitted after DIRECTIVES.
//
//   require-trusted-types-for 'script'  the browser refuses a plain string at
//     every DOM injection sink: innerHTML, insertAdjacentHTML, document.write,
//     a script element's src or text, new Worker(url), and the rest of the
//     Trusted Types list. The application writes to none of them (every value
//     reaches the page through textContent; src/ui/dom.ts), so today this
//     changes nothing a user can see, and a future HTML sink becomes a hard
//     error instead of a silent cross-site scripting hole.
//   trusted-types 'none'  no Trusted Types policy may be created, so nothing
//     in the page can mint a trusted value to get past the rule above.
//
// Browsers that predate Trusted Types (Firefox before 148, Safari before 26)
// ignore both directives. The hosted build omits them: it loads Google's
// Picker and Identity Services and the WebLLM runtime through a script
// element's src (src/app/drive/script-loader.ts, src/app/ai/webllm-engine.ts),
// and Google's scripts have not been verified under Trusted Types.
/** @type {ReadonlyArray<readonly [string, readonly string[]]>} */
const OFFLINE_ONLY_DIRECTIVES = [
  ['require-trusted-types-for', ["'script'"]],
  ['trusted-types', ["'none'"]],
];

/**
 * @param {string} mode
 * @returns {BuildMode}
 */
export function assertBuildMode(mode) {
  if (!BUILD_MODES.includes(/** @type {BuildMode} */ (mode))) {
    throw new Error(`unknown build mode "${mode}" (expected ${BUILD_MODES.join(' or ')})`);
  }
  return /** @type {BuildMode} */ (mode);
}

/**
 * Extra sources the given mode grants a directive.
 *
 * @param {BuildMode} mode
 * @param {string} directive
 * @returns {string[]}
 */
function extraSources(mode, directive) {
  if (mode !== 'hosted') return [];
  return [...(HOSTED_ALLOWLIST[directive] ?? []), ...(HOSTED_KEYWORD_GRANTS[directive] ?? [])];
}

/**
 * Every origin the given mode is allowed to name anywhere in its policy.
 *
 * @param {BuildMode} mode
 * @returns {string[]}
 */
export function allowedOrigins(mode) {
  assertBuildMode(mode);
  if (mode !== 'hosted') return [];
  return [...new Set(Object.values(HOSTED_ALLOWLIST).flat())];
}

/**
 * Every CSP keyword the given mode is allowed to use beyond the base policy.
 * `scripts/check/dist.mjs` rejects any 'unsafe-*' keyword absent from this set,
 * so one can never be introduced without editing HOSTED_KEYWORD_GRANTS.
 *
 * @param {BuildMode} mode
 * @returns {string[]}
 */
export function allowedKeywords(mode) {
  assertBuildMode(mode);
  if (mode !== 'hosted') return [];
  return [...new Set(Object.values(HOSTED_KEYWORD_GRANTS).flat())];
}

/**
 * Build the complete CSP string for a build mode.
 *
 * @param {BuildMode | string} mode
 * @returns {string}
 */
export function buildCsp(mode) {
  const buildMode = assertBuildMode(mode);
  const emitted = DIRECTIVES.map(([directive, sources]) => {
    const extra = extraSources(buildMode, directive);
    if (extra.length === 0) return `${directive} ${sources.join(' ')}`;
    // "'none'" is only meaningful on its own: granting an origin means the
    // keyword has to go, or the whole directive is invalid.
    const base = sources.filter((source) => source !== "'none'");
    return `${directive} ${[...base, ...extra].join(' ')}`;
  });

  // A directive the allowlist names but DIRECTIVES does not (frame-src) exists
  // only in the hosted policy. The offline policy keeps inheriting
  // default-src 'none' for it, which is exactly the stricter behaviour.
  if (buildMode === 'hosted') {
    const base = new Set(DIRECTIVES.map(([directive]) => directive));
    const extra = new Map();
    for (const source of [HOSTED_ALLOWLIST, HOSTED_KEYWORD_GRANTS]) {
      for (const [directive, sources] of Object.entries(source)) {
        if (base.has(directive) || sources.length === 0) continue;
        extra.set(directive, [...(extra.get(directive) ?? []), ...sources]);
      }
    }
    for (const [directive, sources] of extra) {
      emitted.push(`${directive} ${sources.join(' ')}`);
    }
  } else {
    for (const [directive, sources] of OFFLINE_ONLY_DIRECTIVES) {
      emitted.push(`${directive} ${sources.join(' ')}`);
    }
  }

  return emitted.join('; ');
}
