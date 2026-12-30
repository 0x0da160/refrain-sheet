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
  (`src/core/sql/engine.ts`) — SQLite compiled to WebAssembly. The compiled
  `sql-wasm.wasm` binary is embedded, compressed, into the build output at build
  time (`scripts/build/embed-sqljs.mjs` → `src/generated/sqljs-wasm-payload.ts`) and
  instantiated locally from those unpacked bytes only (sql.js's `wasmBinary`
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

- Version: 1.96.0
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

## CodeMirror

The code editor of the JSON, YAML and text worksheets
(`src/ui/source/code-editor.ts`) is made with CodeMirror 6: three packages the app names, each with its own entry below, and
the nine they bring. All are pure JavaScript, bundled into the build output; no
runtime network access.

- Author: Marijn Haverbeke and others
- Source: https://codemirror.net/ and https://lezer.codemirror.net/
- License: MIT

| Package                      | Version | Copyright                                                                          |
| ---------------------------- | ------- | ---------------------------------------------------------------------------------- |
| `@codemirror/commands`       | 6.11.2  | Copyright (C) 2018-2021 by Marijn Haverbeke `<marijn@haverbeke.berlin>` and others |
| `@codemirror/language`       | 6.13.1  | Copyright (C) 2018-2021 by Marijn Haverbeke `<marijn@haverbeke.berlin>` and others |
| `@codemirror/state`          | 6.7.6   | Copyright (C) 2018-2021 by Marijn Haverbeke `<marijn@haverbeke.berlin>` and others |
| `@codemirror/streamparser`   | 6.0.0   | Copyright (C) 2018-2021 by Marijn Haverbeke `<marijn@haverbeke.berlin>` and others |
| `@codemirror/view`           | 6.44.5  | Copyright (C) 2018-2021 by Marijn Haverbeke `<marijn@haverbeke.berlin>` and others |
| `@lezer/common`              | 1.5.7   | Copyright (C) 2018 by Marijn Haverbeke `<marijn@haverbeke.berlin>` and others      |
| `@lezer/highlight`           | 1.2.5   | Copyright (C) 2018 by Marijn Haverbeke `<marijn@haverbeke.berlin>` and others      |
| `@lezer/lr`                  | 1.4.14  | Copyright (C) 2018 by Marijn Haverbeke `<marijn@haverbeke.berlin>` and others      |
| `@marijn/find-cluster-break` | 1.0.4   | Copyright (C) 2024 by Marijn Haverbeke `<marijn@haverbeke.berlin>`                 |
| `crelt`                      | 1.0.7   | Copyright (C) 2020 by Marijn Haverbeke `<marijn@haverbeke.berlin>`                 |
| `style-mod`                  | 4.1.5   | Copyright (C) 2018 by Marijn Haverbeke `<marijn@haverbeke.berlin>` and others      |
| `w3c-keyname`                | 2.2.8   | Copyright (C) 2016 by Marijn Haverbeke `<marijn@haverbeke.berlin>` and others      |

Every one of them carries this text under its copyright line:

```text
MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

## @codemirror/state

- Version: 6.7.6
- Source: https://code.haverbeke.berlin/codemirror/state
- Purpose: The text, the selection and the undo history's changes, as values that
  are never modified.
- License: MIT; the copyright and the text are under [CodeMirror](#codemirror).

## @codemirror/view

- Version: 6.44.5
- Source: https://code.haverbeke.berlin/codemirror/view
- Purpose: The editor on the page: it draws the lines near the view, and turns
  typing, IME composition and the pointer into changes.
- License: MIT; the copyright and the text are under [CodeMirror](#codemirror).

## @codemirror/commands

- Version: 6.11.2
- Source: https://code.haverbeke.berlin/codemirror/commands
- Purpose: Undo and redo, and the keys that move, select and delete.
- License: MIT; the copyright and the text are under [CodeMirror](#codemirror).

## WebAssembly core (Rust crates)

The embedded `refrain_csv_core` WebAssembly binary (bundled, compressed, in the
build output) statically links the following pure-Rust crates. Exact versions
are pinned in [`wasm/Cargo.lock`](wasm/Cargo.lock). All are permissively
licensed and build for `wasm32-unknown-unknown` with no C/C++ toolchain.

| Crate          | Version | Purpose                                | SPDX license                |
| -------------- | ------- | -------------------------------------- | --------------------------- |
| `wasm-bindgen` | 0.2.130 | JS ⇄ WASM bindings                     | `MIT OR Apache-2.0`         |
| `miniz_oxide`  | 0.9.1   | DEFLATE codec (`.xlsx` files)          | `MIT OR Zlib OR Apache-2.0` |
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

## Agent skills (development only)

Coding-agent skills under `.claude/skills/` that were installed from upstream
with the `skills` CLI are pinned in [`skills-lock.json`](skills-lock.json) and
kept byte-for-byte as upstream, except for the changes named below. They are
read only by coding agents during development and are **not** included in the
distributed build output.

### modern-web-guidance

- Source: https://github.com/GoogleChrome/modern-web-guidance
  (`skills/modern-web-guidance/`)
- Copyright: Google LLC
- Installed with `npx modern-web-guidance install`, in
  `.claude/skills/modern-web-guidance/`. Changed in two ways: the commands name
  version 1.0.5 of the npm package, the release the skill comes from, instead
  of `latest`, so a later release never runs unreviewed; and the `guides/`
  folder is left out, since the skill reads each guide through that package.
  The changed file says so at its end.
- Purpose: modern web platform guidance (HTML, CSS, client-side JavaScript)
  for coding agents. Its usage telemetry to Google is turned off for this
  repository in [`.mwgrc`](.mwgrc).
- License: Apache-2.0. The upstream skill folder carries no license file, so
  the license text is reproduced here.

```text

                                 Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding those notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices normally appear. The contents
          of the NOTICE file are for informational purposes only and
          do not modify the License. You may add Your own attribution
          notices within Derivative Works that You distribute, alongside
          or as an addendum to the NOTICE text from the Work, provided
          that such additional attribution notices cannot be construed
          as modifying the License.

      You may add Your own copyright statement to Your modifications and
      may provide additional or different license terms and conditions
      for use, reproduction, or distribution of Your modifications, or
      for any such Derivative Works as a whole, provided Your use,
      reproduction, and distribution of the Work otherwise complies with
      the conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor regarding such Contributions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your exercise of permissions under this License.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law (such as deliberate and grossly
      negligent acts) or agreed to in writing, shall any Contributor be
      liable to You for damages, including any direct, indirect, special,
      incidental, or consequential damages of any character arising as a
      result of this License or out of the use or inability to use the
      Work (including but not limited to damages for loss of goodwill,
      work stoppage, computer failure or malfunction, or any and all
      other commercial damages or losses), even if such Contributor
      has been advised of the possibility of such damages.

   9. Accepting Warranty or Additional Liability. While redistributing
      the Work or Derivative Works thereof, You may choose to offer,
      and charge a fee for, acceptance of support, warranty, indemnity,
      or other liability obligations and/or rights consistent with this
      License. However, in accepting such obligations, You may act only
      on Your own behalf and on Your sole responsibility, not on behalf
      of any other Contributor, and only if You agree to indemnify,
      defend, and hold each Contributor harmless for any liability
      incurred by, or claims asserted against, such Contributor by reason
      of your accepting any such warranty or additional liability.

   END OF TERMS AND CONDITIONS

   APPENDIX: How to apply the Apache License to your work.

      To apply the Apache License to your work, attach the following
      boilerplate notice, with the fields enclosed by brackets "[]"
      replaced with your own identifying information. (Don't include
      the brackets!)  The text should be enclosed in the appropriate
      comment syntax for the file format. We also recommend that a
      file or class name and description of purpose be included on the
      same "printed page" as the copyright notice for easier
      identification within third-party archives.

   Copyright [yyyy] [name of copyright owner]

   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.
```
