// SPDX-License-Identifier: MIT
/** The pictures that cells of an edited `.xlsx` file already stand for, which its other cells can get too. */
import { valuePicture } from '../../../formula/picture-value';
import type { FormulaValue } from '../../../formula/value';
import type { ImageStore } from '../../../workbook/sheet/images';
import type { RichValues } from '../read/rich-values';

export class FiledPictures {
  /** The first `vm` of each picture with its text; read once a cell asks. */
  private numbers: Map<string, number> | null = null;

  constructor(
    private readonly rich: RichValues,
    /** The pictures of the workbook, those of the file among them. */
    private readonly images: ImageStore,
  ) {}

  /** The `vm` of a cell with this value, or undefined when it stands for no picture the file has. */
  numberOf(value: FormulaValue): number | undefined {
    const id = valuePicture(value);
    if (id === null || value.type !== 'string') {
      return undefined;
    }
    this.numbers ??= this.read();
    return this.numbers.get(keyOf(id, value.value));
  }

  private read(): Map<string, number> {
    const numbers = new Map<string, number>();
    for (let vm = 1; vm <= this.rich.count; vm++) {
      const held = this.rich.at(vm);
      if (held && 'picture' in held) {
        const key = keyOf(this.images.add(held.picture), held.alt);
        if (!numbers.has(key)) numbers.set(key, vm);
      }
    }
    return numbers;
  }
}

const keyOf = (id: string, alt: string): string => `${id} ${alt}`;
