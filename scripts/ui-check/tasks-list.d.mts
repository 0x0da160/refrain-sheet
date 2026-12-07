// SPDX-License-Identifier: MIT
export interface UiTask {
  id: string;
  title: string;
  doc: 'home' | 'csv' | 'rsf';
  size?: 'desktop' | 'laptop' | 'tablet' | 'phone';
  run: (app: unknown) => Promise<void>;
  check: (app: unknown, ctx: unknown) => Promise<string | null>;
}
export declare const TASK_ROWS: string[][];
export declare const TASKS: UiTask[];
