# docs/

Ledgers that scripts check, archives, and images. Durable knowledge belongs in
[`knowledge/`](../knowledge/index.md), not here.

| Location                                                               | What it holds                                                            | Kept current by                                            |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------ | ---------------------------------------------------------- |
| [`eol-register.json`](eol-register.json), [`eol-plan.md`](eol-plan.md) | Lifecycle (EOL) register and the plan derived from it                    | `npm run check:eol`, the `update-dependencies` skill       |
| [`security-review.json`](security-review.json)                         | Which code each AI security review covers, and when it was last reviewed | `npm run security:review-plan`, the `security-audit` skill |
| [`security-accepted.json`](security-accepted.json)                     | Scanner findings reviewed and accepted, each with its reason             | `npm run security:scan`                                    |
| [`changelog/`](changelog/)                                             | Archived `CHANGELOG.md` sections, one file per minor series              | The release that starts a new minor series                 |
| [`backlog.md`](backlog.md)                                             | Ideas written down but not built                                         | By hand: remove an idea in the pull request that builds it |
| [`next-generation-concept.md`](next-generation-concept.md)             | Plan for the next generation, with what the maintainer decided           | By hand: update it in the pull request that ends a phase   |
| [`next-generation-phases-1-4.md`](next-generation-phases-1-4.md)       | Record of phases 1 to 4 (first edition): measurements, designs, results  | Not updated: it is a record                                |
| [`readme/`](readme/)                                                   | The demo shown in the README                                             | `scripts/build/capture-landing-screenshots.mjs`            |
