---
project: autojsdoc
track: onboard
phase: build
current_task: null
needs_human: { type: qa, summary: "Try T1–T6 (docs/qa/B1.md, 5 min) and answer the overloads question", since: "2026-12-31T08:14:58Z" }
blockers: []
updated: 2026-12-31T08:14:58Z
---

<!-- phase: idea | validation | brand | prd | plan | build | review | release | live | paused | dropped -->
<!-- needs_human: null, or { type: approval|decision|qa|question, summary: "...", since: "<ISO>" } -->

## Now
T1–T6 done and reviewed as a group. Waiting for human review (docs/qa/B1.md).

## Next
- After approval: T7–T12 (types, --all-functions, CLI output, several files), then the second review stop
- Ask at this stop: push a branch so CI runs on Windows and Linux

## Recent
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
