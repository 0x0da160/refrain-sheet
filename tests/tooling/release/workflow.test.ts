// SPDX-License-Identifier: MIT
// Guards the release + GitHub Pages workflow so a refactor can't silently
// deploy on the wrong trigger, drop a required check, widen permissions, or
// stop uploading the built dist/. The workflow is validated as text (no YAML
// dependency): the assertions are deliberately structural and phrased to
// survive incidental formatting changes.
import { readFileSync } from 'fs';
import { describe, expect, it } from 'vitest';

// Paths are relative to the project root (vitest's working directory).
const release = readFileSync('.github/workflows/release.yml', 'utf8');
const ci = readFileSync('.github/workflows/ci.yml', 'utf8');
const dependencyReview = readFileSync('.github/workflows/dependency-review.yml', 'utf8');
const manualRelease = readFileSync('.github/workflows/manual-release.yml', 'utf8');
const wasm = readFileSync('.github/workflows/wasm.yml', 'utf8');
const scheduledChecks = readFileSync('.github/workflows/scheduled-checks.yml', 'utf8');
/** The install step every workflow but the release ones shares. */
const setup = readFileSync('.github/actions/setup/action.yml', 'utf8');
/** One job of the release workflow, from its name to the next job. */
const job = (name: string): string => {
  const [, text] = new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [a-z-]+:\\n|$)`).exec(release) ?? [];
  if (text === undefined) throw new Error(`no job ${name}`);
  return text;
};
/** A job that splits the tests runs every part of them. */
const expectAllShards = (text: string): void => {
  const shards = /shard: \[([\d, ]+)\]/.exec(text)![1].split(', ').map(Number);
  expect(shards).toEqual(shards.map((_, index) => index + 1));
  expect(text).toMatch(new RegExp(`--shard=.+/${shards.length}"?\\n`));
};
const allWorkflows = [release, ci, dependencyReview, manualRelease, wasm, scheduledChecks, setup];

describe('release + Pages workflow triggers', () => {
  it('triggers only on version tags — never on branches or pull requests', () => {
    // A tags filter exists; no branch/PR triggers live in the release workflow.
    expect(release).toMatch(/on:\s*\n\s*push:\s*\n\s*tags:/);
    expect(release).not.toMatch(/^\s*pull_request:/m);
    expect(release).not.toMatch(/^\s*branches:/m);
  });

  it('restricts the tag filter to a numeric vMAJOR.MINOR.PATCH glob', () => {
    // The filter must be numeric, not a broad "v*" that would fire on any tag.
    const filter = /tags:\s*\n(?:\s*#[^\n]*\n)*\s*-\s*'([^']+)'/.exec(release)?.[1];
    expect(filter).toBe('v[0-9]+.[0-9]+.[0-9]+');
    expect(release).not.toMatch(/-\s*'v\*'/);
  });

  it('re-validates the tag with a strict semantic-version regex', () => {
    // Defense in depth: extract the guard regex and prove it accepts real
    // version tags and rejects malformed / non-version ones.
    const raw = /grep -Eq '(\^v[^']+\$)'/.exec(release)?.[1];
    expect(raw).toBeTruthy();
    const re = new RegExp(raw!);
    for (const good of ['v0.1.1', 'v0.2.2', 'v10.20.30']) {
      expect(re.test(good)).toBe(true);
    }
    for (const bad of ['v1.2', 'v1.2.3.4', 'v1.2.x', 'nightly', 'release-1', 'v1', '1.2.3']) {
      expect(re.test(bad)).toBe(false);
    }
  });
});

describe('release + Pages workflow permissions and jobs', () => {
  it('defaults to read-only and grants contents:write only to the jobs that publish and delete Releases', () => {
    // Top-level permissions are read-only.
    expect(release).toMatch(/^permissions:\s*\n\s*contents:\s*read\s*$/m);
    // No other job has contents:write.
    const writes = release.match(/contents:\s*write/g) ?? [];
    expect(writes).toHaveLength(2);
    expect(job('release')).toMatch(/contents:\s*write/);
    expect(job('delete-old-releases')).toMatch(/contents:\s*write/);
  });

  it('runs code of the repository and its dependencies only where the token can only read', () => {
    expect(job('build')).toMatch(/permissions:\s*\n\s*contents:\s*read\s*\n\s*outputs:/);
    expect(job('build')).not.toMatch(/:\s*write\b/);
    expect(job('build')).toContain('npm ci --ignore-scripts');
    expect(job('test')).toMatch(/permissions:\s*\n\s*contents:\s*read\s*\n\s*strategy:/);
    expect(job('test')).not.toMatch(/:\s*write\b/);
    for (const name of ['release', 'deploy-pages', 'delete-old-releases']) {
      const text = job(name).replace(/^\s*#.*$/gm, '');
      expect(text, name).toMatch(/:\s*write\b/);
      expect(text, name).not.toMatch(/actions\/(?:checkout|setup-node|cache)@|\b(?:npm|npx|node)\b(?!\.)/);
    }
  });

  it('publishes the files the build job made, and nothing else', () => {
    expect(job('release')).toMatch(/^ {4}needs: \[build, test\]$/m);
    const upload = /name: release-files\s+path: \|\n((?: {12}.*\n)+)/.exec(job('build'))?.[1];
    expect(upload?.trim().split(/\s*\n\s*/)).toEqual([
      '${{ steps.package.outputs.zip_name }}',
      '${{ steps.package.outputs.zip_name }}.sha256',
      '${{ steps.package.outputs.sbom_name }}',
    ]);
    const steps = job('release');
    const order = [
      'actions/download-artifact@',
      'sha256sum -c',
      'actions/attest-build-provenance@',
      'gh release create',
    ].map((text) => steps.indexOf(text));
    expect(order[0]).toBeGreaterThan(-1);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // A digest that differs stops the job by default; nothing may turn that off.
    expect(steps).not.toContain('digest-mismatch');
  });

  it('tests the exact tag it publishes, in full and without a cache', () => {
    const ref = 'ref: ${{ inputs.tag || github.ref_name }}';
    for (const name of ['test', 'build']) {
      expect(job(name), name).toContain(ref);
      expect(job(name), name).toContain('package-manager-cache: false');
    }
    expectAllShards(job('test'));
  });

  it('builds and uploads the built dist/ as the Pages artifact after checks', () => {
    // Every check + build precedes the artifact upload.
    const formatAt = release.indexOf('npm run format:check');
    const lintAt = release.indexOf('npm run lint');
    const testAt = release.indexOf('npm run test');
    const buildAt = release.indexOf('npm run build');
    const uploadAt = release.indexOf('actions/upload-pages-artifact');
    for (const at of [formatAt, lintAt, testAt, buildAt, uploadAt]) {
      expect(at).toBeGreaterThan(-1);
    }
    expect(buildAt).toBeGreaterThan(Math.max(formatAt, lintAt, testAt));
    expect(uploadAt).toBeGreaterThan(buildAt);
    // Pages gets the hosted artifact, never the offline one (knowledge/operations/security-threat-model.md).
    expect(release).toMatch(
      /uses:\s*actions\/upload-pages-artifact@v\d+\s*\n\s*with:\s*\n\s*path:\s*dist-hosted\s*$/m,
    );
  });

  it('deploys via a job that depends on the release job and uses the Pages actions', () => {
    const deploy = release.slice(release.indexOf('deploy-pages:'));
    expect(deploy).toMatch(/^deploy-pages:\n {4}name: [^\n]+\n {4}needs: release\n/);
    expect(deploy).toContain('actions/configure-pages@');
    expect(deploy).toContain('actions/deploy-pages@');
  });

  it('grants the deploy job only pages:write + id-token:write and no secrets', () => {
    const deploy = release.slice(release.indexOf('deploy-pages:'));
    expect(deploy).toMatch(/permissions:\s*\n\s*pages:\s*write\s*\n\s*id-token:\s*write/);
    // The Pages actions authenticate with the run token/OIDC — no secrets.
    expect(release).not.toContain('secrets.');
  });

  it('uses the github-pages environment and exposes the deployed URL as output', () => {
    const deploy = release.slice(release.indexOf('deploy-pages:'));
    expect(deploy).toMatch(/environment:\s*\n\s*name:\s*github-pages/);
    // The live URL is surfaced both on the environment and as a job output.
    expect(deploy).toMatch(/url:\s*\$\{\{\s*steps\.deployment\.outputs\.page_url\s*\}\}/);
    expect(deploy).toMatch(
      /outputs:\s*\n\s*page_url:\s*\$\{\{\s*steps\.deployment\.outputs\.page_url\s*\}\}/,
    );
  });
});

describe('deletion of old GitHub Releases', () => {
  it('starts only after the new version is published and deployed', () => {
    expect(job('old-releases')).toMatch(/^ {4}needs: deploy-pages$/m);
    expect(job('delete-old-releases')).toMatch(/^ {4}needs: old-releases$/m);
    expect(job('delete-old-releases')).toContain("if: needs.old-releases.outputs.tags != ''");
  });

  it('decides with a read-only token and never deletes a Git tag', () => {
    expect(job('old-releases')).toContain('node scripts/release/retention.mjs');
    expect(job('old-releases')).not.toMatch(/:\s*write\b/);
    expect(release.match(/gh release delete/g)).toHaveLength(1);
    expect(job('delete-old-releases')).toContain('gh release delete');
    expect(release).not.toContain('--cleanup-tag');
  });

  it('is only shown by a dry run of the manual release', () => {
    expect(manualRelease).toMatch(
      /if: inputs\.dry_run && [^\n]*\n(?: {8,}[^\n]*\n)*? {8}run: node scripts\/release\/retention\.mjs\n/,
    );
    expect(manualRelease).not.toContain('gh release delete');
  });
});

describe('CI workflow never deploys', () => {
  it('runs on PRs/main but performs no Pages deployment', () => {
    expect(ci).toMatch(/pull_request:/);
    expect(ci).not.toContain('actions/deploy-pages');
    expect(ci).not.toContain('actions/upload-pages-artifact');
  });

  it('is read-only and runs the supply-chain gates', () => {
    expect(ci).toMatch(/^permissions:\s*\n\s*contents:\s*read\s*$/m);
    expect(ci).not.toMatch(/:\s*write\b/); // no permission is granted write in CI
    // Install disables lifecycle scripts; the security/consistency gates run.
    expect(ci).toContain('uses: $/.github/actions/setup');
    expect(setup).toContain('npm ci --ignore-scripts');
    expect(ci).toMatch(/npm run check$/m);
    expect(readFileSync('scripts/check/index.mjs', 'utf8')).toContain("'check:versions'");
    expect(ci).toContain('npm run audit:ci');
    // A clean-tree assertion guards against drifting lockfiles / stray output.
    expect(ci).toContain('git status --porcelain');
  });
});

describe('hosted / offline build split', () => {
  it('release validates both artifacts before publishing either', () => {
    const buildJob = job('build');
    expect(buildJob).toContain('npm run build:hosted');
    expect(buildJob).toContain('npm run check:dist:hosted');
    const uploadAt = buildJob.indexOf('actions/upload-pages-artifact');
    const zipAt = buildJob.indexOf('Package release ZIP');
    expect(uploadAt).toBeGreaterThan(-1);
    expect(zipAt).toBeGreaterThan(-1);
    for (const check of ['npm run check:dist\n', 'npm run check:dist:hosted']) {
      const at = buildJob.indexOf(check);
      expect(at, `${check.trim()} must run before publishing`).toBeGreaterThan(-1);
      expect(at).toBeLessThan(uploadAt);
      expect(at).toBeLessThan(zipAt);
    }
  });

  it('packages the release ZIP from the offline dist/, never the hosted build', () => {
    expect(release).toContain('cp -r dist/* "stage/${STAGE}/"');
    expect(release).not.toContain('cp -r dist-hosted/*');
  });

  it('injects the OAuth client id into the hosted build, and requires it on release', () => {
    // Without the variable the hosted build compiles Drive sync out and the
    // menu silently disappears — exactly the regression this guards.
    for (const wf of [release, ci]) {
      expect(wf).toMatch(/VITE_GOOGLE_OAUTH_CLIENT_ID:\s*\$\{\{\s*vars\.GOOGLE_OAUTH_CLIENT_ID\s*\}\}/);
    }
    // It is a public identifier: a repository variable, never a secret.
    expect(release).not.toContain('secrets.GOOGLE_OAUTH_CLIENT_ID');
    // Only the release path insists the credential actually made it in; a fork
    // pull request has no variables and must still build.
    expect(release).toContain('npm run check:dist:hosted -- --expect-credential');
    expect(ci).not.toContain('--expect-credential');
  });

  it('CI builds and validates both artifacts', () => {
    expect(ci).toContain('npm run build:hosted');
    expect(ci).toContain('npm run check:dist:hosted');
    // The offline validation must still run in its own right.
    expect(ci).toMatch(/npm run check:dist\s*$/m);
  });
});

describe('supply-chain hardening', () => {
  it('never installs with lifecycle scripts enabled (no bare `npm ci`)', () => {
    for (const wf of allWorkflows) {
      // Every `npm ci` must carry --ignore-scripts.
      const bare = wf.match(/npm ci(?! --ignore-scripts)/g) ?? [];
      expect(bare).toHaveLength(0);
    }
  });

  it('never uses the dangerous pull_request_target trigger', () => {
    for (const wf of allWorkflows) {
      expect(wf).not.toContain('pull_request_target');
    }
  });

  it('pins any non-official action to a full commit SHA', () => {
    // Policy: official GitHub-maintained actions/* may use a version tag; any
    // other (third-party) action must be pinned to a 40-hex commit SHA.
    for (const wf of allWorkflows) {
      const uses = [...wf.matchAll(/uses:\s*([^\s@]+)@(\S+)/g)];
      for (const [, action, ref] of uses) {
        if (!action.startsWith('actions/')) {
          expect(ref, `${action} must be SHA-pinned`).toMatch(/^[0-9a-f]{40}$/);
        }
      }
    }
  });

  it('the release has an SBOM and a build-provenance attestation', () => {
    expect(job('build')).toContain('npm run --silent sbom');
    expect(job('release')).toContain('actions/attest-build-provenance@');
    // The provenance permissions live on the release job only.
    expect(job('release')).toMatch(/attestations:\s*write/);
    expect(release.match(/attestations:\s*write/g)).toHaveLength(1);
  });

  it('re-checks version consistency (package.json ⇄ lockfile ⇄ tag) on release', () => {
    expect(release).toMatch(/npm run check:versions -- --tag/);
  });

  it('release-path installs skip only the informational audit; the audit gate still runs', () => {
    // npm's install-time report never fails an install, and with a restored npm
    // cache it took up to 1.5 minutes per job. The gate is `audit:ci`.
    const releaseScript = readFileSync('scripts/release/index.mjs', 'utf8');
    for (const wf of [release, manualRelease]) {
      const installs = wf.match(/run: npm ci [^\n]*/g) ?? [];
      expect(installs.length).toBeGreaterThan(0);
      for (const install of installs) expect(install).toContain('--no-audit');
    }
    expect(releaseScript).toContain("'--package-lock-only', '--ignore-scripts', '--no-audit'");
    expect(release).toContain('npm run audit:ci');
    expect(releaseScript).toContain("npmRun('audit:ci')");
  });
});

describe('dependency-review workflow', () => {
  it('runs on pull_request (never pull_request_target) with least privilege', () => {
    expect(dependencyReview).toMatch(/on:\s*\n\s*pull_request:/);
    expect(dependencyReview).not.toContain('pull_request_target');
    expect(dependencyReview).toMatch(/permissions:\s*\n\s*contents:\s*read/);
    // No contents:write / packages / id-token — it only reads the diff.
    expect(dependencyReview).not.toMatch(/contents:\s*write/);
  });

  it('uses the official dependency-review action and fails on high severity', () => {
    expect(dependencyReview).toContain('actions/dependency-review-action@');
    expect(dependencyReview).toMatch(/fail-on-severity:\s*high/);
  });
});

describe('release commit (CHANGELOG.md + code statistics)', () => {
  it('the manual release installs cloc so the release commit carries the code statistics', () => {
    const bump = manualRelease.slice(manualRelease.indexOf('\n  bump:'));
    expect(bump).toContain('apt-get install -y --no-install-recommends cloc');
    expect(bump.indexOf('cloc')).toBeLessThan(bump.indexOf('npm run release --'));
  });

  it('skips the repeated check suite only for the exact commit the dry run checked', () => {
    expect(manualRelease).toContain('checked_sha=$(git rev-parse HEAD)');
    expect(manualRelease).toContain('--checks-passed-at "$CHECKED_SHA"');
    // Any other commit runs the suite again (the else branch).
    const script = readFileSync('scripts/release/index.mjs', 'utf8');
    expect(script).toMatch(
      /const head = git\(\['rev-parse', 'HEAD'\]\);\s*if \(head === checksPassedAt\) \{/,
    );
  });

  it('leaves the tests out of the dry run only for the commit that other jobs test', () => {
    expect(manualRelease).toContain('MAIN_SHA: ${{ needs.validate.outputs.main_sha }}');
    expect(manualRelease).toContain('--tests-run-at "$MAIN_SHA"');
    expectAllShards(manualRelease);
    // Any other commit is tested by the dry run itself (the else branch).
    const script = readFileSync('scripts/release/index.mjs', 'utf8');
    expect(script).toMatch(
      /if \(head === testsRunAt\) \{\s*console\.warn\([^;]*;[^;]*\);\s*\} else \{\s*npmRun\('test'\);\s*\}/,
    );
  });

  it('names no commit but main in the checkouts of a manual release', () => {
    const refs = [...manualRelease.matchAll(/^ +ref: (.*)$/gm)].map((match) => match[1]);
    expect(refs).toEqual(['main', 'main', 'main', 'main']);
  });

  it('releases the version that was approved, or nothing', () => {
    expect(manualRelease.match(/npm run release -- [^\n]*--expect "\$TAG"/g)).toHaveLength(2);
    expect(manualRelease.match(/npm run release -- /g)).toHaveLength(2);
  });
});

describe('manual release', () => {
  const jobs = manualRelease.slice(manualRelease.indexOf('\njobs:\n'));

  it('decides and checks in a job that can only read', () => {
    const validate = jobs.slice(0, jobs.indexOf('\n  bump:\n'));
    expect(validate).toContain('node scripts/release/eligibility.mjs');
    expect(validate).toContain('--dry-run');
    expect(validate).not.toMatch(/:\s*write\b/);
  });

  it('never puts a value of the form into the text of a script', () => {
    for (const [, script] of manualRelease.matchAll(/^ +run: (?:\|\n((?: {10}.*\n)+)|.*)$/gm)) {
      expect(script ?? '').not.toContain('${{');
    }
    expect(manualRelease).not.toMatch(/run: .*\$\{\{/);
  });

  it('pushes only from the bump job, and only when the validate job said so', () => {
    const bump = jobs.slice(jobs.indexOf('\n  bump:\n'), jobs.indexOf('\n  release:\n'));
    expect(bump).toMatch(
      /needs: \[validate, test, dry-run\]\n {4}if: needs\.validate\.outputs\.publish == 'true'\n/,
    );
    expect(bump).toContain('contents: write');
    expect(jobs).toMatch(/publish: \$\{\{ .* && !inputs\.dry_run \}\}/);
  });
});

describe('every workflow', () => {
  it.each(Object.entries({ release, ci, dependencyReview, manualRelease, wasm, scheduledChecks }))(
    '%s names its jobs and limits how long they run',
    (_, workflow) => {
      const [, ...jobs] = workflow.slice(workflow.indexOf('\njobs:\n')).split(/\n(?= {2}[a-z-]+:\n)/);
      expect(jobs.length).toBeGreaterThan(0);
      for (const text of jobs) {
        expect(text).toMatch(/^ {4}name: /m);
        // A job that calls another workflow has the limits of that one.
        if (!/^ {4}uses: /m.test(text)) expect(text).toMatch(/^ {4}timeout-minutes: \d+$/m);
      }
    },
  );
});

describe('CI job layout', () => {
  it('runs every check:* script, in `npm run check` or in a step of its own', () => {
    const scripts = Object.keys(JSON.parse(readFileSync('package.json', 'utf8')).scripts as object);
    const checks = scripts.filter((name) => name.startsWith('check:'));
    const together = readFileSync('scripts/check/index.mjs', 'utf8');
    expect(checks.length).toBeGreaterThan(10);
    for (const name of checks) {
      expect(together.includes(`['${name}'`) || ci.includes(`npm run ${name}\n`), name).toBe(true);
    }
  });

  it('keeps an aggregate `ci` job that requires every other job', () => {
    expect(ci).toMatch(/^ {2}ci:\s*\n\s*name: ci\s*\n\s*needs:\s*\[checks, test, build\]/m);
  });

  it('runs every shard of the tests', () => {
    expect(ci).toContain('npm run test -- --shard=');
    expectAllShards(ci);
  });

  it('runs every browser check in one step, after the builds they open', () => {
    const together = readFileSync('scripts/check/browser.mjs', 'utf8');
    for (const name of ['ui:check', 'ui:check:minimal', 'security:dynamic']) {
      expect(together, name).toContain(`['${name}']`);
    }
    const step = ci.indexOf('npm run check:browser\n');
    for (const build of ['build', 'build:minimal', 'build:hosted']) {
      expect(ci.indexOf(`npm run ${build}\n`), build).toBeGreaterThan(0);
      expect(ci.indexOf(`npm run ${build}\n`), build).toBeLessThan(step);
    }
  });
});
