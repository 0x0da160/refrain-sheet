# syntax=docker/dockerfile:1
# Reproducible development environment for Refrain Sheet.
#
#   docker compose run --rm app npm ci
#   docker compose run --rm app npm run test:rust    # Rust unit tests
#   docker compose run --rm app npm run build:wasm   # Rust -> WASM -> embedded payload
#   docker compose run --rm app npm run test
#   docker compose run --rm app npm run build
#   docker compose run --rm app npm run ui:check     # headless-browser UI check

FROM node:24-trixie-slim

ENV NPM_CONFIG_UPDATE_NOTIFIER=false \
    NPM_CONFIG_FUND=false \
    RUSTUP_HOME=/usr/local/rustup \
    CARGO_HOME=/usr/local/cargo \
    PATH=/usr/local/cargo/bin:$PATH

# The pinned WASM toolchain (rust-toolchain.toml, wasm/toolchain.env): rustup
# here, the rest by the script every other environment also uses. Every download
# is checked against a recorded SHA-256 before it runs (no `curl | sh`).
# gcc/libc are required to build proc-macro crates for the host; git lets the
# one-command release script (scripts/release/index.mjs) run inside the container.
COPY rust-toolchain.toml /opt/toolchain/
COPY wasm/toolchain.env /opt/toolchain/wasm/
COPY scripts/build/install-wasm-tools.sh /opt/toolchain/scripts/build/
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl gcc git libc6-dev \
    && rm -rf /var/lib/apt/lists/* \
    && . /opt/toolchain/wasm/toolchain.env \
    && cd /tmp \
    && curl --proto '=https' --tlsv1.2 -sSfLo rustup-init \
       "https://static.rust-lang.org/rustup/archive/${RUSTUP_VERSION}/x86_64-unknown-linux-gnu/rustup-init" \
    && echo "${RUSTUP_INIT_SHA256}  rustup-init" | sha256sum -c - \
    && chmod +x rustup-init \
    && ./rustup-init -y --no-modify-path --profile minimal --default-toolchain none \
    && rm rustup-init \
    && /opt/toolchain/scripts/build/install-wasm-tools.sh /usr/local/cargo/bin \
    && chmod -R a+rwX /usr/local/rustup /usr/local/cargo

WORKDIR /app

# Install dependencies first so Docker layer caching keeps npm ci fast when
# only source files change. `--ignore-scripts` blocks dependency lifecycle
# scripts (postinstall/preinstall) as a supply-chain hardening measure; this
# project's toolchain needs none. A committed .npmrc also enforces this.
COPY package.json package-lock.json* .npmrc* ./
RUN if [ -f package-lock.json ]; then npm ci --ignore-scripts; fi

# Headless Chromium for `npm run ui:check` (scripts/ui-check/index.mjs), used to
# visually verify UI changes. Fetched with an explicit RUN step rather than
# an npm postinstall/lifecycle script (which --ignore-scripts always blocks)
# so the browser binary download stays outside npm's supply-chain surface,
# mirroring the Rust toolchain install above.
RUN npx --no-install playwright install --with-deps chromium

COPY . .

CMD ["npm", "run", "build"]
