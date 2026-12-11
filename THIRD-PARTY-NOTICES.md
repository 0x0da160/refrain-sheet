# Third-Party Notices

Refrain Sheet is licensed under the MIT License (see [LICENSE](LICENSE)).

The distributed build output (`dist/`, and the release ZIP) bundles the
following third-party software. No strong-copyleft code is included. All
dependencies use permissive licenses compatible with redistribution under
the MIT License.

## encoding-japanese

- Version: 2.x
- Author: polygonplanet
- Source: https://github.com/polygonplanet/encoding.js
- Purpose: Japanese character-encoding detection and conversion
  (Shift_JIS / CP932 and EUC-JP encoding), bundled locally into the build
  output. No network access is involved.
- License: MIT

```text
MIT License

Copyright (c) 2012 polygonplanet

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## sql.js (and SQLite)

- Version: 1.17.0
- Author: sql.js authors
- Source: https://github.com/sql-js/sql.js
- Purpose: the execution engine behind **Data > Run SQL Query…**
  (`src/core/sql-engine.ts`) — SQLite compiled to WebAssembly. The compiled
  `sql-wasm.wasm` binary is Base64-embedded into the build output at build
  time (`scripts/build/embed-sqljs.mjs` → `src/generated/sqljs-wasm-payload.ts`) and
  instantiated locally from those decoded bytes only (sql.js's `wasmBinary`
  option); `locateFile()` is never set, so no `.wasm` asset is fetched over
  the network and `file://` usage keeps working. No network access is
  involved.
- License: MIT (the sql.js project itself). sql.js statically links SQLite,
  which is dedicated to the public domain (no license text required, but see
  https://www.sqlite.org/copyright.html).

```text
MIT license
===========

Copyright (c) 2017 sql.js authors (see https://github.com/sql-js/sql.js/blob/master/AUTHORS)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## lucide

- Version: 1.87.0
- Author: Lucide Contributors
- Source: https://github.com/lucide-icons/lucide
- Purpose: UI icons (menu toggle, close/add buttons, checkmarks, file actions,
  warnings). Only the individual icon modules actually imported are bundled
  into the build output (tree-shaken, `sideEffects: false`); nothing is
  fetched from an icon font or CDN at runtime. The landing page's drawn app
  demos (`site/partials/hero.html`) repeat a few of the same icons inline,
  with this notice beside them.
- License: ISC (package), with a subset of icons derived from the Feather
  project under the MIT License (both permissive).

```text
ISC License

Copyright (c) 2026 Lucide Icons and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

## yaml

- Version: 2.9.1
- Author: Eemeli Aro
- Source: https://github.com/eemeli/yaml
- Purpose: YAML 1.1/1.2 parsing and stringifying for the YAML worksheet
  kind (validation and the auto-format action). Pure JavaScript, bundled
  into the build output; no runtime network access.
- License: ISC

```text
Copyright Eemeli Aro <eemeli@gmail.com>

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
```

## @wllama/wllama

- Version: 4.0.0
- Author: Xuan Son NGUYEN
- Source: https://github.com/ngxson/wllama
- Purpose: the AI assistant's in-browser inference runtime (a WebAssembly
  build of llama.cpp / ggml, both MIT-licensed by the ggml authors). Hosted
  build only: it is compiled out of `dist/` and the release ZIP. Its
  WebAssembly file is served from `ai-runtime/` next to the hosted app and is
  fetched only when the user starts the AI model.
- License: MIT

```text
MIT License

Copyright (c) 2024 Xuan Son NGUYEN

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## @wllama/wllama-compat

- Version: 4.0.0
- Author: Xuan Son NGUYEN
- Source: https://github.com/ngxson/wllama
- Purpose: the same runtime built for browsers without WebAssembly JSPI or
  relaxed SIMD (such as Safari). Hosted build only, served from `ai-runtime/`.
- License: MIT (same terms as `@wllama/wllama` above).

## @mlc-ai/web-llm

- Version: 0.2.84
- Author: the MLC LLM authors
- Source: https://github.com/mlc-ai/web-llm
- Purpose: the AI assistant's inference runtime on WebGPU, which runs the
  default model (and makes the assistant work in Safari on iOS and iPadOS).
  It bundles Apache TVM's WebAssembly runtime and tokenizers-cpp (both
  Apache License 2.0) and `loglevel` (MIT, Copyright (c) 2013 Tim Perry).
  Hosted build only: it is compiled out of `dist/` and the release ZIP, and
  the hosted build serves it as its own script from `ai-runtime/`, loaded
  only when the user downloads or starts the model.
- License: Apache License 2.0
  (https://www.apache.org/licenses/LICENSE-2.0), the full text of which is
  in `node_modules/@mlc-ai/web-llm/LICENSE`.

The AI models themselves are not part of any build: the user downloads one
from Hugging Face in the AI assistant panel, and the panel shows its license
before the download. The default model is gemma3-270m-japanese-webllm-04
(by UMASHIKA, a fine-tune of Google's Gemma 3 270M, under the Gemma Terms of
Use, https://ai.google.dev/gemma/terms). Browsers without WebGPU use
Qwen2.5-0.5B-Instruct (Apache License 2.0, by the Qwen team).

## WebAssembly core (Rust crates)

The embedded `refrain_csv_core` WebAssembly binary (bundled as Base64 in the
build output) statically links the following pure-Rust crates. Exact versions
are pinned in [`wasm/Cargo.lock`](wasm/Cargo.lock). All are permissively
licensed and build for `wasm32-unknown-unknown` with no C/C++ toolchain.

| Crate          | Version | Purpose                                | SPDX license                |
| -------------- | ------- | -------------------------------------- | --------------------------- |
| `wasm-bindgen` | 0.2.130 | JS ⇄ WASM bindings                     | `MIT OR Apache-2.0`         |
| `miniz_oxide`  | 0.9.1   | DEFLATE codec (`.xlsx` import)         | `MIT OR Zlib OR Apache-2.0` |
| `ruzstd`       | 0.9.0   | Zstandard encoder+decoder (`.rsf`)     | `MIT`                       |
| `lz4_flex`     | 0.14.0  | LZ4 Frame codec (unused; still linked) | `MIT`                       |
| `twox-hash`    | 2.1     | xxHash checksums used by the codecs    | `MIT`                       |
| `adler2`       | 2.0.1   | Adler-32 (miniz_oxide dependency)      | `0BSD OR MIT OR Apache-2.0` |

`ruzstd` provides the pure-Rust Zstandard **encoder** (added in 0.8.0) used
for `.rsf`; its exact version is pinned in `wasm/Cargo.toml`. Each of `ruzstd`, `lz4_flex`, and `miniz_oxide` provides both
compression and decompression. Their MIT license text (representative below for
`ruzstd`; `lz4_flex` and `twox-hash` are identical in substance) permits
redistribution under this project's MIT license.

```text
MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Development-only dependencies

Build and test tooling (Vite, Rolldown, TypeScript, Vitest, jsdom,
fast-check, ESLint, Prettier, and their transitive dependencies) is used only
during development and CI. It is **not** included in the distributed build
output. Their licenses (MIT, Apache-2.0, ISC, BSD) are recorded in
`package-lock.json` and in each package's `node_modules` directory after
`npm ci`.
