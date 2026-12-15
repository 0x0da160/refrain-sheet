---
type: decision-concept
title: The in-browser AI assistant is frozen (removed)
description: Why the hosted build's in-browser AI assistant was removed in December 2026, the evaluation it rests on (the current models and LFM2.5-230M on the same ten questions), and what to check before bringing it back.
sources:
  - resource: ../../knowledge/operations/security-threat-model.md
  - resource: ../../src/app/ai-model-cleanup.ts
  - resource: ../../scripts/lib/csp.mjs
  - resource: ../../scripts/check/dist.mjs
status: stable
generated:
  by: claude-code/claude-opus-5-5
  at: 2026-12-14T23:30:00Z
---

# The in-browser AI assistant is frozen (removed)

## The decision

On 2026-12-14 the maintainer froze the AI assistant: the hosted build no
longer has it, and nothing about it is downloaded, served, or allowed by the
Content Security Policy. It may be reconsidered later. The last release that
had it is **v0.10.10**: the git tag `v0.10.10` holds the whole feature (the
panel, the two engines, the prompt builder and the change-plan parser, and
their tests), so a revival starts from there rather than from scratch.

None of the small models that can run in a browser answered well enough to be
useful. The maintainer judged the shipped model "not usable", asked for
LiquidAI's LFM2.5-230M instead, and after the comparison below chose to remove
the feature rather than ship any of them.

日本語の要約：2026-12-14 に、ホスト版のAIアシスタントを凍結（削除）しました。ブラウザで動く小さなモデルは、同じ10問で正解が最大でも3問で、どれも実用に届きませんでした。機能一式は `v0.10.10` のタグに残っています。復活させるときは、下の「再検討の条件」を確かめてください。

## What was there

Help > AI Assistant, in the hosted build only, and opt-in. The user pressed Download AI Model; the model then ran in the
browser and the sheet was never sent. A browser with WebGPU ran
gemma3-270m-japanese-webllm-04 (a Japanese fine-tune of Gemma 3 270M, about
190 MB, Gemma Terms of Use) through `@mlc-ai/web-llm` 0.2.84; any other
browser ran Qwen2.5-0.5B-Instruct Q4_K_M (about 490 MB, Apache-2.0) through
`@wllama/wllama` 4.0.0 on the CPU. A reply that changed cells ended in a
`PLAN: {"changes":[{"ref":"B2","value":"…"}]}` line, which the user reviewed
and applied as one undoable edit.

## The evaluation (2026-12-14)

Two small sheets (a five-product sales table and a four-person staff list)
and ten requests: five questions that need the table read (what the table
holds, the product with the highest unit price, the total quantity, the
product with the smallest quantity asked in English, how many people are in
one department) and five cell changes (amount formulas in D2:D6, an AVERAGE
in B7, one value, one header, a title plus four year formulas). Every model
got the app's own system prompt and sheet view and its replies went through
the app's own plan parser, with greedy decoding and the app's 512-token cap.
A question passes when the reply holds the right answer and proposes no
change; a change passes when every expected cell and value is in the plan
and nothing else is.

| Model and runtime                                                      | Passed |
| ---------------------------------------------------------------------- | -----: |
| Qwen2.5 0.5B Instruct Q4_K_M, wllama on the CPU (shipped, no WebGPU)   |   2/10 |
| LFM2.5-230M, official ONNX Q4, ONNX Runtime on the CPU                 |   1/10 |
| LFM2.5-230M, official ONNX FP32 (not quantized)                        |   1/10 |
| LFM2.5-230M, official GGUF Q4_0, wllama on the CPU                     |   1/10 |
| LFM2.5-230M, ONNX Q4 with three rewritten prompts and its tool calling | 0–1/10 |
| Qwen3.5 0.8B Q4_K_M, wllama, thinking on / off (for reference)         |   3/10 |
| LFM2.5 1.2B Instruct Q4_K_M, wllama (for reference)                    |   1/10 |

The shipped default, the Gemma model, needs WebGPU. The machine the test ran
on had no GPU, and on a software WebGPU it took about 18 minutes to start and
14 seconds a token, and its first twenty tokens were scrambled characters, so
it was left out of the table rather than scored on a setup that may not match
a real GPU. The maintainer's own use of it on real devices is what started
this review.

What went wrong, in the replies themselves:

- **Copying the prompt's example.** LFM2.5-230M answered most questions with
  the system prompt's sample `PLAN` line (B2 = 100, B6 = `=SUM(B2:B5)`)
  instead of an answer. Rewording the prompt, hiding the example, writing it
  in Japanese, or using the model's own tool-calling format moved the score
  between 0 and 1.
- **Reading the table.** Asked for the product with the highest unit price
  (400), LFM2.5-230M named the first product (120), also on WebGPU in a
  browser. It gave the total quantity as 90 or 600 (it is 105) and the
  department's head count as 3 (it is 2); Qwen2.5 0.5B said 5 and 5.
- **Formulas and cell references.** Plans named whole columns (`A`, `B`),
  row numbers (`3`), ranges in one cell (`D2:D5`), or formulas that refer to
  the wrong cells (`=B2*B3`).
- **Quantization is not the cause.** The unquantized FP32 export of
  LFM2.5-230M scored the same as Q4.

Facts about LFM2.5-230M gathered on the way, for a future attempt:

- Official files: `LiquidAI/LFM2.5-230M-ONNX` on Hugging Face (Q4: a 154 KB
  graph plus 211 MB of weights, and a 4.7 MB tokenizer) and
  `LiquidAI/LFM2.5-230M-GGUF` (Q4_0 149 MB). wllama 4.0.0 runs the GGUF as is.
- The ONNX Q4 starts only on WebGPU in a browser: onnxruntime-web's CPU
  (WebAssembly) backend has no `GatherBlockQuantized`, which its quantized
  embedding uses. Running it needs Transformers.js and onnxruntime-web, whose
  WebGPU WebAssembly file is about 26 MB.
- License: LFM Open License v1.0, which does not license commercial use by
  an organisation with annual revenue of US$10 million or more. The IT review
  page addresses exactly such organisations.
- The model card itself advises against reasoning-heavy work and recommends
  fine-tuning for a specific task.

## What was removed, and what stays

Removed: the panel, both engines and their runtimes, the prompt builder and
plan parser, the menu item and its strings, the three npm packages
(`@mlc-ai/web-llm`, `@wllama/wllama`, `@wllama/wllama-compat`), their
lifecycle entries and notices, the `ai-runtime/` files of the hosted build,
and the CSP grants that only the assistant used (`connect-src 'self'`,
`https://huggingface.co`, `https://*.hf.co`, and `worker-src blob:`).

Stays:

- `src/app/ai-model-cleanup.ts` deletes the old model from the browser when
  the hosted app starts (WebLLM's Cache Storage caches and wllama's folder in
  the Origin Private File System), since the Delete AI Model button went away
  with the panel. It can go once people have had time to open a newer
  version.
- `scripts/check/dist.mjs` still fails a build that ships `ai-runtime/`
  files, and fails an offline bundle that names the old runtimes or the
  model host.

## Before bringing it back

Measure first, on real devices, with the ten requests above or a larger set,
and ship only a model that passes most of them. Two directions looked more
promising than swapping one small model for another:

1. **Let the app do the arithmetic.** Small models failed at comparing and
   adding numbers across rows, not at understanding the request. A design
   where the model only picks an operation and its columns (sum, largest,
   count, fill a formula down) and the app computes the result would ask
   far less of it.
2. **A larger model.** Qwen3.5 0.8B already read the table correctly more
   often (five of ten with format slips forgiven). Models of 1 to 2 GB may
   pass, at the cost of a download too large for many phones.

Either way, re-check each model's license against the people the IT review
page speaks to, restore the CSP grants and the privacy policy's section in
the same change, and update this record.
