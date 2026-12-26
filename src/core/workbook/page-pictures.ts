// SPDX-License-Identifier: MIT
/**
 * The pictures above and below the cells of a printed page, such as a logo.
 * Each stands where the code `&G` is in the part of a text it belongs to
 * (`page-text.ts`); the picture itself is one of the workbook's
 * (`sheet/images.ts`).
 */
import type { PageSetup } from './page-setup';
import { PAGE_PARTS, type PagePart, partsOfPageText, readPageText } from './page-text';
import { cropValid, type ObjectCrop } from './sheet/objects';

/** The texts a page setup has: those of every page, and what the first and the even ones have instead. */
export const PAGE_TEXT_NAMES = [
  'header',
  'footer',
  'firstHeader',
  'firstFooter',
  'evenHeader',
  'evenFooter',
] as const;
export type PageTextName = (typeof PAGE_TEXT_NAMES)[number];

/** Where a page has a picture. */
export interface PictureSpot {
  readonly text: PageTextName;
  readonly part: PagePart;
}

export interface PagePicture extends PictureSpot {
  /** The id of the picture in the workbook. */
  readonly image: string;
  /** In points, as the sizes of the texts are. */
  readonly width: number;
  readonly height: number;
  /** What is cut off of each side, in percent, before it is fitted to its size. */
  readonly crop?: ObjectCrop;
  /** From 0 to 1: how much there is to see of a picture that is paler than its own, as one behind the cells is. */
  readonly opacity?: number;
}

/** The longest side of a picture, in points: more than any paper has. */
const MAX_SIDE = 5000;

/** What `setup` has above or below the cells, codes and all. */
export function pageTextNamed(setup: PageSetup, name: PageTextName): string {
  const side = /header$/i.test(name) ? 'header' : 'footer';
  const own = name.startsWith('first') ? setup.first : name.startsWith('even') ? setup.even : setup;
  return own?.[side] ?? '';
}

/** The places in the texts of `setup` that ask for a picture, whether it has one for them or not. */
export function pictureSpots(setup: PageSetup): PictureSpot[] {
  return PAGE_TEXT_NAMES.flatMap((text) => {
    const written = pageTextNamed(setup, text);
    if (!/&G/i.test(written)) {
      return [];
    }
    const parts = partsOfPageText(written);
    const asks = (part: PagePart): boolean =>
      readPageText(parts[part]).some((run) => typeof run.text !== 'string' && run.text.field === 'picture');
    return PAGE_PARTS.filter(asks).map((part) => ({ text, part }));
  });
}

export const pictureAt = (
  { pictures = [] }: PageSetup,
  { text, part }: PictureSpot,
): PagePicture | undefined => pictures.find((own) => own.text === text && own.part === part);

const side = (points: number): number => Math.round(Math.min(MAX_SIDE, points) * 100) / 100;

/** The pictures of `setup` that its texts ask for, in the order of their places. */
export function tidyPagePictures(setup: PageSetup): readonly PagePicture[] | undefined {
  if (!setup.pictures || setup.pictures.length === 0) {
    return undefined;
  }
  const kept = pictureSpots(setup).flatMap((spot): PagePicture[] => {
    const own = pictureAt(setup, spot);
    if (!own || !(side(own.width) > 0 && side(own.height) > 0)) {
      return [];
    }
    const { image, width, height, crop, opacity = 1 } = own;
    return [
      {
        ...{ ...spot, image, width: side(width), height: side(height) },
        ...(crop && cropValid(crop) ? { crop } : {}),
        ...(opacity >= 0 && opacity < 1 ? { opacity: Math.round(opacity * 1000) / 1000 } : {}),
      },
    ];
  });
  return kept.length > 0 ? kept : undefined;
}
