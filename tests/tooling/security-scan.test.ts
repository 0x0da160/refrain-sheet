// SPDX-License-Identifier: MIT
// Guards what `npm run security:scan` decides (scripts/security/findings.mjs):
// each scanner's report becomes findings that survive unrelated edits, nothing
// new passes, and an accepted entry cannot outlive its finding or its date.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  compareFindings,
  countByRule,
  fromGitleaks,
  fromOsv,
  fromZizmor,
  type AcceptedFinding,
} from '../../scripts/security/findings.mjs';

const FOUND = { tool: 'zizmor', rule: 'template-injection', where: '.github/workflows/a.yml', detail: 'x' };
const ACCEPTED = { ...FOUND, reason: 'why', reviewBy: '2027-01-01' };

describe('reading the scanners', () => {
  it('names a leaked secret by commit and place, never by its value', () => {
    const [finding] = fromGitleaks([
      {
        RuleID: 'aws-access-token',
        Description: 'AWS',
        Fingerprint: 'abc:.env:aws-access-token:3',
        Secret: 'hunter2',
      },
    ]);
    expect(finding).toEqual({
      tool: 'gitleaks',
      rule: 'aws-access-token',
      where: 'abc:.env:aws-access-token:3',
      detail: 'AWS',
    });
  });

  it('reports each advisory of a package version', () => {
    const report = {
      results: [
        {
          packages: [
            {
              package: { ecosystem: 'crates.io', name: 'demo', version: '1.0.0' },
              groups: [{ ids: ['RUSTSEC-1', 'GHSA-1'], max_severity: '7.5' }],
              vulnerabilities: [{ id: 'RUSTSEC-1', summary: 'overflow' }],
            },
          ],
        },
      ],
    };
    expect(fromOsv(report)).toEqual([
      { tool: 'osv-scanner', rule: 'RUSTSEC-1', where: 'crates.io:demo@1.0.0', detail: 'CVSS 7.5 overflow' },
    ]);
    expect(fromOsv({ results: [] })).toEqual([]);
  });

  it('places a workflow finding at its primary location and leaves out ignored ones', () => {
    const at = (kind: string, path: string, row: number) => ({
      symbolic: { kind, key: { Local: { verbatim_path: path } } },
      concrete: { location: { start_point: { row } } },
    });
    const finding = {
      ident: 'template-injection',
      desc: 'code injection',
      determinations: { severity: 'High' },
      ignored: false,
      locations: [at('Related', 'other.yml', 1), at('Primary', 'a.yml', 9)],
    };
    expect(fromZizmor([finding, { ...finding, ignored: true }])).toEqual([
      { tool: 'zizmor', rule: 'template-injection', where: 'a.yml', line: 10, detail: 'High code injection' },
    ]);
  });
});

describe('comparing with the accepted list', () => {
  const compare = (accepted: AcceptedFinding[], today = '2026-12-22', ran = ['zizmor']) =>
    compareFindings([FOUND], accepted, today, ran);

  it('passes only what is listed', () => {
    expect(compare([]).unexpected).toEqual([FOUND]);
    expect(compare([{ ...ACCEPTED, where: '.github/workflows/b.yml' }]).unexpected).toEqual([FOUND]);
    expect(compare([ACCEPTED])).toEqual({ unexpected: [], stale: [], overdue: [], malformed: [] });
  });

  it('reports an entry that is gone, but not when its tool did not run', () => {
    const gone = { ...ACCEPTED, rule: 'artipacked' };
    expect(compare([ACCEPTED, gone]).stale).toEqual([gone]);
    expect(compare([ACCEPTED, { ...gone, tool: 'gitleaks' }]).stale).toEqual([]);
  });

  it('reports an entry past its review date, or without a reason', () => {
    expect(compare([ACCEPTED], '2027-01-02').overdue).toEqual([ACCEPTED]);
    expect(compare([{ ...ACCEPTED, reason: '' }]).malformed).toHaveLength(1);
    expect(compare([{ ...ACCEPTED, reviewBy: 'later' }]).malformed).toHaveLength(1);
  });

  it('counts by rule without saying where', () => {
    expect(countByRule([FOUND, FOUND])).toEqual(['zizmor template-injection: 2']);
  });
});

describe('the committed configuration', () => {
  it('pins every scanner by version and SHA-256 over HTTPS', () => {
    const tools = Object.values(
      JSON.parse(readFileSync('scripts/security/tools.json', 'utf8')) as Record<string, unknown>,
    ).filter((tool) => typeof tool === 'object') as Array<{
      version: string;
      assets: Record<string, { url: string; sha256: string }>;
    }>;
    expect(tools).toHaveLength(3);
    for (const { version, assets } of tools) {
      expect(Object.keys(assets)).toEqual(['linux-x64', 'linux-arm64']);
      for (const { url, sha256 } of Object.values(assets)) {
        expect(url).toMatch(/^https:\/\/github\.com\//);
        expect(url).toContain(`/v${version}/`);
        expect(sha256).toMatch(/^[0-9a-f]{64}$/);
      }
    }
  });

  it('keeps public CI logs to counts, and the scan read-only', () => {
    const maintenance = readFileSync('.github/workflows/maintenance.yml', 'utf8');
    expect(maintenance).toContain('npm run security:scan -- --summary-only');
    expect(maintenance).not.toMatch(/^\s*(contents|actions|security-events): write/m);
  });
});
