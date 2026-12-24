// SPDX-License-Identifier: MIT
export interface HostileFile {
  name: string;
  bytes: Uint8Array;
  /** Whether the application must open it; otherwise it must refuse it. */
  opens: boolean;
  /** Text the page must show once it is open. */
  shows?: string;
  /** The application shows a warning about the file's bytes before opening it. */
  notice?: boolean;
  /** Its first cell has a link that must not be followed; the application shows where it leads. */
  link?: boolean;
}
export declare function hostileFiles(canary: string): HostileFile[];
