// SPDX-License-Identifier: MIT
// The version arithmetic of a release, for the release script and the
// eligibility check of the manual release workflow.

export const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

/**
 * The version after `current`.
 *
 * @param {string} current
 * @param {string} bump `patch`, `minor` or `major`
 * @returns {string}
 */
export function nextVersion(current, bump) {
  const parts = SEMVER.exec(current);
  if (!parts) throw new Error(`current package.json version "${current}" is not valid SemVer`);
  const [major, minor, patch] = parts.slice(1).map(Number);
  switch (bump) {
    case 'major':
      return `${major + 1}.0.0`;
    case 'minor':
      return `${major}.${minor + 1}.0`;
    case 'patch':
      return `${major}.${minor}.${patch + 1}`;
    default:
      throw new Error(`unknown release argument "${bump}". Use: patch | minor | major | vX.Y.Z`);
  }
}
