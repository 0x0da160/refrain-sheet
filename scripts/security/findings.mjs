// SPDX-License-Identifier: MIT
// Turns each scanner's report into one list of findings and compares it with
// docs/security-accepted.json. Pure functions, so tests cover the rules
// without running a scanner; ./scan.mjs does the running.
//
// A finding is { tool, rule, where, line?, detail }. `where` names the place
// in a way that survives unrelated edits (a file, a package version, or the
// commit a secret is in), so an accepted finding stays matched, while the same
// rule firing somewhere else is new. The matched secret itself never appears.

/**
 * @typedef {object} Finding
 * @property {string} tool
 * @property {string} rule
 * @property {string} where
 * @property {number} [line]
 * @property {string} detail
 */

/**
 * @typedef {object} AcceptedFinding
 * @property {string} tool
 * @property {string} rule
 * @property {string} where
 * @property {string} reason
 * @property {string} reviewBy
 */

/**
 * gitleaks JSON (run with --redact): `where` is its commit:file:rule:line fingerprint.
 *
 * @param {readonly object[]} report
 * @returns {Finding[]}
 */
export function fromGitleaks(report) {
  return report.map((leak) => ({
    tool: 'gitleaks',
    rule: leak.RuleID,
    where: leak.Fingerprint,
    detail: leak.Description,
  }));
}

/**
 * OSV-Scanner JSON: one finding per package version and advisory group.
 *
 * @param {object} report
 * @returns {Finding[]}
 */
export function fromOsv(report) {
  return (report.results ?? []).flatMap((result) =>
    result.packages.flatMap(({ package: pkg, groups, vulnerabilities }) =>
      groups.map((group) => ({
        tool: 'osv-scanner',
        rule: group.ids[0],
        where: `${pkg.ecosystem}:${pkg.name}@${pkg.version}`,
        detail: [
          group.max_severity ? `CVSS ${group.max_severity}` : null,
          vulnerabilities.find((v) => group.ids.includes(v.id))?.summary,
        ]
          .filter(Boolean)
          .join(' '),
      })),
    ),
  );
}

/**
 * zizmor JSON: `where` is the workflow file its primary location is in.
 *
 * @param {readonly object[]} report
 * @returns {Finding[]}
 */
export function fromZizmor(report) {
  return report
    .filter((finding) => !finding.ignored)
    .map((finding) => {
      const primary =
        finding.locations.find((location) => location.symbolic.kind === 'Primary') ?? finding.locations[0];
      return {
        tool: 'zizmor',
        rule: finding.ident,
        where: primary.symbolic.key.Local?.verbatim_path ?? JSON.stringify(primary.symbolic.key),
        line: primary.concrete.location.start_point.row + 1,
        detail: `${finding.determinations.severity} ${finding.desc}`,
      };
    });
}

const keyOf = (item) => `${item.tool}|${item.rule}|${item.where}`;

/**
 * What needs attention: findings nobody has accepted, accepted entries no
 * scanner reports any more (left in place they would hide the next real one),
 * and accepted entries whose review date has passed. Only entries of the
 * tools in `ran` can be stale.
 *
 * @param {readonly Finding[]} findings
 * @param {readonly AcceptedFinding[]} accepted
 * @param {string} today
 * @param {readonly string[]} ran
 * @returns {{ unexpected: Finding[]; stale: AcceptedFinding[]; overdue: AcceptedFinding[]; malformed: AcceptedFinding[] }}
 */
export function compareFindings(findings, accepted, today, ran) {
  const acceptedKeys = new Set(accepted.map(keyOf));
  const foundKeys = new Set(findings.map(keyOf));
  const problems = accepted.filter((entry) => !entry.reason || !/^\d{4}-\d{2}-\d{2}$/.test(entry.reviewBy));
  return {
    unexpected: findings.filter((finding) => !acceptedKeys.has(keyOf(finding))),
    stale: accepted.filter((entry) => ran.includes(entry.tool) && !foundKeys.has(keyOf(entry))),
    overdue: accepted.filter((entry) => entry.reviewBy < today),
    malformed: problems,
  };
}

/**
 * Counts per tool and rule only: what a public CI log may show.
 *
 * @param {ReadonlyArray<{ tool: string; rule: string }>} findings
 * @returns {string[]}
 */
export function countByRule(findings) {
  const counts = new Map();
  for (const { tool, rule } of findings) {
    const key = `${tool} ${rule}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts].sort().map(([key, count]) => `${key}: ${count}`);
}
