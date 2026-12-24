---
type: operations-concept
title: Bilingual communication
description: Every human-facing message an agent writes is English first, Japanese second — what that covers and what stays untranslated.
status: stable
---

# Bilingual communication

Every human-facing message an agent writes for this repository is **English
first, Japanese second**: Issue comments, clarification questions, pull
request titles and bodies, review findings, and release notes.

Substantial messages use `## English` then `## 日本語`. Short review
findings use `**English:** …` / `**日本語:** …`. Checklists repeat the
same items in both.

- **Human authors keep writing however they like.** The rule binds the
  agent, never the person filing the Issue. Their own words are quoted
  verbatim in their language, never silently rewritten.
- **The two languages must say the same thing.** Same decisions, same
  risks, same hedging: if the English says "may", "not verified", or
  "assumed", the Japanese says so too. Neither side may carry a fact,
  caveat, or requirement the other omits.
- **Technical tokens are never translated or duplicated:** code, commands,
  file paths, identifiers, YAML keys, environment-variable and secret
  names, label names, model names, URLs, raw error messages, stack
  traces, `Closes #<n>`, and output from third-party tools. Long output is
  summarized once and linked, not printed twice.
- **GitHub's own UI text and raw CI logs are left alone.** Review states
  (`APPROVE`, `REQUEST_CHANGES`, `COMMENT`) keep their GitHub names.
- **It is a presentation rule, not a gate:** never a reason to stop, delay,
  or narrow the work.
