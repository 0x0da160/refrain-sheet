// SPDX-License-Identifier: MIT
// Render the landing page's share images (Open Graph / X cards), one per
// language: site/assets/refrain-sheet-og-image-ja.png and -en.png, 1200×630.
//
// The image is not drawn separately: it takes the hero figure (the CSV as a
// table and as its bytes, one cell fixed and saved) straight from the built
// page, with the page's own stylesheet, so the share image can never say
// something the page does not. Only the headline (og.title) and the layout
// around the figure are its own. Run `npm run build:landing` first.
//
// The fonts are the brand's body and data faces, BIZ UDPGothic and BIZ
// UDGothic (SIL OFL 1.1). They are not vendored; pass a folder with the
// static Google Fonts files:
//
//   npm run build:og-image -- --fonts <dir>
//
// It overwrites the two PNGs; no other file needs editing.

/* global document */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { I18N } from '../../site/i18n.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const landingDir = join(root, 'landing');
const outDir = join(root, 'site', 'assets');
const WIDTH = 1200;
const HEIGHT = 630;

const fontsArg = process.argv.indexOf('--fonts');
const fontsDir = fontsArg > 0 ? process.argv[fontsArg + 1] : undefined;
const FONTS = [
  ['BIZ UDPGothic', 400, 'BIZUDPGothic-Regular.ttf'],
  ['BIZ UDPGothic', 700, 'BIZUDPGothic-Bold.ttf'],
  ['BIZ UDGothic', 400, 'BIZUDGothic-Regular.ttf'],
  ['BIZ UDGothic', 700, 'BIZUDGothic-Bold.ttf'],
];
if (!fontsDir || FONTS.some(([, , file]) => !existsSync(join(fontsDir, file)))) {
  console.error(`og-image: FAIL: pass --fonts <dir> containing ${FONTS.map(([, , f]) => f).join(', ')}`);
  process.exit(1);
}
if (!existsSync(join(landingDir, 'index.html'))) {
  console.error('og-image: FAIL: run `npm run build:landing` first');
  process.exit(1);
}

// The fonts are loaded from files under the family names the design tokens
// ask for, so the image looks the same on any machine.
const fontFaces = FONTS.map(
  ([family, weight, file]) =>
    `@font-face{font-family:"${family}";font-weight:${weight};` +
    `src:url("data:font/ttf;base64,${readFileSync(join(fontsDir, file)).toString('base64')}")}`,
).join('');

// The share image's own layout: the headline and the lockup on the left,
// the hero figure on the right, on the Paper ground.
const css = `${fontFaces}
html,body{margin:0}
body{inline-size:${WIDTH}px;block-size:${HEIGHT}px;overflow:hidden}
.og{box-sizing:border-box;display:grid;grid-template-columns:500px 1fr;gap:56px;align-items:center;
  inline-size:${WIDTH}px;block-size:${HEIGHT}px;padding:64px 64px 64px 72px;background:var(--bg-page)}
.og-copy{display:grid;gap:32px;align-content:center}
.og-logo{display:block;block-size:40px;inline-size:auto}
.og-title{margin:0;font-size:58px;line-height:1.22;font-weight:700;color:var(--fg-default);word-break:keep-all}
:lang(en) .og-title{font-size:60px;letter-spacing:var(--brand-tracking-display-latin)}
.og-facts{display:flex;flex-wrap:wrap;gap:6px 22px;margin:0;padding:0;list-style:none;font-size:20px;color:var(--fg-muted)}
.og-facts li{display:inline-flex;align-items:center;gap:10px}
.og-facts li::before{content:"";inline-size:7px;block-size:7px;border-radius:50%;background:var(--fg-subtle)}
.og .proof{zoom:0.92;box-shadow:var(--brand-shadow-showcase)}
.og .proof-switch{display:none}
`;

const browser = await chromium.launch();
try {
  for (const lang of ['ja', 'en']) {
    const d = I18N[lang];
    // Reduced motion: the page's script leaves the figure on "after" and
    // plays nothing, so the capture is the settled state.
    const page = await browser.newPage({
      viewport: { width: WIDTH, height: HEIGHT },
      deviceScaleFactor: 1,
      reducedMotion: 'reduce',
    });
    // Load the built page itself, so its stylesheet and images resolve, then
    // replace its body with the share layout around its own hero figure.
    const file = join(landingDir, lang === 'ja' ? 'index.html' : 'en/index.html');
    await page.goto(pathToFileURL(file).href);
    await page.evaluate(
      ({ css, title, facts }) => {
        document.documentElement.setAttribute('data-theme', 'light');
        const figure = document.querySelector('[data-proof]');
        figure.setAttribute('data-state', 'after');
        figure.classList.remove('is-changing');
        const logo = document.querySelector('.site-header .logo-light').getAttribute('src');
        const style = document.createElement('style');
        style.textContent = css;
        document.head.append(style);
        const og = document.createElement('div');
        og.className = 'og';
        const copy = document.createElement('div');
        copy.className = 'og-copy';
        const img = document.createElement('img');
        img.className = 'og-logo';
        img.src = logo;
        img.alt = '';
        const h = document.createElement('p');
        h.className = 'og-title';
        title.split('\n').forEach((line, i) => {
          if (i) h.append(document.createElement('br'));
          h.append(line);
        });
        const list = document.createElement('ul');
        list.className = 'og-facts';
        for (const fact of facts) {
          const li = document.createElement('li');
          li.textContent = fact;
          list.append(li);
        }
        copy.append(img, h, list);
        og.append(copy, figure);
        document.body.replaceChildren(og);
      },
      { css, title: d['og.title'], facts: [d['og.fact1'], d['og.fact2'], d['og.fact3']] },
    );
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all(
        [...document.images].map((i) => (i.complete ? 0 : new Promise((r) => (i.onload = i.onerror = r)))),
      );
    });
    const out = join(outDir, `refrain-sheet-og-image-${lang}.png`);
    await page.screenshot({ path: out, clip: { x: 0, y: 0, width: WIDTH, height: HEIGHT } });
    console.warn('og-image: wrote', out);
    await page.close();
  }
} finally {
  await browser.close();
}
