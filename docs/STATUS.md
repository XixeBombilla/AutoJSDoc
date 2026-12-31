---
project: autojsdoc
track: onboard
phase: build
current_task: T12
needs_human: null
blockers: []
updated: 2026-12-31T09:15:19Z
---

<!-- phase: idea | validation | brand | prd | plan | build | review | release | live | paused | dropped -->
<!-- needs_human: null, or { type: approval|decision|qa|question, summary: "...", since: "<ISO>" } -->

## Now
T1–T6 approved. Building T7–T12, then the second review stop.

## Next
- Finish T7–T12 in order, then group review and human review
- Still to answer at that stop: overloads (docs/qa/B1.md step 4); push a branch so CI runs

## Recent
- 2026-12-31 — T10b: code stays under its line directives; semicolon-first docs, section headers and more typing blocks respected; 1001 tests
- 2026-12-31 — T11: stdout carries only code, short errors, correct --version, package metadata; 940 tests
- 2026-12-31 — T9b: 14 wrong or invalid types from the T7 and T9 review fixed; 929 tests. Accepted: new X() from a variable inside an enclosing function still prints X
- 2026-12-31 — T10: --all-functions documents arrows, methods and nested functions; default runs unchanged; -o keeps @type blocks; 891 tests
- 2026-12-31 — T9: return types read from every return, with Promise, unions and any when unsure; 689 tests
- 2026-12-31 — T8: declared TypeScript types copied into @param and @returns; 560 tests. Accepted limits: no @template lines, overload docs stay on the signature
- 2026-12-31 — T7: default, destructured and rest parameters documented properly; name guesses need a word boundary; 492 tests
- 2026-12-31 — Approved for 2.0.0: `--check` (T19) and a GitHub Action for pull requests (T20)
- 2026-12-31 — T1–T6 approved by the human
- 2026-12-31 — T1–T6 group review: 0 critical, 0 high; three small fixes made, two design notes moved into T10; 454 tests
- 2026-12-31 — T6: closing */ on its own line, no blank line without parameters; examples regenerated; 439 tests
- 2026-12-31 — T5: exported functions get one block above export; -o also clears blocks v1 left after export or inside signatures; 435 tests. Accepted: a leftover whose @returns type was hand-edited still counts as v1's
- 2026-12-30 — T4: Babel for every file and text insertion instead of recast; no comment loss, modern syntax parses, non-UTF-8 files refused; 333 tests, 428 real files checked
- 2026-12-30 — T3: logic extracted into src/transform.js with no behaviour change; 125 tests pass
- 2026-12-30 — T2: node_modules untracked (604 files, still on disk), .gitignore and CI added; CI first runs after a push
- 2026-12-30 — T1: 119 tests pin v1 through the real CLI, with known bugs marked KNOWN-BAD
- 2026-12-30 — Plan approved
- 2026-12-30 — PLAN.md written (18 tasks); lead review tightened the license-header rule
- 2026-12-30 — Audit reviewed: plan all 19, tests first, arrows and methods behind a flag
- 2026-12-30 — Onboarded: survey, audit (19 findings) and docs
