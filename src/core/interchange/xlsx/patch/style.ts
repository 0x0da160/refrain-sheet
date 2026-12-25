// SPDX-License-Identifier: MIT
/**
 * Gives the cells of a file other looks: each {@link FormatChange} made to a
 * cell format the file has comes to a format of its own, put behind those in
 * the styles part. No format, font, fill or border of the file changes,
 * because other cells, named styles and tables use them.
 */
import { type BorderSide, diagonalValue } from '../../../workbook/cell/style';
import type { ConditionalStyle } from '../../../workbook/conditional/rule';
import type { DisplayLanguageId } from '../../../workbook/display-language';
import type { TableLook } from '../../../workbook/table/look';
import type { FormatChange } from '../format-change';
import { numberFormatCode, type ReadNumberFormat, readNumberFormat } from '../number-format';
import {
  type ElementSpan,
  opened,
  placeFor,
  prefixed,
  prefixOf,
  putTogether,
  setChild,
  type Splice,
  spliced,
  takeApart,
  withAttr,
} from '../raw-xml';
import {
  argb,
  type BaseFont,
  borderLine,
  charset,
  diagonalAttrs,
  differentialFormat,
  fillElement,
  FIRST_CUSTOM_FORMAT,
  GRAY_FILL,
  layoutAttrs,
  NO_FILL,
  scriptElement,
  STANDARD_FORMATS,
  tableElements,
  tableStyleElement,
  underlineElement,
} from '../write/styles';
import type { StyleSheet } from '../read/styles';
import { numAttr, tag, XmlScanner } from '../xml';

/** The lists of the styles part, in the order the format wants them. */
const LISTS = [
  'numFmts',
  'fonts',
  'fills',
  'borders',
  'cellStyleXfs',
  'cellXfs',
  'cellStyles',
  'dxfs',
  'tableStyles',
  'colors',
  'extLst',
] as const;
type ListName = 'numFmts' | 'fonts' | 'fills' | 'borders' | 'cellXfs' | 'dxfs' | 'tableStyles';

const FONT_ORDER = [
  'b',
  'i',
  'strike',
  'condense',
  'extend',
  'outline',
  'shadow',
  'u',
  'vertAlign',
  'sz',
  'color',
  'name',
  'family',
  'charset',
  'scheme',
];
const BORDER_ORDER = ['start', 'left', 'end', 'right', 'top', 'bottom', 'diagonal', 'vertical', 'horizontal'];
const FORMAT_ORDER = ['alignment', 'protection', 'extLst'];

const SIDES: ReadonlyArray<readonly [BorderSide, name: string, strictName: string]> = [
  ['borderLeft', 'left', 'start'],
  ['borderRight', 'right', 'end'],
  ['borderTop', 'top', 'top'],
  ['borderBottom', 'bottom', 'bottom'],
];

/** The most cell formats an application reads. */
const MAX_FORMATS = 65_000;

/** One list of the part: the elements the file has, as it writes them, and those added. */
class RawList {
  private readonly index = new Map<string, number>();
  private readonly added: string[] = [];

  constructor(
    readonly name: ListName,
    /** Where the list is; null when the part has none. */
    private readonly at: (ElementSpan & { tag: string }) | null,
    private readonly items: readonly string[],
    /** What the first element is when there is none, which others may already name. */
    private readonly first: string,
  ) {
    items.forEach((item, i) => this.index.has(item) || this.index.set(item, i));
  }

  get size(): number {
    return this.items.length + this.added.length;
  }

  item(index: number): string {
    return this.items[index] ?? this.added[index - this.items.length] ?? this.first;
  }

  add(item: string): number {
    if (this.size === 0 && this.first !== '' && item !== this.first) {
      this.add(this.first);
    }
    let index = this.index.get(item);
    if (index === undefined) {
      index = this.size;
      this.added.push(item);
      this.index.set(item, index);
    }
    return index;
  }

  /** What puts the added elements into the part; `placeOf` says where a list it does not have belongs. */
  splice(prefix: string, placeOf: (name: ListName) => number): Splice[] {
    const { at, added, name, size } = this;
    if (added.length === 0) {
      return [];
    }
    const text = added.join('');
    const end = `</${prefix}${name}>`;
    if (!at) {
      const place = placeOf(name);
      return [
        { from: place, to: place, text: `${prefixed(`<${name} count="${size}">`, prefix)}${text}${end}` },
      ];
    }
    const newTag = opened(withAttr(at.tag, 'count', size));
    const tagTo = at.from + at.tag.length;
    return at.tag.endsWith('/>')
      ? [{ from: at.from, to: at.to, text: `${newTag}${text}${end}` }]
      : [
          { from: at.from, to: tagTo, text: newTag },
          { from: at.to - end.length, to: at.to - end.length, text },
        ];
  }
}

export class StylePatcher {
  /** The font of cells that name none. */
  readonly font: BaseFont;
  /** There is no room for another format: some cells did not get theirs. */
  full = false;
  private readonly numbers: ReadNumberFormat[];
  private readonly made = new WeakMap<FormatChange, Map<number, number>>();

  private constructor(
    private readonly src: string,
    private readonly prefix: string,
    private readonly rootTo: number,
    private readonly elements: readonly ElementSpan[],
    private readonly lists: Readonly<Record<ListName, RawList>>,
    styles: StyleSheet,
    private readonly language: DisplayLanguageId,
  ) {
    this.numbers = styles.formats.map((format) => format.number);
    this.font = { name: styles.defaultFont.family ?? 'Arial', size: styles.defaultFont.size };
  }

  /** For the styles part `src`, which reads as `styles`; null when it is not one that can be added to. */
  static open(src: string, styles: StyleSheet, language: DisplayLanguageId): StylePatcher | null {
    const scan = new XmlScanner(src);
    if (!scan.next() || scan.closing || scan.empty || scan.name !== 'styleSheet') {
      return null;
    }
    const prefix = prefixOf(src.slice(scan.from, scan.to));
    const rootTo = scan.to;
    const elements: ElementSpan[] = [];
    while (scan.next() && !scan.closing) {
      const { name, from } = scan;
      scan.skipElement();
      elements.push({ name, from, to: scan.to });
    }
    if (scan.truncated || !scan.closing) {
      return null;
    }
    const list = (name: ListName, first: string): RawList | null => {
      const at = elements.find((element) => element.name === name);
      if (!at) {
        return new RawList(name, null, [], prefixed(first, prefix));
      }
      const xml = src.slice(at.from, at.to);
      const own = new XmlScanner(xml);
      own.next();
      const tagText = xml.slice(0, own.to);
      // A closing tag written with a space in it, or a prefix of its own, is none this can add in front of.
      return own.empty || xml.endsWith(`</${prefix}${name}>`)
        ? new RawList(
            name,
            { ...at, tag: tagText },
            takeApart(xml).children.map((child) => child.xml),
            prefixed(first, prefix),
          )
        : null;
    };
    const [numFmts, fonts, fills, borders, cellXfs, dxfs, tableStyles] = [
      list('numFmts', ''),
      list('fonts', '<font/>'),
      list('fills', NO_FILL),
      list('borders', '<border/>'),
      list('cellXfs', '<xf/>'),
      list('dxfs', ''),
      list('tableStyles', ''),
    ];
    return numFmts && fonts && fills && borders && cellXfs && dxfs && tableStyles
      ? new StylePatcher(
          src,
          prefix,
          rootTo,
          elements,
          { numFmts, fonts, fills, borders, cellXfs, dxfs, tableStyles },
          styles,
          language,
        )
      : null;
  }

  /** The number format of the cell format `format`. */
  number(format: number): ReadNumberFormat | undefined {
    return this.numbers[format];
  }

  /** The cell format `from` with `change` made to it. */
  format(from: number, change: FormatChange): number {
    let made = this.made.get(change);
    if (!made) {
      made = new Map();
      this.made.set(change, made);
    }
    let format = made.get(from);
    if (format === undefined) {
      format = this.changed(from, change);
      made.set(from, format);
    }
    return format;
  }

  /** The differential format for the looks of a conditional format. */
  differentialIndex(style: ConditionalStyle): number {
    return this.lists.dxfs.add(prefixed(`<dxf>${this.differential(style)}</dxf>`, this.prefix));
  }

  /** What stands in the differential format for `style`. */
  differential(style: ConditionalStyle): string {
    const code = style.numberFormat && numberFormatCode(style.numberFormat, this.language);
    return differentialFormat(style, this.language, () => this.numberId(code ?? ''));
  }

  /** Add a table style called `name` that looks like `look`. */
  addTableStyle(name: string, look: TableLook): void {
    const { dxfs, tableStyles } = this.lists;
    const elements = tableElements(look, (dxf) => dxfs.add(prefixed(dxf, this.prefix)));
    tableStyles.add(prefixed(tableStyleElement(name, elements), this.prefix));
  }

  /** The part with the formats added, or null when there are none. */
  xml(): string | null {
    const { src, prefix, elements, rootTo } = this;
    const splices = Object.values(this.lists).flatMap((list) =>
      list.splice(prefix, (name) => placeFor(name, LISTS, elements, rootTo)),
    );
    return splices.length === 0 ? null : spliced(src, splices).join('');
  }

  private changed(from: number, change: FormatChange): number {
    const { cellXfs, fonts, fills, borders } = this.lists;
    const xf = takeApart(cellXfs.item(from));
    let number = this.numbers[from];
    const set = (id: string, apply: string, value: number): void => {
      xf.tag = withAttr(withAttr(xf.tag, id, value), apply, 1);
    };
    const idOf = (id: string): number => {
      const scan = new XmlScanner(xf.tag);
      scan.next();
      return numAttr(scan.attr(id)) ?? 0;
    };
    if (change.font) {
      set('fontId', 'applyFont', fonts.add(this.fontWith(fonts.item(idOf('fontId')), change.font)));
    }
    if (change.fill !== undefined) {
      const fill = fillElement(change.fill) ?? NO_FILL;
      if (fills.size < 2) {
        fills.add(prefixed(GRAY_FILL, this.prefix)); // the second one means this whatever a file says
      }
      set('fillId', 'applyFill', fills.add(prefixed(fill, this.prefix)));
    }
    if (change.borders || change.diagonal) {
      const border = takeApart(borders.item(idOf('borderId')));
      if (change.diagonal) {
        const { diagonalUp, diagonalDown } = diagonalAttrs(change.diagonal);
        border.tag = withAttr(withAttr(border.tag, 'diagonalUp', diagonalUp), 'diagonalDown', diagonalDown);
        setChild(border, BORDER_ORDER, 'diagonal', borderLine('diagonal', diagonalValue(change.diagonal)));
      }
      for (const [side, name, strictName] of SIDES) {
        const line = change.borders?.[side];
        if (line !== undefined) {
          const own = border.children.some((child) => child.name === strictName) ? strictName : name;
          setChild(border, BORDER_ORDER, own, borderLine(own, line));
        }
      }
      set('borderId', 'applyBorder', borders.add(putTogether(border)));
    }
    if (change.number !== undefined) {
      const code = change.number === null ? 'General' : numberFormatCode(change.number, this.language);
      set('numFmtId', 'applyNumberFormat', this.numberId(code));
      number = readNumberFormat(code, this.language);
    }
    this.align(xf, change);
    if (change.unlocked !== undefined) {
      const known = xf.children.find((child) => child.name === 'protection');
      const element = known ? takeApart(known.xml).tag : '<protection>';
      const bare = withAttr(element, 'locked', change.unlocked ? 0 : undefined).replace(/^<[^\s/>]+:/, '<');
      setChild(xf, FORMAT_ORDER, 'protection', bare === '<protection>' ? null : `${bare.slice(0, -1)}/>`);
      xf.tag = withAttr(xf.tag, 'applyProtection', 1);
    }
    if (cellXfs.size >= MAX_FORMATS) {
      this.full = true;
      return from;
    }
    const format = cellXfs.add(putTogether(xf));
    this.numbers[format] ??= number;
    return format;
  }

  private align(xf: ReturnType<typeof takeApart>, { layout, vertical, wrap }: FormatChange): void {
    if (layout === undefined && vertical === undefined && wrap === undefined) {
      return;
    }
    const known = xf.children.find((child) => child.name === 'alignment');
    let align = known ? takeApart(known.xml).tag : `<alignment>`;
    for (const [name, value] of Object.entries(layout ? layoutAttrs(layout) : {})) {
      align = withAttr(align, name, value);
    }
    if (vertical !== undefined) {
      align = withAttr(align, 'vertical', vertical ?? undefined);
    }
    if (wrap !== undefined) {
      align = withAttr(align, 'wrapText', wrap ? 1 : undefined);
    }
    const bare = align.replace(/^<[^\s/>]+:/, '<');
    setChild(xf, FORMAT_ORDER, 'alignment', bare === '<alignment>' ? null : `${bare.slice(0, -1)}/>`);
    xf.tag = withAttr(xf.tag, 'applyAlignment', 1);
  }

  private fontWith(xml: string, change: NonNullable<FormatChange['font']>): string {
    const font = takeApart(xml);
    const put = (name: string, element: string | null): void => setChild(font, FONT_ORDER, name, element);
    const { bold, italic, underline, doubleUnderline, strike, script, textColor, fontFamily, fontSize } =
      change;
    if (bold !== undefined) put('b', bold ? '<b/>' : null);
    if (italic !== undefined) put('i', italic ? '<i/>' : null);
    if (strike !== undefined) put('strike', strike ? '<strike/>' : null);
    if (script !== undefined) put('vertAlign', scriptElement(script) || null);
    if (underline !== undefined || doubleUnderline !== undefined) {
      const lines = underlineElement({
        underline: underline !== null,
        doubleUnderline: doubleUnderline === true,
      });
      put('u', lines || null);
    }
    if (textColor !== undefined) {
      put('color', textColor === null ? null : tag('color', { rgb: argb(textColor) }));
    }
    if (fontSize !== undefined) put('sz', tag('sz', { val: fontSize ?? this.font.size }));
    if (fontFamily !== undefined) {
      const name = fontFamily ?? this.font.name;
      put('name', tag('name', { val: name }));
      put('family', null);
      put('charset', charset(name) || null);
      put('scheme', null); // a font of the theme would win over the name
    }
    return putTogether(font);
  }

  private numberId(code: string): number {
    const standard = STANDARD_FORMATS[code];
    if (standard !== undefined) {
      return standard;
    }
    const { numFmts } = this.lists;
    let last = FIRST_CUSTOM_FORMAT - 1;
    for (let i = 0; i < numFmts.size; i++) {
      const scan = new XmlScanner(numFmts.item(i));
      scan.next();
      const id = numAttr(scan.attr('numFmtId')) ?? 0;
      if (scan.attr('formatCode') === code) {
        return id;
      }
      last = Math.max(last, id);
    }
    numFmts.add(prefixed(tag('numFmt', { numFmtId: last + 1, formatCode: code }), this.prefix));
    return last + 1;
  }
}
