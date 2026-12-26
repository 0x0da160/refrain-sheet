// SPDX-License-Identifier: MIT
/**
 * The pictures above and below the cells of a printed page, in an `.xlsx`
 * file. A text says where one is by `&G`, and a part of shapes, written as in
 * the first versions of the format, says which: its shape for the header on
 * the left is called `LH`, the one for the footer in the center of even pages
 * `CFEVEN`. `../write/page-pictures.ts` writes them.
 */
import {
  type PagePicture,
  type PageTextName,
  type PictureSpot,
  pictureSpots,
} from '../../../workbook/page-pictures';
import { type PageSetup, tidyPageSetup } from '../../../workbook/page-setup';
import { type ImageStore, MAX_FILE_IMAGES, type SheetImage } from '../../../workbook/sheet/images';
import type { ObjectCrop } from '../../../workbook/sheet/objects';
import type { LossLog } from '../losses';
import type { XlsxPackage } from '../package';
import { child, descendants, type XmlNode } from '../xml';
import { pictureOf } from './drawing';

export interface PagePictureSource {
  pack: XlsxPackage;
  /** The worksheet's part, and its name for the user. */
  path: string;
  sheet: string;
  doc: { images: ImageStore };
  pictures: Map<string, SheetImage | null>;
  losses: LossLog;
}

const TEXT_CODES: Readonly<Record<PageTextName, string>> = {
  ...{ header: 'H', footer: 'F' },
  ...{ firstHeader: 'HFIRST', firstFooter: 'FFIRST' },
  ...{ evenHeader: 'HEVEN', evenFooter: 'FEVEN' },
};

/** What the shape of the picture at a place is called. */
export const shapeName = ({ text, part }: PictureSpot): string => part[0].toUpperCase() + TEXT_CODES[text];

/** `setup` with the pictures its texts ask for, as far as the file has them. */
export function withPagePictures(
  setup: PageSetup,
  parts: ReadonlyMap<string, readonly XmlNode[]>,
  source: PagePictureSource,
): PageSetup {
  const { pack, path, losses, sheet } = source;
  const part = pack.partOf(path, parts.get('legacyDrawingHF')?.[0]?.attrs.id);
  const spots = part === null ? [] : pictureSpots(setup);
  const drawing = part === null || spots.length === 0 ? null : pack.xml(part);
  if (part === null || !drawing) {
    return setup;
  }
  const shapes = new Map(
    descendants(drawing, 'shape').map((shape) => [(shape.attrs.id ?? '').toUpperCase(), shape]),
  );
  const pictures = spots.flatMap((spot): PagePicture[] => {
    const shape = shapes.get(shapeName(spot));
    const own = shape && readPicture(shape, part, source);
    if (shape && !own) losses.add('headerPicture', sheet);
    return own ? [{ ...spot, ...own }] : [];
  });
  return tidyPageSetup({ ...setup, pictures });
}

function readPicture(
  shape: XmlNode,
  part: string,
  { pack, pictures, doc, losses, sheet }: PagePictureSource,
): Omit<PagePicture, keyof PictureSpot> | null {
  const data = child(shape, 'imagedata');
  const file = pack.partOf(part, data?.attrs.relid);
  const picture = file === null ? null : pictureOf(file, { pack, pictures });
  const [width, height] = [lengthOf(shape, 'width'), lengthOf(shape, 'height')];
  if (!data || !picture || width === 0 || height === 0) {
    return null;
  }
  const { opacity, isOther } = lookOf(data.attrs);
  if (isOther) losses.add('pictureDetail', sheet);
  const crop = cropOf(data.attrs);
  const image = doc.images.add(picture);
  if (doc.images.size > MAX_FILE_IMAGES) {
    return null;
  }
  return {
    ...{ image, width, height },
    ...(crop && { crop }),
    ...(opacity !== undefined && { opacity }),
  };
}

const POINTS: Readonly<Record<string, number>> = {
  ...{ pt: 1, px: 0.75, in: 72, cm: 72 / 2.54, mm: 72 / 25.4, pc: 12 },
};

/** A length of the shape's style, in points; 0 when it has none. */
function lengthOf({ attrs }: XmlNode, name: 'width' | 'height'): number {
  const found = new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([\\d.]+)(p[txc]|in|[cm]m)?`).exec(attrs.style ?? '');
  // A number without a unit is one of pixels.
  return found ? (Number(found[1]) || 0) * POINTS[found[2] ?? 'px'] : 0;
}

/** `6554f`, in 65536ths, or `.1`. */
function fraction(text: string | undefined, usual: number): number {
  const found = /^(-?[\d.]+)(f?)$/.exec(text ?? '');
  const value = found ? Number(found[1]) / (found[2] ? 65536 : 1) : usual;
  return Number.isFinite(value) ? value : usual;
}

function cropOf({ croptop, cropright, cropbottom, cropleft }: XmlNode['attrs']): ObjectCrop | null {
  const [top, right, bottom, left] = [croptop, cropright, cropbottom, cropleft].map((own) =>
    Math.max(0, Math.round(fraction(own, 0) * 10_000) / 100),
  );
  return top + right + bottom + left > 0 && top + bottom < 100 && left + right < 100
    ? { top, right, bottom, left }
    : null;
}

/**
 * The look of a picture. Its contrast (`gain`) and brightness (`blacklevel`)
 * turn each part x of a color into `gain * x + white - gain`: when `white` is
 * 1, that is the picture itself drawn over white paper with that opacity,
 * which is how it is washed out to be behind the cells.
 */
function lookOf({ gain, blacklevel, grayscale, bilevel }: XmlNode['attrs']): {
  opacity?: number;
  isOther: boolean;
} {
  const own = fraction(gain, 1);
  const white = 0.5 + fraction(blacklevel, 0) + own / 2;
  const isPale = own >= 0 && own < 1 && Math.abs(white - 1) < 0.02;
  const isChanged = own !== 1 || fraction(blacklevel, 0) !== 0;
  return {
    ...(isPale && { opacity: own }),
    isOther: (isChanged && !isPale) || isOn(grayscale) || isOn(bilevel),
  };
}

const isOn = (value: string | undefined): boolean => /^t/i.test(value ?? '');
