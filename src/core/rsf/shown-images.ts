// SPDX-License-Identifier: MIT
/** Which pictures of a workbook its `.rsf` file has: those its worksheets show, or print beside the cells. */
import { cellPictureIds } from '../workbook/cell-pictures';
import type { ImageStore, SheetImageEntry } from '../workbook/sheet/images';
import type { Worksheet } from '../workbook/worksheet';
import type { RsfWorksheetData } from './codec';

/**
 * The pictures of the worksheets: those in their cells, and then of each its
 * objects' and its pages' and the one behind the cells, in the order they are first shown. An object or a
 * place whose picture is missing (never expected) is left out of
 * `entries`, the worksheets as they are written, rather than written as a
 * reference the reader would reject.
 */
export function shownImages(
  images: ImageStore,
  sheets: readonly Worksheet[],
  entries: readonly RsfWorksheetData[],
): SheetImageEntry[] {
  const shown = new Set(images.size > 0 ? sheets.flatMap((sheet) => [...cellPictureIds(sheet)]) : []);
  const isHere = ({ image }: { image?: string }): boolean => {
    if (image !== undefined && images.get(image)) shown.add(image);
    return image === undefined || images.get(image) !== undefined;
  };
  for (const entry of entries) {
    const objects = entry.objects?.filter(isHere);
    if (objects?.length === 0) {
      delete entry.objects;
    } else if (objects && objects.length !== entry.objects?.length) {
      entry.objects = objects;
    }
    const { pictures } = entry.pageSetup ?? {};
    const kept = pictures?.filter(isHere);
    if (kept && kept.length !== pictures?.length) {
      entry.pageSetup = { ...entry.pageSetup, pictures: kept };
    }
    if (!isHere({ image: entry.background })) {
      delete entry.background;
    }
  }
  return images.entries(shown);
}

/** A worksheet record with the ids of the pictures it shows changed as `renamed` says. */
export function renameImages(entry: RsfWorksheetData, renamed: Map<string, string>): RsfWorksheetData {
  if (renamed.size === 0) {
    return entry;
  }
  const named = <T extends { image?: string }>(own: T): T =>
    own.image !== undefined && renamed.has(own.image) ? { ...own, image: renamed.get(own.image) } : own;
  const { objects, pageSetup, background } = entry;
  return {
    ...entry,
    ...(background !== undefined && { background: named({ image: background }).image }),
    ...(objects && { objects: objects.map(named) }),
    ...(pageSetup?.pictures && { pageSetup: { ...pageSetup, pictures: pageSetup.pictures.map(named) } }),
  };
}
