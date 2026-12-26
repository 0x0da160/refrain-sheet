// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
// Guards the structure of the landing site (site/): the partials the build
// includes, the copy dictionary both languages share, and the page's
// promises to the brand guidelines (design system D-42, D-59) — each drawn
// app screen takes its labels from the app's own locale files and its
// colours from the design tokens, so it cannot drift from the real app
// unnoticed, and the hero figure's byte counts are what the app really saves.
// `fs` is declared ambiently in tests/support/node-shims.d.ts (no @types/node needed).
import { existsSync, readFileSync, readdirSync } from 'fs';
import { describe, expect, it } from 'vitest';
import { SUPPORTED_FUNCTIONS } from '../../src/core/formula';
import { doc, enc, saved } from '../support/helpers';

const PAGES = [
  'site/template.html',
  'site/privacy.html',
  'site/terms.html',
  'site/it-review.html',
  'site/404.html',
  // The how-to guides: the list page and one template per guide and language.
  ...readdirSync('site/guides')
    .filter((f: string) => f.endsWith('.html'))
    .map((f: string) => `site/guides/${f}`),
];
const partialFiles = readdirSync('site/partials').filter((f: string) => f.endsWith('.html'));
const read = (f: string): string => readFileSync(f, 'utf8');
const includesOf = (html: string): string[] =>
  [...html.matchAll(/<!--\s*@include\s+partials\/([\w-]+\.html)\s*-->/g)].map((m) => m[1]);
const allSources = [...PAGES, ...partialFiles.map((f: string) => `site/partials/${f}`)].map(read).join('\n');

const appLocales: Record<string, Record<string, string>> = {
  ja: JSON.parse(read('src/locales/ja.json')),
  en: JSON.parse(read('src/locales/en.json')),
};
// site/i18n.js is a plain build-time module; read its keys from the source
// (one `'key': value` entry per line after Prettier) rather than importing it.
const i18nSource = read('site/i18n.js');
const enStart = i18nSource.indexOf('\n  en: {');
const keysIn = (block: string): string[] => [...block.matchAll(/^ {4}'([^']+)':/gm)].map((m) => m[1]);
const dictBlocks: Record<string, string> = {
  ja: i18nSource.slice(0, enStart),
  en: i18nSource.slice(enStart),
};
const dictKeys: Record<string, string[]> = { ja: keysIn(dictBlocks.ja), en: keysIn(dictBlocks.en) };
// One single-quoted value of the page's copy (the keys the tests read have no
// escapes and fit Prettier's one or two lines).
const copy = (lang: string, key: string): string => {
  const entry = new RegExp(`^ {4}'${key.replaceAll('.', '\\.')}':\\s*'([^'\\\\]*)'`, 'm').exec(
    dictBlocks[lang],
  );
  if (!entry) throw new Error(`${lang}: no simple value for ${key}`);
  return entry[1];
};

describe('landing partials', () => {
  it('every include points at an existing partial, and every partial is included', () => {
    const included = new Set(PAGES.flatMap((p) => includesOf(read(p))));
    for (const name of included) expect(partialFiles, `missing partial ${name}`).toContain(name);
    for (const name of partialFiles) expect(included.has(name), `unused partial ${name}`).toBe(true);
  });

  it('partials do not include other partials (the build resolves one level only)', () => {
    for (const name of partialFiles) expect(includesOf(read(`site/partials/${name}`)), name).toEqual([]);
  });

  it('every partial carries the SPDX license header', () => {
    for (const name of partialFiles) {
      expect(read(`site/partials/${name}`).startsWith('<!-- SPDX-License-Identifier: MIT -->'), name).toBe(
        true,
      );
    }
  });
});

describe('landing theme', () => {
  it('every page applies a saved theme in <head>, before first paint', () => {
    for (const page of PAGES) {
      const head = read(page).split('</head>')[0];
      expect(includesOf(head), page).toContain('theme-init.html');
    }
  });

  it('switches artwork with CSS, not <picture> media queries the theme switch cannot reach', () => {
    expect(allSources).not.toMatch(/media="\(prefers-color-scheme/);
  });
});

describe('landing copy', () => {
  it('has the same keys in Japanese and English', () => {
    expect(dictKeys.ja.length).toBeGreaterThan(100);
    expect([...dictKeys.en].sort()).toEqual([...dictKeys.ja].sort());
  });

  it('defines every data-i18n key the pages use', () => {
    const keys = new Set([...allSources.matchAll(/data-i18n="([^"]+)"/g)].map((m) => m[1]));
    for (const key of keys) {
      expect(dictKeys.ja, `ja: ${key}`).toContain(key);
      expect(dictKeys.en, `en: ${key}`).toContain(key);
    }
  });
});

// The two drawn demos on the features stage: fixing one cell of a CSV, and a
// formula with the explicit RSF conversion.
const parse = (file: string): Document =>
  new DOMParser().parseFromString(read(`site/partials/${file}`), 'text/html');
const screens = [...parse('features.html').querySelectorAll('.demo-app')];

describe('the features stage demos stay faithful to the real app (D-42, D-59)', () => {
  it('draws the CSV demo and the spreadsheet demo there, and no app screen anywhere else', () => {
    expect(screens).toHaveLength(2);
    for (const name of partialFiles.filter((f: string) => f !== 'features.html')) {
      expect(parse(name).querySelector('.demo-app'), name).toBeNull();
    }
  });

  it('takes every app label from src/locales, in both languages', () => {
    for (const screen of screens) {
      const labelled = [...screen.querySelectorAll('[data-app-i18n]')];
      expect(labelled.length).toBeGreaterThan(10);
      for (const el of labelled) {
        const key = el.getAttribute('data-app-i18n')!;
        for (const lang of ['ja', 'en']) {
          expect(appLocales[lang], `${lang}: ${key}`).toHaveProperty([key]);
          const placeholders = [...appLocales[lang][key].matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
          const args = JSON.parse(el.getAttribute('data-app-i18n-args') ?? '{}') as Record<string, string>;
          for (const name of placeholders) {
            expect(args, `${key} needs {${name}}`).toHaveProperty([name]);
            // `app:<key>` is another app string; anything else a key of the page's own copy.
            if (args[name].startsWith('app:')) {
              expect(appLocales[lang], `${lang}: ${args[name]}`).toHaveProperty([args[name].slice(4)]);
            } else {
              expect(dictKeys[lang], `${lang}: ${args[name]}`).toContain(args[name]);
            }
          }
        }
      }
    }
  });

  it('writes no UI text of its own: the rest is sample data or cell values', () => {
    // Text a demo may carry literally: cell references and addresses,
    // numbers, the typed formula, and the few symbols the app draws.
    const allowed = /^(?:[A-D]|[A-D]?\d+|D2:D4|=C2\/B2|[×●:]|CRLF)$/;
    for (const screen of screens) {
      const walker = screen.ownerDocument.createTreeWalker(screen, 4 /* NodeFilter.SHOW_TEXT */);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.textContent!.trim();
        if (!text) continue;
        const owner = node.parentElement!;
        if (owner.closest('[data-i18n], [data-app-i18n]')) continue; // replaced at build time
        for (const token of text.split(/\s+/))
          expect(token, `literal text "${text}" in the demo`).toMatch(allowed);
      }
    }
  });
});

// The hero figure (D-59): one small CSV as the table you edit and as the
// bytes of the file, before and after D3 is changed and saved. It is a
// diagram, not an app screen, and its numbers are the app's: the test builds
// the file from the figure, saves the same edit through the app's own
// serializer, and checks the result and every count the figure states.
describe('the hero figure shows the bytes the app really saves (D-59)', () => {
  const figure = parse('hero.html').querySelector('[data-proof]')!;

  it('is a diagram, not an app screen: its only app string is the file format', () => {
    const labelled = [...figure.querySelectorAll('[data-app-i18n]')];
    expect(labelled.map((el) => el.getAttribute('data-app-i18n'))).toEqual(['status.format']);
    expect(JSON.parse(labelled[0].getAttribute('data-app-i18n-args')!)).toEqual({
      encoding: 'app:encoding.shift_jis',
      delimiter: 'app:status.delimiter.comma',
      lineEndings: 'demo.crlf',
    });
  });

  it.each(['ja', 'en'])('%s: saving the one edit gives the "after" bytes, and the counts match', (lang) => {
    // The file the figure's byte pane spells out, in one state.
    const fileIn = (state: 'before' | 'after'): Uint8Array => {
      const pane = figure.querySelector('.proof-bytes')!.cloneNode(true) as Element;
      for (const el of pane.querySelectorAll(state === 'before' ? '.only-after' : '.only-before'))
        el.remove();
      for (const el of pane.querySelectorAll('[data-i18n]'))
        el.textContent = copy(lang, el.getAttribute('data-i18n')!);
      for (const el of pane.querySelectorAll('.pb-eol')) el.textContent = '\r\n';
      const text = [...pane.querySelectorAll('.pb-line')].map((line) => line.textContent).join('');
      return enc(text, 'shift_jis');
    };
    const before = fileIn('before');
    const after = fileIn('after');

    const document = doc(before, { encoding: 'shift_jis', delimiter: ',' });
    expect(document.getValue(2, 3)).toBe(copy(lang, 'demo.csv.old'));
    document.setValue(2, 3, copy(lang, 'demo.csv.new'));
    expect(Array.from(saved(document))).toEqual(Array.from(after));

    // Kept: every byte before and after the one field the save rewrote.
    let head = 0;
    while (head < after.length && before[head] === after[head]) head++;
    let tail = 0;
    while (tail < before.length - head && before[before.length - 1 - tail] === after[after.length - 1 - tail])
      tail++;
    const total = before.length;
    const kept = head + tail;
    expect(copy(lang, 'proof.total')).toBe(String(total));
    expect(copy(lang, 'proof.kept')).toBe(String(kept));
    expect(copy(lang, 'proof.ratio')).toBe(`--kept: ${kept}; --total: ${total}`);
    expect(copy(lang, 'proof.sumBefore')).toContain(`${total}`);
    expect(copy(lang, 'proof.sumAfter')).toMatch(
      new RegExp(`(?<!\\d)${total - kept}(?!\\d).*(?<!\\d)${kept}(?!\\d)`),
    );
  });
});

// The offline guide (site/partials/offline.html) draws the release's files
// by name, so a reader can match them on the releases list and in the
// unzipped folder. The names must stay the ones the release workflow makes.
describe('the offline guide names the files the release really ships', () => {
  const guide = parse('offline.html');
  const release = read('.github/workflows/release.yml');
  // Each drawn name, with the version the build writes into [data-version]
  // spelled as the workflow does.
  const nameOf = (el: Element): string => {
    const copy = el.cloneNode(true) as Element;
    for (const v of copy.querySelectorAll('[data-version]')) v.replaceWith('${VERSION}');
    return copy.textContent!.trim();
  };
  const named = (key: string): string => nameOf(guide.querySelector(`[data-release-file="${key}"]`)!);

  it('draws the ZIP, checksum, SBOM and folder names as release.yml makes them', () => {
    // The commit part of the ZIP name changes with every release; the guide draws it as "…".
    expect(release).toContain('ZIP_NAME="refrain-sheet-v${VERSION}-${SHORT_HASH}.zip"');
    expect(named('zip')).toBe('refrain-sheet-v${VERSION}-….zip');
    expect(release).toContain('sha256sum "${ZIP_NAME}" > "${ZIP_NAME}.sha256"');
    expect(named('sha256')).toBe('refrain-sheet-v${VERSION}-….zip.sha256');
    expect(release).toContain('SBOM_NAME="refrain-sheet-${TAG}.sbom.cdx.json"');
    expect(named('sbom')).toBe('refrain-sheet-v${VERSION}.sbom.cdx.json');
    expect(release).toContain('STAGE="refrain-sheet-v${VERSION}"');
    expect(named('folder')).toBe('refrain-sheet-v${VERSION}');
  });

  it('lists the folder as the release packs it: the built app, the docs and the SBOM', () => {
    expect(release).toContain('cp -r dist/* "stage/${STAGE}/"');
    expect(release).toContain('cp README.md LICENSE THIRD-PARTY-NOTICES.md "stage/${STAGE}/"');
    expect(release).toContain('cp "${SBOM_NAME}" "stage/${STAGE}/"');
    const listed = [...guide.querySelectorAll('[data-release-folder] .gf-name')].map(nameOf);
    expect(listed).toEqual([
      'assets', // dist/: the built app's scripts and styles
      'favicon.svg', // dist/
      'index.html', // dist/
      'LICENSE',
      'README.md',
      'refrain-sheet-v${VERSION}.sbom.cdx.json',
      'THIRD-PARTY-NOTICES.md',
    ]);
    expect(guide.querySelector('[data-release-folder] .gf-pick .gf-name')!.textContent).toBe('index.html');
  });

  it('draws no app screen and no other product: names, an address and keys only', () => {
    expect(guide.querySelector('.demo-app, img')).toBeNull();
  });
});

describe('landing share images', () => {
  // One per language, taken from the hero figure by scripts/build/og-image.mjs.
  it.each(['ja', 'en'])('%s: has its own 1200×630 PNG', (lang) => {
    const png = readFileSync(`site/assets/refrain-sheet-og-image-${lang}.png`);
    const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
    expect([...png.subarray(1, 4)].map((b) => String.fromCharCode(b)).join('')).toBe('PNG');
    expect([view.getUint32(16), view.getUint32(20)]).toEqual([1200, 630]);
  });
});

describe('landing images', () => {
  // Real captures (scripts/build/capture-landing-screenshots.mjs). A file name
  // with `{lang}` is taken once per language; the build fills in the page's.
  const imageUrls = [...allSources.matchAll(/\s(?:src|srcset)="([^"]+)"/g)]
    .flatMap((m) => m[1].split(','))
    .map((candidate) => candidate.trim().split(/\s+/)[0])
    .filter((url) => url.startsWith('assets/refrain-sheet-') && url.endsWith('.webp'));

  it('every screenshot a page shows exists, in both languages where it is taken per language', () => {
    expect(imageUrls.some((url) => url.includes('{lang}'))).toBe(true);
    for (const url of imageUrls) {
      for (const lang of url.includes('{lang}') ? ['ja', 'en'] : ['']) {
        const file = `site/${url.replace('{lang}', lang)}`;
        expect(existsSync(file), file).toBe(true);
      }
    }
  });
});

describe('landing stylesheet', () => {
  it('draws with design tokens only — no colour literals in the landing stylesheet', () => {
    const css = read('site/styles.css').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).not.toMatch(/\b(?:rgb|rgba|hsl|hsla|oklch|lab)\(/);
  });
});

describe('function count', () => {
  // A count written into copy goes stale without a sign when functions are added.
  it.each(['site/i18n.js', 'site/partials/features.html', 'scripts/build/landing.mjs', 'README.md'])(
    '%s states how many functions the app has',
    (file) => {
      const stated = [...read(file).matchAll(/(\d+)(?:の関数|関数| functions)/g)].map((m) => Number(m[1]));
      expect(stated.length, 'no count found').toBeGreaterThan(0);
      for (const count of stated) expect(count).toBe(SUPPORTED_FUNCTIONS.length);
    },
  );
});
