// SPDX-License-Identifier: MIT
export interface Finding {
  line: number;
  property: string;
  value: string;
  message: string;
}
export declare function partsOf(componentCss: string[]): Set<string>;
export declare function checkStylesheet(css: string, parts?: Set<string>): Finding[];
