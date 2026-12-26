// SPDX-License-Identifier: MIT
/** The pictures of a workbook as parts of the `.xlsx` file being written, each there once. */
import type { ImageStore, SheetImage, SheetImageType } from '../../../workbook/sheet/images';
import type { PackageWriter } from './package';

/** A picture in the file: its part and, for a drawing, the original beside it. */
export interface PicturePart {
  bitmap: string;
  svg?: string;
}

/** The endings of the parts for pictures of the types the format has. */
export const PICTURE_ENDINGS: Readonly<Partial<Record<SheetImageType, string>>> = {
  'image/png': 'png',
  'image/jpeg': 'jpeg',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
};

export class WrittenPictures {
  private readonly parts = new Map<string, PicturePart | null>();

  constructor(
    private readonly images: ImageStore,
    private readonly pack: PackageWriter,
    /** A picture as PNG, for the types the format does not have, or null when it cannot be drawn. */
    private readonly toPng: (image: SheetImage) => Promise<Uint8Array | null>,
  ) {}

  /** The picture `id` in the file, added the first time it is asked for; null when it cannot be. */
  async of(id: string): Promise<PicturePart | null> {
    const known = this.parts.get(id);
    if (known !== undefined) {
      return known;
    }
    const image = this.images.get(id);
    const ending = image && PICTURE_ENDINGS[image.type];
    const bytes = !image ? null : ending ? image.bytes : await this.toPng(image);
    let made: PicturePart | null = null;
    if (image && bytes) {
      const name = `xl/media/image${this.parts.size + 1}`;
      made = { bitmap: `${name}.${ending ?? 'png'}` };
      this.pack.add(made.bitmap, 'image', bytes);
      if (image.type === 'image/svg+xml') {
        made.svg = `${name}.svg`;
        this.pack.add(made.svg, 'image', image.bytes);
      }
    }
    this.parts.set(id, made);
    return made;
  }
}
