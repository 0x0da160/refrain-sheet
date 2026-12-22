// SPDX-License-Identifier: MIT
export interface Finding {
  tool: string;
  rule: string;
  where: string;
  line?: number;
  detail: string;
}
export interface AcceptedFinding {
  tool: string;
  rule: string;
  where: string;
  reason: string;
  reviewBy: string;
}
export function fromGitleaks(report: readonly object[]): Finding[];
export function fromOsv(report: object): Finding[];
export function fromZizmor(report: readonly object[]): Finding[];
export function compareFindings(
  findings: readonly Finding[],
  accepted: readonly AcceptedFinding[],
  today: string,
  ran: readonly string[],
): {
  unexpected: Finding[];
  stale: AcceptedFinding[];
  overdue: AcceptedFinding[];
  malformed: AcceptedFinding[];
};
export function countByRule(findings: ReadonlyArray<{ tool: string; rule: string }>): string[];
