#!/bin/bash
# SPDX-License-Identifier: MIT
#
# SessionStart hook. In every session it reports overdue dependency-lifecycle
# findings (below). On Claude Code on the web it also installs the npm dependencies
# and the pinned WASM toolchain directly on the session container, so every
# command in CLAUDE.md (including `npm run build:wasm`) runs without Docker.
#
# The WASM output is byte-identical to the Docker and CI builds because all
# three install the toolchain with scripts/build/install-wasm-tools.sh.
set -euo pipefail

cd "${CLAUDE_PROJECT_DIR:-$(pwd)}"

# Dependency-lifecycle findings (CLAUDE.md "Dependency maintenance"): an EOL
# passed or near without a plan, a planned upgrade or the quarterly EOL review
# overdue. Printed on stdout so the session starts knowing about them; never
# fails the hook. Reads only committed files, so it needs no npm install.
if command -v node >/dev/null 2>&1 && [ -f scripts/check/eol.mjs ]; then
  eol_report="$(node scripts/check/eol.mjs --no-fail 2>&1 | grep 'FAIL' || true)"
  if [ -n "$eol_report" ]; then
    echo "Dependency lifecycle findings (npm run check:eol) — address them or raise them with the user before other work:"
    echo "$eol_report"
  fi
fi

if [ "${CLAUDE_CODE_REMOTE:-}" != "true" ]; then
  exit 0
fi

# npm dependencies: lockfile-strict and without lifecycle scripts (see CLAUDE.md).
# Skipped when node_modules already matches the lockfile.
if [ ! -f node_modules/.package-lock.json ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
  npm ci --ignore-scripts >&2
fi

if [ "$(uname -sm)" != "Linux x86_64" ]; then
  echo "session-start: skipping the WASM toolchain (only x86_64 Linux binaries are pinned)" >&2
  exit 0
fi

bin="${CARGO_HOME:-$HOME/.cargo}/bin"
scripts/build/install-wasm-tools.sh "$bin" >&2

if [ -n "${CLAUDE_ENV_FILE:-}" ]; then
  echo "export PATH=\"$bin:\$PATH\"" >>"$CLAUDE_ENV_FILE"
fi
