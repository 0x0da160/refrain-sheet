// SPDX-License-Identifier: MIT
export interface Declaration {
  property: string;
  value: string;
  line: number;
  selectors: string[];
  atRules: string[];
}
export declare function blankComments(css: string): string;
export declare function readDeclarations(css: string): Declaration[];
export declare function splitSelectors(list: string): string[];
export declare function subjectOf(selector: string): string;
