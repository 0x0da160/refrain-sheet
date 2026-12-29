// SPDX-License-Identifier: MIT
/**
 * Unpacks the data the build packs into the app (`packed:` modules,
 * scripts/lib/packed-data.mjs): the WebAssembly binaries and the texts. It is
 * all in the script itself, so nothing is fetched.
 */
import { inflate } from './inflate';

/** A `packed:` module, imported whole. */
export interface PackedData {
  readonly size: number;
  readonly data: string;
}

function bytesOf(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/** The browser's own raw DEFLATE decompression, or null where it has none. */
function inflateStream(): DecompressionStream | null {
  try {
    return new DecompressionStream('deflate-raw');
  } catch {
    return null;
  }
}

/** The bytes of `packed`. */
export async function unpack({ data, size }: PackedData): Promise<Uint8Array<ArrayBuffer>> {
  const bytes = bytesOf(data);
  const stream = inflateStream();
  if (!stream) {
    return inflate(bytes, size);
  }
  const writer = stream.writable.getWriter();
  // A failure here also fails the reading below, which is where it is reported.
  void writer.write(bytes).catch(() => undefined);
  void writer.close().catch(() => undefined);
  return new Uint8Array(await new Response(stream.readable).arrayBuffer());
}
