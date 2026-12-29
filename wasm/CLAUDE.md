# wasm/CLAUDE.md

Local supplement to the root [`CLAUDE.md`](../CLAUDE.md), which still governs.
This file exists because `wasm/` is a Rust crate with its own toolchain,
dependency-pinning rules, and risk profile that the root file's Node-centric
command table does not cover — read this before touching anything here.

## What this crate is

`refrain-csv-core` (`wasm/Cargo.toml`): byte-level CSV parsing/validation/
indexing/serialization planning, the cells and shared strings of
`.xlsx` files in both directions (`xlsx_read.rs`, `xlsx_write.rs`), the
compressed blocks of a worksheet that a save keeps (`blocks.rs`), plus the
compression codecs (Zstandard for `.rsf`, DEFLATE for `.xlsx`), compiled to
`wasm32-unknown-unknown` and embedded into the app's
script (never fetched at runtime — see
[`knowledge/operations/security-threat-model.md`](../knowledge/operations/security-threat-model.md)).
The codec implementations and their container framing are documented in
[`knowledge/formats/rsf/index.md`](../knowledge/formats/rsf/index.md); this
file does not repeat that spec.

## High risk — extra care required

The root `CLAUDE.md` names this crate and the RSF format explicitly
under "High-risk changes — escalate, do not autonomously implement." A bug
here can corrupt a user's saved document or make it unreadable, with no
in-app way to recover. Before changing anything under `wasm/src/`:

- Run `npm run test:rust` (`cargo test --manifest-path wasm/Cargo.toml`), not
  just the JS test suite — the JS tests exercise the WASM boundary but not
  every Rust-level edge case.
- Preserve exact wire compatibility: an existing `.rsf` file must still open
  correctly after the change (the Zstandard decoder reads every file this
  format version has produced), and the versioning rules in
  [`knowledge/formats/rsf/compatibility.md`](../knowledge/formats/rsf/compatibility.md)
  must stay intact.
- A change to compression output (even a byte-identical-content, different-
  encoding change) can shift file sizes across the whole benchmark suite —
  re-run `npm run bench` if `npm run test:rust` alone would not catch that.
- The `.xlsx` modules have a TypeScript twin in `src/core/interchange/xlsx/`
  (`src/core/interchange/xlsx/read/sheet.ts`,
  `src/core/interchange/xlsx/write/sheet.ts`), used without WebAssembly, and
  both have to give the same result. Change them together;
  `tests/core/interchange/xlsx/rust-parity.test.ts` and every test that goes
  through `tests/support/xlsx-files.ts` compare them.

## Toolchain notes specific to this crate

- **No C/C++ toolchain.** `wasm32-unknown-unknown` cannot link `cc`-based
  crates. This is why compression uses `ruzstd` (`.rsf`), `miniz_oxide`
  (DEFLATE, to read `.xlsx`) and `wasm/src/deflate.rs` (DEFLATE, to write its cells) —
  pure Rust — instead of `zstd`/`flate2`'s C bindings. `lz4_flex` is still compiled in but no longer used since `.rsf`
  became Zstandard-only (#602); removing it needs a `build:wasm` rebuild — do not reach for a
  C-backed crate here, even one that looks simpler.
- **Dependency versions are pinned exactly** (`=x.y.z` in `Cargo.toml`), each
  with an inline comment explaining why (wasm-bindgen CLI version matching,
  minimum Rust toolchain compatibility). Do not relax a pin without reading
  its comment and re-verifying the reason still holds.
- **Rebuilding the embedded artifact is a separate, explicit step:**
  `npm run build:wasm` (`scripts/build/wasm.mjs`) runs `wasm-pack build` then `scripts/build/embed-wasm.mjs`
  to write the Base64 payload that the build packs into the JS bundle. A `wasm/src/` change
  that isn't followed by `build:wasm` has no effect on the running app —
  `npm run build` alone does not rebuild it.
- **The build is reproducible, and CI checks it.** With the toolchain pinned
  in the root `rust-toolchain.toml` and wasm-pack and wasm-bindgen-cli in
  `wasm/toolchain.env`, `build:wasm` is byte-deterministic across
  machines: `scripts/build/wasm.mjs` remaps the cargo home in the paths rustc
  embeds, so a different home directory cannot change the binary.
  `.github/workflows/wasm.yml` runs `test:rust`, rebuilds, and fails if
  `src/generated/` differs from the committed files — so always rebuild with
  exactly those versions (the Docker image has them, and so does a
  Claude Code on the web session via `.claude/hooks/session-start.sh`) and
  commit the result.
  The frozen `.rsf` fixtures (`tests/core/rsf/fixtures.test.ts`) pin the codecs'
  compressed output byte-for-byte on the JS side.
- `wasm-opt` is deliberately disabled in the release profile (see the comment
  in `Cargo.toml`) so the build never needs to download binaryen; don't
  re-enable it to chase a size win without checking why it was turned off.
