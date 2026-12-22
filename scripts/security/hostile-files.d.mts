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
}
export declare function hostileFiles(canary: string): HostileFile[];
