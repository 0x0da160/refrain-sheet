// SPDX-License-Identifier: MIT
/**
 * The colors of an `.xlsx` file as `#rrggbb`: explicit RGB, the workbook
 * theme with its tints, and the legacy indexed palette. "Automatic" (the
 * window's own text and background) reads as no color at all, so a cell that
 * never chose one follows the app's light or dark look.
 */
import { child, numAttr, percentAttr, type XmlNode } from './xml';

/** The Office default theme, in the order `theme="n"` counts (light 1, dark 1, light 2, dark 2, accents, links). */
const DEFAULT_THEME: readonly string[] = [
  'ffffff',
  '000000',
  'e7e6e6',
  '44546a',
  '4472c4',
  'ed7d31',
  'a5a5a5',
  'ffc000',
  '5b9bd5',
  '70ad47',
  '0563c1',
  '954f72',
];

/** The theme part's element for each `theme="n"`: dark and light are swapped against the part's own order. */
const THEME_SLOTS = [
  'lt1',
  'dk1',
  'lt2',
  'dk2',
  'accent1',
  'accent2',
  'accent3',
  'accent4',
  'accent5',
  'accent6',
  'hlink',
  'folHlink',
];

/** The palette `indexed="n"` counts, unless the workbook brings its own (0–7 repeat 8–15). */
const INDEXED: readonly string[] = (
  '000000 ffffff ff0000 00ff00 0000ff ffff00 ff00ff 00ffff ' +
  '000000 ffffff ff0000 00ff00 0000ff ffff00 ff00ff 00ffff ' +
  '800000 008000 000080 808000 800080 008080 c0c0c0 808080 ' +
  '9999ff 993366 ffffcc ccffff 660066 ff8080 0066cc ccccff ' +
  '000080 ff00ff ffff00 00ffff 800080 800000 008080 0000ff ' +
  '00ccff ccffff ccffcc ffff99 99ccff ff99cc cc99ff ffcc99 ' +
  '3366ff 33cccc 99cc00 ffcc00 ff9900 ff6600 666699 969696 ' +
  '003366 339966 003300 333300 993300 993366 333399 333333'
).split(' ');

const HEX6 = /^[0-9a-f]{6}$/i;

export interface Palette {
  readonly theme: readonly string[];
  readonly indexed: readonly string[];
}

/** The palette of a workbook: its theme part and the `colors` of its styles part, either may be missing. */
export function readPalette(theme: XmlNode | null, colors: XmlNode | undefined): Palette {
  const scheme = child(child(theme ?? undefined, 'themeElements'), 'clrScheme');
  const custom = child(colors, 'indexedColors')?.children.map((c) => c.attrs.rgb?.slice(-6) ?? '');
  return {
    theme: THEME_SLOTS.map((slot, i) => {
      const value = child(scheme, slot)?.children[0];
      const hex = value?.attrs.lastClr ?? value?.attrs.val ?? '';
      return HEX6.test(hex) ? hex.toLowerCase() : DEFAULT_THEME[i];
    }),
    indexed: INDEXED.map((hex, i) => {
      const own = custom?.[i] ?? '';
      return HEX6.test(own) ? own.toLowerCase() : hex;
    }),
  };
}

function toHsl([r, g, b]: readonly number[]): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) {
    return [0, 0, l];
  }
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}

function toRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) {
    return [l, l, l];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t: number): number => {
    const x = ((t % 1) + 1) % 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return [channel(h + 1 / 3), channel(h), channel(h - 1 / 3)];
}

const channelsOf = (hex: string): number[] => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

const hexOf = (rgb: readonly number[]): string =>
  rgb
    .map((c) =>
      Math.round(Math.max(0, Math.min(1, c)) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('');

/** `hex` with its luminance changed by `change`, the hue and saturation kept. */
function withLuminance(hex: string, change: (l: number) => number): string {
  const [h, s, l] = toHsl(channelsOf(hex));
  return hexOf(toRgb(h, s, Math.max(0, Math.min(1, change(l)))));
}

/** A tint from -1 (black) through 0 (unchanged) to 1 (white). */
function withTint(hex: string, tint: number): string {
  if (tint === 0) {
    return hex;
  }
  const t = Math.max(-1, Math.min(1, tint));
  return withLuminance(hex, (l) => (t < 0 ? l * (1 + t) : l * (1 - t) + t));
}

/**
 * A spreadsheet color element (`<color rgb|theme|indexed|auto>`) as `#rrggbb`,
 * or null when it is automatic or names no color.
 */
export function sheetColor(node: XmlNode | undefined, palette: Palette): string | null {
  return node ? sheetColorOf(node.attrs, palette) : null;
}

/** {@link sheetColor} from the element's attributes alone. */
function sheetColorOf(attrs: Readonly<Record<string, string>>, palette: Palette): string | null {
  const tint = numAttr(attrs.tint) ?? 0;
  if (attrs.rgb !== undefined) {
    const hex = attrs.rgb.slice(-6);
    return HEX6.test(hex) ? `#${withTint(hex.toLowerCase(), tint)}` : null;
  }
  const theme = numAttr(attrs.theme);
  if (theme !== null) {
    const hex = palette.theme[theme];
    return hex === undefined ? null : `#${withTint(hex, tint)}`;
  }
  const indexed = numAttr(attrs.indexed);
  // 64 and 65 are the system's window text and window background.
  const hex = indexed === null ? undefined : palette.indexed[indexed];
  return hex === undefined ? null : `#${withTint(hex, tint)}`;
}

/** A color of the theme, by its place in {@link Palette.theme}, with a tint. */
export const themeColor = (palette: Palette, place: number, tint = 0): string =>
  `#${withTint(palette.theme[place], tint)}`;

/** Whether a text color element is only the window's own: automatic, or the theme's or palette's black. */
export function isAutomaticText(node: XmlNode, palette: Palette): boolean {
  const { rgb, theme, indexed, tint } = node.attrs;
  if (rgb !== undefined) {
    return /^(?:ff|00)?000000$/i.test(rgb);
  }
  if (theme !== undefined) {
    return theme === '1' && (numAttr(tint) ?? 0) === 0 && palette.theme[1] === '000000';
  }
  return indexed === undefined || indexed === '64' || indexed === '8' || indexed === '0';
}

// ----- DrawingML -----

/** The theme colors DrawingML names, as an index into {@link Palette.theme}. */
const SCHEME_INDEX: Readonly<Record<string, number>> = {
  lt1: 0,
  bg1: 0,
  dk1: 1,
  tx1: 1,
  lt2: 2,
  bg2: 2,
  dk2: 3,
  tx2: 3,
  accent1: 4,
  accent2: 5,
  accent3: 6,
  accent4: 7,
  accent5: 8,
  accent6: 9,
  hlink: 10,
  folHlink: 11,
};

/** The preset names a drawing is likely to use; any other preset reads as no color. */
const PRESET: Readonly<Record<string, string>> = {
  black: '000000',
  white: 'ffffff',
  red: 'ff0000',
  green: '008000',
  blue: '0000ff',
  yellow: 'ffff00',
  gray: '808080',
  grey: '808080',
  orange: 'ffa500',
  purple: '800080',
};

/**
 * The color a DrawingML fill holds (`<a:solidFill>`'s child), as `#rrggbb`,
 * or null when it is one this reader does not resolve. Transparency is left out.
 */
export function drawingColor(fill: XmlNode | undefined, palette: Palette): string | null {
  const node = fill?.children[0];
  if (!node) {
    return null;
  }
  const { val = '', lastClr } = node.attrs;
  let hex: string | undefined;
  switch (node.name) {
    case 'srgbClr':
      hex = val;
      break;
    case 'sysClr':
      hex = lastClr ?? (val === 'window' ? 'ffffff' : '000000');
      break;
    case 'schemeClr':
      hex = palette.theme[SCHEME_INDEX[val] ?? -1];
      break;
    case 'prstClr':
      hex = PRESET[val];
      break;
  }
  if (hex === undefined || !HEX6.test(hex)) {
    return null;
  }
  let out = hex.toLowerCase();
  for (const change of node.children) {
    const amount = (percentAttr(change.attrs.val) ?? 0) / 100;
    switch (change.name) {
      case 'lumMod':
        out = withLuminance(out, (l) => l * amount);
        break;
      case 'lumOff':
        out = withLuminance(out, (l) => l + amount);
        break;
      case 'shade':
        out = hexOf(channelsOf(out).map((c) => c * amount));
        break;
      case 'tint':
        out = hexOf(channelsOf(out).map((c) => c * amount + (1 - amount)));
        break;
    }
  }
  return `#${out}`;
}
