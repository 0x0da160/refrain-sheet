// SPDX-License-Identifier: MIT
// Guards the hosted/offline CSP split. The offline policy is pinned
// byte-for-byte because it is the mechanical form of the no-network guarantee
// in knowledge/operations/security-threat-model.md; the hosted policy may only ever differ from it by
// origins that were explicitly added to HOSTED_ALLOWLIST.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  allowedKeywords,
  allowedOrigins,
  buildCsp,
  BUILD_MODES,
  HOSTED_ALLOWLIST,
  HOSTED_KEYWORD_GRANTS,
} from '../../scripts/lib/csp.mjs';

// The exact offline policy: the one that shipped before the split existed,
// plus the Trusted Types enforcement added after it. This string moving means
// the offline artifact's permissions changed — never an incidental edit.
const OFFLINE_CSP =
  "default-src 'none'; script-src 'self' file: 'wasm-unsafe-eval'; style-src 'self' file:; img-src 'self' file: data:; font-src 'self' file:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; require-trusted-types-for 'script'; trusted-types 'none'";

describe('offline CSP', () => {
  it('is byte-identical to the pinned policy', () => {
    expect(buildCsp('offline')).toBe(OFFLINE_CSP);
  });

  it('enforces Trusted Types and lets no policy be created', () => {
    const csp = buildCsp('offline');
    expect(csp).toContain("require-trusted-types-for 'script'");
    expect(csp).toContain("trusted-types 'none'");
  });

  it('forbids every network connection', () => {
    const csp = buildCsp('offline');
    expect(csp).toContain("connect-src 'none'");
    expect(csp).not.toMatch(/https?:/);
  });

  it('never gains the hosted build’s inline-style grant', () => {
    expect(buildCsp('offline')).not.toContain("'unsafe-inline'");
    expect(allowedKeywords('offline')).toEqual([]);
  });

  it('still permits local WebAssembly compilation', () => {
    expect(buildCsp('offline')).toContain("'wasm-unsafe-eval'");
  });

  it('never consults the hosted allowlist', () => {
    expect(allowedOrigins('offline')).toEqual([]);
  });
});

describe('hosted CSP', () => {
  it('grants only Google (Drive) and Hugging Face (AI model) origins, and only ones on the allowlist', () => {
    const hosted = buildCsp('hosted');
    const allowed = allowedOrigins('hosted');
    expect(allowed.length).toBeGreaterThan(0);
    // The two non-origin sources the AI assistant needs: its runtime files
    // on the app's own origin, and the Web Worker it builds from a blob.
    const sources = allowed.filter((source) => !source.startsWith('https://'));
    expect(sources.sort()).toEqual(["'self'", 'blob:']);
    for (const origin of allowed.filter((source) => source.startsWith('https://'))) {
      expect(origin, `${origin} must be a Google or Hugging Face origin`).toMatch(
        /^https:\/\/(([a-z*.]+\.)?(google|googleapis|googleusercontent|gstatic)\.com|huggingface\.co|\*\.hf\.co)$/,
      );
    }
    // Every origin the policy names must come from the allowlist — the same
    // invariant scripts/check/dist.mjs enforces against the built artifact.
    for (const origin of hosted.match(/https:\/\/[^\s;]+/g) ?? []) {
      expect(allowed, `${origin} is not allowlisted`).toContain(origin);
    }
  });

  it('uses no keyword grant beyond the ones explicitly declared', () => {
    // Origins are reviewable; keyword grants are not, so they live in their own
    // list and nothing may introduce one without editing it. Today that list
    // holds exactly one entry, required by the Google Picker (#416).
    const hosted = buildCsp('hosted');
    const declared = new Set(allowedKeywords('hosted'));
    expect([...declared]).toEqual(["'unsafe-inline'"]);
    for (const keyword of hosted.match(/'unsafe-[a-z-]+'/g) ?? []) {
      expect(declared, `${keyword} is not declared`).toContain(keyword);
    }
    // Script execution is never relaxed, whatever styling needs.
    expect(hosted).not.toContain("'unsafe-eval'");
    // 'wasm-unsafe-eval' is the pre-existing WebAssembly grant, not a widening.
    expect(hosted).toContain("'wasm-unsafe-eval'");
  });

  it('confines the inline-style grant to style-src', () => {
    expect(Object.keys(HOSTED_KEYWORD_GRANTS)).toEqual(['style-src']);
    const styleSrc = /style-src ([^;]+)/.exec(buildCsp('hosted'))![1];
    expect(styleSrc).toContain("'unsafe-inline'");
    // No other directive may pick it up.
    const others = buildCsp('hosted').replace(/style-src [^;]+/, '');
    expect(others).not.toContain("'unsafe-inline'");
  });

  it('keeps the keyword grant out of the origin allowlist', () => {
    // Mixing the two would let a keyword ride in under an "origin" review.
    expect(allowedOrigins('hosted')).not.toContain("'unsafe-inline'");
  });

  it('lets the AI runtime reach only its own files, the model host, and a blob worker', () => {
    const hosted = buildCsp('hosted');
    const connectSrc = /connect-src ([^;]+)/.exec(hosted)![1].split(' ');
    expect(connectSrc).toEqual(
      expect.arrayContaining(["'self'", 'https://huggingface.co', 'https://*.hf.co']),
    );
    expect(hosted).toContain('worker-src blob:');
    // blob: is a worker source only: scripts are never loaded from blobs.
    expect(/script-src ([^;]+)/.exec(hosted)![1]).not.toContain('blob:');
    expect(buildCsp('offline')).not.toContain('worker-src');
    expect(buildCsp('offline')).not.toContain('hf.co');
  });

  it('lets the service worker and manifest load from the app origin only', () => {
    const hosted = buildCsp('hosted');
    const workerSrc = /worker-src ([^;]+)/.exec(hosted)![1].split(' ');
    expect(workerSrc).toEqual(expect.arrayContaining(['blob:', "'self'"]));
    expect(hosted).toContain("manifest-src 'self'");
    // The offline build has no worker and no manifest, so it gains neither directive.
    expect(buildCsp('offline')).not.toContain('manifest-src');
  });

  it('leaves Trusted Types out, as Google’s scripts load through a script element’s src', () => {
    const hosted = buildCsp('hosted');
    expect(hosted).not.toContain('require-trusted-types-for');
    expect(hosted).not.toContain('trusted-types');
  });

  it('adds frame-src for the Picker iframe, which the offline policy never gains', () => {
    expect(buildCsp('hosted')).toContain('frame-src https://docs.google.com');
    // Offline keeps inheriting default-src 'none' for frames.
    expect(buildCsp('offline')).not.toContain('frame-src');
  });

  it('leaves the offline policy untouched despite a populated allowlist', () => {
    expect(Object.values(HOSTED_ALLOWLIST).flat().length).toBeGreaterThan(0);
    expect(buildCsp('offline')).toBe(OFFLINE_CSP);
    expect(allowedOrigins('offline')).toEqual([]);
  });

  it("replaces 'none' when a directive gains an origin, and leaves offline untouched", () => {
    // Simulates a future widening. The assertion that matters is the last one:
    // relaxing the hosted policy must not move the offline policy at all.
    // object-src still carries the bare 'none' keyword, so it shows the
    // replacement clearly. Simulates a future widening without shipping one.
    expect(HOSTED_ALLOWLIST['object-src']).toBeUndefined();
    try {
      HOSTED_ALLOWLIST['object-src'] = ['https://example.test'];
      const hosted = buildCsp('hosted');
      expect(hosted).toContain('object-src https://example.test');
      expect(hosted).not.toContain("object-src 'none'");
      // The assertion that matters: relaxing the hosted policy must not move
      // the offline policy by a single byte.
      expect(buildCsp('offline')).toBe(OFFLINE_CSP);
    } finally {
      delete HOSTED_ALLOWLIST['object-src'];
    }
  });
});

describe('build modes', () => {
  it('offers exactly the offline and hosted modes', () => {
    expect([...BUILD_MODES]).toEqual(['offline', 'hosted']);
  });

  it('rejects an unknown mode rather than silently falling back', () => {
    expect(() => buildCsp('staging')).toThrow(/unknown build mode/);
  });
});

describe('index.html', () => {
  it('carries the placeholder instead of a hand-written policy', () => {
    const html = readFileSync('index.html', 'utf8');
    expect(html).toContain('content="__CSP__"');
    // A second, hand-maintained copy of the policy is exactly the drift the
    // single source of truth exists to prevent.
    expect(html).not.toContain("default-src 'none'");
  });
});
