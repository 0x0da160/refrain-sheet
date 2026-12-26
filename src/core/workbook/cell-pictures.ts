// SPDX-License-Identifier: MIT
/** Which pictures of a workbook its cells show: those `PICTURE` names in a formula (`../formula/picture-value.ts`). */
import { picturesInFormula } from '../formula/picture-value';
import type { Workbook } from './workbook';
import type { Worksheet } from './worksheet';

/** The ids of the pictures the formulas of `sheet` name, each once. */
export function cellPictureIds(sheet: Worksheet): Set<string> {
  const ids = new Set<string>();
  for (const { col, start } of sheet.formulas.runs().flat()) {
    // The cells of a run differ in what they refer to, never in a text.
    for (const id of picturesInFormula(sheet.getValue(start, col))) ids.add(id);
  }
  return ids;
}

/** Give `target` the pictures that the formulas among `inputs` name and it lacks, from whichever of `books` has them. */
export function bringPictures(
  target: PictureHolder,
  inputs: readonly (readonly string[])[],
  books: readonly PictureHolder[],
): void {
  for (const id of new Set(inputs.flat().flatMap(picturesInFormula))) {
    const image = target.images.get(id)
      ? undefined
      : books.find(({ images }) => images.get(id))?.images.get(id);
    if (image) target.images.add(image);
  }
}

type PictureHolder = Pick<Workbook, 'images'>;
