// SPDX-License-Identifier: MIT
// Static security scan of the whole repository, one command for three tools
// (pinned in ./tools.json), each covering what the lint and CI gates cannot:
//
//   gitleaks     secrets anywhere in the git history, not only the current tree
//   osv-scanner  known advisories for every npm package (development ones too)
//                and every Rust crate in wasm/Cargo.lock
//   zizmor       injection, permission, credential and pinning mistakes in
//                .github/ (its configuration is .github/zizmor.yml)
//
//   npm run security:scan                      details on screen and in
//                                              security-reports/scan.json
//   npm run security:scan -- --summary-only    counts only, for public CI logs
//
// Fails on a finding docs/security-accepted.json does not list, on a listed
// one that is gone or past its review date, and when a tool could not run: a
// scan that did not happen is never reported as clean. Method and triage
// rules: knowledge/operations/security-assessment.md.

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareFindings, countByRule, fromGitleaks, fromOsv, fromZizmor } from './findings.mjs';
import { toolPath } from './tools.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const summaryOnly = process.argv.includes('--summary-only');
const work = mkdtempSync(join(tmpdir(), 'refrain-security-'));

/** Runs a tool; any exit code but those in `ok` means it did not do its job. */
function run(command, args, ok) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (!ok.includes(result.status)) {
    throw new Error(
      `exit ${result.status}${summaryOnly ? '' : `\n${(result.stderr || result.stdout).slice(-2000)}`}`,
    );
  }
  return result.stdout;
}

const SCANNERS = {
  gitleaks() {
    if (run('git', ['rev-parse', '--is-shallow-repository'], [0]).trim() === 'true') {
      throw new Error('this clone has a cut-off history; run `git fetch --unshallow` first');
    }
    const report = join(work, 'gitleaks.json');
    run(
      toolPath('gitleaks'),
      [
        'git',
        '--redact',
        '--no-banner',
        '--exit-code',
        '0',
        '--report-format',
        'json',
        '--report-path',
        report,
        '.',
      ],
      [0],
    );
    return fromGitleaks(JSON.parse(readFileSync(report, 'utf8')));
  },
  'osv-scanner'() {
    // 1 = advisories found; 127/128 = it could not scan.
    const out = run(
      toolPath('osv-scanner'),
      ['scan', 'source', '--format', 'json', '-L', 'package-lock.json', '-L', 'wasm/Cargo.lock'],
      [0, 1],
    );
    return fromOsv(JSON.parse(out));
  },
  zizmor() {
    const out = run(
      toolPath('zizmor'),
      ['--offline', '--no-progress', '--no-exit-codes', '--format', 'json', '.github'],
      [0],
    );
    return fromZizmor(JSON.parse(out));
  },
};

const findings = [];
const ran = [];
const failed = [];
try {
  for (const [name, scan] of Object.entries(SCANNERS)) {
    try {
      const found = scan();
      findings.push(...found);
      ran.push(name);
      console.warn(`security-scan: ${name}: ${found.length} finding(s)`);
    } catch (error) {
      failed.push(name);
      console.error(`security-scan: FAIL: ${name} did not run: ${error.message}`);
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

const accepted = JSON.parse(readFileSync(join(root, 'docs', 'security-accepted.json'), 'utf8')).accepted;
const today = new Date().toISOString().slice(0, 10);
const result = compareFindings(findings, accepted, today, ran);

if (summaryOnly) {
  for (const line of countByRule(result.unexpected)) console.error(`security-scan: FAIL: new: ${line}`);
} else {
  mkdirSync(join(root, 'security-reports'), { recursive: true });
  writeFileSync(
    join(root, 'security-reports', 'scan.json'),
    `${JSON.stringify({ date: today, ran, failed, ...result }, null, 2)}\n`,
  );
  for (const f of result.unexpected) {
    const line = f.line ? `:${f.line}` : '';
    console.error(`security-scan: FAIL: new: ${f.tool} ${f.rule} ${f.where}${line} ${f.detail}`);
  }
}
for (const [kind, message] of [
  ['stale', 'no longer reported, remove it from docs/security-accepted.json'],
  ['overdue', 'past its review date, look at it again'],
  ['malformed', 'needs a reason and a reviewBy date'],
]) {
  for (const entry of result[kind]) {
    console.error(`security-scan: FAIL: ${message}: ${entry.tool} ${entry.rule} ${entry.where}`);
  }
}

if (failed.length || Object.values(result).some((list) => list.length > 0)) {
  console.error(
    'security-scan: triage each new finding with the security-audit skill. This repository is public: ' +
      'report a real one privately, never in an Issue, a pull request, or a commit message.',
  );
  process.exit(1);
}
console.warn(
  `security-scan: ok: ${ran.join(', ')} found nothing beyond the ${accepted.length} accepted entries`,
);
