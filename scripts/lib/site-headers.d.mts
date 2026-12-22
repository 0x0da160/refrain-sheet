// SPDX-License-Identifier: MIT
type Headers = Readonly<Record<string, string>>;

export declare const HEADERS_FILE: string;
export declare const APP_HEADERS: Headers;

export declare function landingHeaders(inline: {
  scripts: Iterable<string>;
  styles: Iterable<string>;
}): Record<string, string>;
export declare function headersFile(rules: Array<[string, Headers]>): string;
export declare function headersForEveryAddress(text: string): Record<string, string>;
