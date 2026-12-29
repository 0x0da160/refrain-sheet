// SPDX-License-Identifier: MIT
/**
 * The modules scripts/lib/packed-data.mjs makes: data as raw DEFLATE in Base64,
 * and its size in bytes once unpacked. `unpack` (src/core/unpack.ts) reads one.
 */
declare module 'packed:*' {
  export const size: number;
  export const data: string;
}
