// SPDX-License-Identifier: MIT
export declare const KLM: { K: number; P: number; B: number; H: number; M: number };
export interface RecordedAction {
  kind: 'click' | 'key' | 'type' | 'select' | 'choose';
  target?: string;
  keys?: string;
  text?: string;
  value?: string;
  /** Whether a side panel was open once the action was done. */
  panel?: boolean;
}
export declare function countSteps(actions: RecordedAction[]): {
  clicks: number;
  keys: number;
  typed: number;
  total: number;
};
export declare function estimateSeconds(actions: RecordedAction[], options?: { touch?: boolean }): number;
export declare function actionSeconds(actions: RecordedAction[], options?: { touch?: boolean }): number[];
export declare function panelTime(
  actions: RecordedAction[],
  options?: { touch?: boolean },
): { seconds: number; steps: number; openAtEnd: boolean };
