// SPDX-License-Identifier: MIT
// Types for catalog.js, a plain build-time module (see its header).

export interface Sample {
  file: string;
  encoding: 'utf-8' | 'shift_jis';
  eol: '\r\n' | '\n';
  records: string[];
}

export declare const GUIDES: string[];
export declare const SAMPLES: Record<string, Record<'ja' | 'en', Sample>>;
export declare function sampleText(sample: Sample): string;
export declare function sampleBytes(sample: Sample): Uint8Array;
