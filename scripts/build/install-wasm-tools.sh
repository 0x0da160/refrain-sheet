#!/bin/bash
# SPDX-License-Identifier: MIT
#
# Install the pinned WASM toolchain: the Rust channel of rust-toolchain.toml
# with its wasm32 target, and wasm-pack and wasm-bindgen-cli from
# wasm/toolchain.env. The Dockerfile, .github/workflows/wasm.yml and
# .claude/hooks/session-start.sh all call this, so all three build the same
# bytes. Needs rustup. Every download is checked against its SHA-256 before use.
#
#   scripts/build/install-wasm-tools.sh <directory for the two tools>
set -euo pipefail

bin="${1:?usage: install-wasm-tools.sh <bin directory>}"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=wasm/toolchain.env
. "$root/wasm/toolchain.env"

channel="$(sed -n 's/^channel = "\(.*\)"$/\1/p' "$root/rust-toolchain.toml")"
rustup toolchain install "$channel" --profile minimal --target wasm32-unknown-unknown

mkdir -p "$bin"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

# install_tool <name> <version> <sha256> <release URL without the archive name>
install_tool() {
  local name=$1 version=$2 sha256=$3 release=$4 archive
  if [ "$("$bin/$name" --version 2>/dev/null || true)" = "$name $version" ]; then
    return
  fi
  archive="${release##*/}"
  archive="$name-$archive-x86_64-unknown-linux-musl"
  curl --proto '=https' --tlsv1.2 -sSfL -o "$tmp/$archive.tar.gz" "$release/$archive.tar.gz"
  echo "$sha256  $tmp/$archive.tar.gz" | sha256sum -c -
  tar -xzf "$tmp/$archive.tar.gz" -C "$bin" --strip-components=1 "$archive/$name"
}

install_tool wasm-pack "$WASM_PACK_VERSION" "$WASM_PACK_SHA256" \
  "https://github.com/rustwasm/wasm-pack/releases/download/v$WASM_PACK_VERSION"
install_tool wasm-bindgen "$WASM_BINDGEN_VERSION" "$WASM_BINDGEN_SHA256" \
  "https://github.com/wasm-bindgen/wasm-bindgen/releases/download/$WASM_BINDGEN_VERSION"
