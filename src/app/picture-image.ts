// SPDX-License-Identifier: MIT
/** A picture of a workbook as something the browser draws. */
import { bytesToBase64, type SheetImage } from '../core/workbook/sheet/images';

const dataUrls = new WeakMap<Uint8Array, string>();

/** A picture as a `data:` URL (the only image source the offline policy allows), made once per picture. */
export function imageDataUrl(image: SheetImage): string {
  let url = dataUrls.get(image.bytes);
  if (url === undefined) {
    url = `data:${image.type};base64,${bytesToBase64(image.bytes)}`;
    dataUrls.set(image.bytes, url);
  }
  return url;
}

/** The picture at `url` ready to be drawn on a canvas, or null when the browser cannot show it. */
export async function loadedImage(url: string): Promise<HTMLImageElement | null> {
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } catch {
    return null;
  }
  return image;
}
