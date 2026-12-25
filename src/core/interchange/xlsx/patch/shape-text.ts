// SPDX-License-Identifier: MIT
/**
 * Changes to the text of a shape in a drawing part. Each character that stays
 * keeps the properties it has in the file, also those the app does not know,
 * and a new one takes over those of the text whose place it takes.
 */
import type { RunFormat } from '../../../workbook/rich-text';
import { charLooks, originsOf, TEXT_LOOKS } from '../../../workbook/sheet/object-text';
import { objectDefaults, type SheetObject } from '../../../workbook/sheet/objects';
import { innerText, onTag, withText } from '../move/xml';
import { onChild, pieceOf, putTogether, type RawChild, takeApart, withAttr, within } from '../raw-xml';
import { ALIGN, bodyAttrs, fontXml, lookAttrs, paint } from '../write/shape';
import { escapeXml } from '../xml';
import { FILLS, type Fitting, FONT_ORDER } from './fitting';

const RUNS = ['r', 'fld', 'br'];
const RUN_ORDER = ['rPr', 'pPr', 't'];
const PARAGRAPH_ORDER = ['pPr', 'r', 'br', 'fld', 'm', 'endParaRPr'];
/** What a look of the app is made of in the file; `script` and the second underline are only in parts of a text. */
const LOOKS = [...TEXT_LOOKS, 'doubleUnderline', 'script'] as const;
type Look = (typeof LOOKS)[number];

const OFF: Readonly<Partial<Record<string, string | number>>> = {
  ...{ b: 0, i: 0, u: 'none', strike: 'noStrike', baseline: 0 },
};
const ATTRS: Readonly<Partial<Record<Look, string>>> = {
  ...{ fontSize: 'sz', bold: 'b', italic: 'i', strike: 'strike', script: 'baseline' },
  ...{ underline: 'u', doubleUnderline: 'u' },
};

/** A character of a text in the file; `piece` is the element it is in, null for the end of a paragraph. */
interface Letter {
  paragraph: number;
  piece: RawChild | null;
}

/** The place of a character of the text as it is now. */
interface Place extends Letter {
  char: string;
  /** Whether it is the character of the file itself, not one that took its place. */
  isKept: boolean;
  /** What is different about its look from that of `piece`, and how it looks. */
  news: readonly Look[];
  look: RunFormat;
}

const pieceText = ({ name, xml }: RawChild): string =>
  name === 'br' ? '\n' : innerText(takeApart(xml).children.find((child) => child.name === 't')?.xml);

const newsOf = (was: RunFormat, now: RunFormat): Look[] =>
  LOOKS.filter((key) => (was[key] || undefined) !== (now[key] || undefined));

/** The place of each character of `now`: that of the file's own, or of the first one it is typed over. */
function placesOf(paragraphs: readonly RawChild[][], before: SheetObject, now: SheetObject): Place[] {
  const letters: Letter[] = [];
  let old = '';
  for (const [paragraph, children] of paragraphs.entries()) {
    if (paragraph > 0) {
      old += '\n';
      letters.push({ paragraph: paragraph - 1, piece: null });
    }
    for (const piece of children.filter(({ name }) => RUNS.includes(name))) {
      const text = pieceText(piece);
      old += text;
      for (let i = 0; i < text.length; i += 1) letters.push({ paragraph, piece });
    }
  }
  const text = now.text ?? '';
  const [was, is] = [charLooks(before), charLooks(now)];
  const plain: Letter = { paragraph: Math.max(0, paragraphs.length - 1), piece: null };
  return originsOf(old, text).map(({ from, isKept }, i): Place => ({
    ...(letters[from] ?? plain),
    ...{ char: text[i], isKept, look: is[i] },
    news: newsOf(was[Math.min(from, was.length - 1)] ?? {}, is[i]),
  }));
}

/** The properties `xml` of a piece of text with what is new about its look. */
function restyled(xml: string, look: RunFormat, news: readonly Look[], fitting: Fitting): string {
  let out = xml;
  const attrs: Readonly<Record<string, string | number | undefined>> = lookAttrs(look);
  for (const key of news) {
    const attr = ATTRS[key];
    if (attr !== undefined) {
      out = onTag(out, (tag) => withAttr(tag, attr, attrs[attr] ?? OFF[attr]));
    } else if (key === 'textColor') {
      out = onChild(out, FONT_ORDER, FILLS, () => fitting.child(paint(look.textColor ?? '#000000')));
    } else {
      const names = fontXml(look.fontFamily).match(/<[^>]*>/g) ?? [];
      ['latin', 'ea'].forEach((name, i) => {
        out = onChild(out, FONT_ORDER, name, () => (names[i] ? fitting.child(names[i]) : null));
      });
    }
  }
  return out;
}

/** An element under another name. */
function renamed(xml: string, name: string): string {
  const { tag, children } = takeApart(xml);
  return putTogether({ tag: tag.replace(/^(<(?:[^\s/>:]+:)?)[^\s/>]+/, `$1${name}`), children });
}

/** The properties of text at the end of a paragraph with `children`: its own, or those of its last piece. */
function endingOf(children: readonly RawChild[]): string | null {
  const own = children.find(({ name }) => name === 'endParaRPr');
  const last = children.filter(({ name }) => RUNS.includes(name)).pop();
  return own?.xml ?? (last ? pieceOf(last.xml, 'rPr') : null);
}

class Paragraphs {
  private readonly known: ReadonlyArray<{ xml: string; tag: string; children: RawChild[]; length: number }>;

  constructor(
    paragraphs: readonly string[],
    private readonly before: SheetObject,
    private readonly now: SheetObject,
    private readonly fitting: Fitting,
  ) {
    this.known = paragraphs.map((xml) => {
      const { tag, children } = takeApart(xml);
      const pieces = children.filter(({ name }) => RUNS.includes(name));
      return { xml, tag, children, length: pieces.reduce((sum, piece) => sum + pieceText(piece).length, 0) };
    });
  }

  /** The paragraphs of the text as it is now. */
  all(): string[] {
    const places = placesOf(
      this.known.map(({ children }) => children),
      this.before,
      this.now,
    );
    const out: string[] = [];
    let line: Place[] = [];
    for (const place of places) {
      // A break inside of a paragraph of the file stays one.
      if (place.char === '\n' && !(place.isKept && place.piece)) {
        out.push(this.paragraph(line, place));
        line = [];
      } else {
        line.push(place);
      }
    }
    out.push(this.paragraph(line, null));
    return out;
  }

  /** What is new about the look of text that is not there yet, at the end of a paragraph. */
  private get newsAtEnd(): Look[] {
    return newsOf(this.before as RunFormat, this.now as RunFormat);
  }

  private paragraph(line: readonly Place[], end: Place | null): string {
    const at = line[0]?.paragraph ?? end?.paragraph ?? this.known.length - 1;
    const known = this.known[at] ?? { xml: '<a:p/>', tag: '<a:p>', children: [], length: 0 };
    const isWhole =
      line.length === known.length &&
      line.every((place) => place.isKept && place.paragraph === at) &&
      (line.length > 0 || (end?.isKept ?? at === this.known.length - 1));
    const properties = known.children.filter(({ name }) => name === 'pPr');
    if (isWhole) {
      if (this.newsAtEnd.length === 0 && line.every(({ news }) => news.length === 0)) {
        return known.xml;
      }
      const children = known.children.flatMap((child): RawChild[] =>
        child.name === 'endParaRPr'
          ? [this.styled(child)]
          : RUNS.includes(child.name)
            ? this.pieces(line.filter(({ piece }) => piece === child))
            : [child],
      );
      return putTogether({ tag: known.tag, children });
    }
    const content = line.length > 0 ? this.pieces(line) : [this.ending(known.children)];
    return putTogether({ tag: known.tag, children: [...properties, ...content] });
  }

  private styled({ name, xml }: RawChild): RawChild {
    return { name, xml: restyled(xml, this.now as RunFormat, this.newsAtEnd, this.fitting) };
  }

  /** What an empty paragraph in the place of one with `children` says of text typed into it. */
  private ending(children: readonly RawChild[]): RawChild {
    const xml = endingOf(children) ?? this.fitting.fit('<a:endParaRPr/>');
    return this.styled({ name: 'endParaRPr', xml: renamed(xml, 'endParaRPr') });
  }

  /** The elements of the characters `line`: one for those next to each other that are in the same and look the same. */
  private pieces(line: readonly Place[]): RawChild[] {
    const out: RawChild[] = [];
    for (let from = 0, to = 0; from < line.length; from = to) {
      const { piece, look, news, paragraph } = line[from];
      while (
        to < line.length &&
        line[to].piece === piece &&
        (line[to].look === look || (news.length === 0 && line[to].news.length === 0))
      ) {
        to += 1;
      }
      const text = line
        .slice(from, to)
        .map(({ char }) => char)
        .join('');
      out.push(this.piece(piece, paragraph, text, look, news));
    }
    return out;
  }

  private piece(
    known: RawChild | null,
    paragraph: number,
    text: string,
    look: RunFormat,
    news: readonly Look[],
  ): RawChild {
    const isSame = known !== null && pieceText(known) === text;
    if (isSame && news.length === 0) {
      return known;
    }
    const styled = (xml: string): string =>
      news.length === 0
        ? xml
        : onChild(xml, RUN_ORDER, 'rPr', (own) => ({
            name: 'rPr',
            xml: restyled(own ?? this.fitting.fit('<a:rPr/>'), look, news, this.fitting),
          }));
    if (known && (isSame || known.name === 'r')) {
      const xml = isSame ? known.xml : within(known.xml, 't', (own) => withText(own, text));
      return { name: known.name, xml: styled(xml) };
    }
    // Part of a field, or typed where no text is: a plain piece with the look of what is there.
    const end = endingOf(this.known[paragraph]?.children ?? []);
    const properties = known ? pieceOf(known.xml, 'rPr') : end && renamed(end, 'rPr');
    return {
      name: 'r',
      xml: styled(this.fitting.fit(`<a:r>${properties ?? ''}<a:t>${escapeXml(text)}</a:t></a:r>`)),
    };
  }
}

/** The text body `body` of `before` as that of `now`. */
export function patchTextBody(body: string, before: SheetObject, now: SheetObject, fitting: Fitting): string {
  const { tag, children } = takeApart(body);
  const first = children.findIndex(({ name }) => name === 'p');
  const others = children.filter(({ name }) => name !== 'p');
  const known = children.flatMap(({ name, xml }) => (name === 'p' ? [xml] : []));
  let paragraphs = new Paragraphs(known, before, now, fitting).all();
  if (before.align !== now.align) {
    const algn = ALIGN[now.align ?? objectDefaults(now.kind).align];
    paragraphs = paragraphs.map((own) =>
      onChild(own, PARAGRAPH_ORDER, 'pPr', (properties) => ({
        name: 'pPr',
        xml: onTag(properties ?? fitting.fit('<a:pPr/>'), (open) => withAttr(open, 'algn', algn)),
      })),
    );
  }
  others.splice(first < 0 ? others.length : first, 0, ...paragraphs.map((xml) => ({ name: 'p', xml })));
  const whole = putTogether({ tag, children: others });
  const [was, is] = [bodyAttrs(before), bodyAttrs(now)];
  const changed = Object.keys(is).filter((name) => was[name] !== is[name]);
  return changed.length === 0
    ? whole
    : within(whole, 'bodyPr', (own) =>
        onTag(own, (open) => changed.reduce((out, name) => withAttr(out, name, is[name]), open)),
      );
}
