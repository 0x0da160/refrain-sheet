// SPDX-License-Identifier: MIT
//
// The colours a person can choose for the app (D-116): `palettes` in
// source/app.mjs, worked out for every token that is a step of `paper` or `ink`.

/** How much more colour a darker step of paper has: at the lightness of `paper.300` about twice that of `paper.25`. */
const paperChroma = (base, lightness) => base * (1 + (1 - lightness) * 6);

/**
 * The tokens of `tokens` that one palette changes, with its colours. White
 * (`paper.0`) stays white: it is the sheet, and the cards.
 */
export function inPalette(tokens, ramps, toOklch, toHex) {
  const out = {};
  for (const [name, token] of Object.entries(tokens)) {
    const [hue, step] = String(token.ref).split('.');
    if (!ramps[hue] || step === '0') continue;
    const [lightness] = toOklch(token.ref);
    const [chroma, angle] = ramps[hue];
    const own = hue === 'paper' ? paperChroma(chroma, lightness) : chroma;
    out[name] = { ...token, hex: toHex([lightness, own, angle]) };
  }
  return out;
}

/**
 * `data-colors` on the document root says which. `:where()` keeps each rule as
 * strong as the ones in app-tokens.css, so print and the screens still come after it.
 */
export function paletteCss(palettes, shell, canvas, tint, block) {
  const lines = ['/* Requires app-surfaces.css and comes after it. Without `data-colors` the app is on paper. */'];
  for (const [id, ramps] of palettes) {
    const inThese = tint(ramps);
    for (const [themes, tokens] of [
      [[], { ...shell.light, ...canvas.light }],
      [['dark', 'hybrid'], shell.dark],
      [['dark'], canvas.dark],
    ]) {
      const where = themes.length > 0 ? `:where(${themes.map((t) => `[data-theme="${t}"]`).join(', ')})` : '';
      lines.push(`[data-colors="${id}"]${where} {`, ...block(inThese(tokens)), '}', '');
    }
  }
  return lines.slice(0, -1);
}
