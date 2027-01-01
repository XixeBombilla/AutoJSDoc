---
project: autojsdoc
track: onboard
phase: build
current_task: null
needs_human: { type: approval, summary: "Review the finished 2.0.0 (docs/qa/B3.md), then decide on a pull request to main", since: "2027-01-01T20:46:51Z" }
blockers: []
updated: 2027-01-01T20:46:51Z
---

<!-- phase: idea | validation | brand | prd | plan | build | review | release | live | paused | dropped -->
<!-- needs_human: null, or { type: approval|decision|qa|question, summary: "...", since: "<ISO>" } -->

## Now
T13–T20 are built, reviewed and pushed to `v2`. Waiting for the human's review of 2.0.0: docs/qa/B3.md. Nothing is published.

## Next
Each step needs the human's yes:
1. Pull request `v2` to `main`; the action runs for real in check mode.
2. Date the CHANGELOG entry, merge, `npm publish`, delete the branch `v2`, tags `v2.0.0` and a moving `v2`.
3. Try fix mode on a test pull request.
4. Deprecate 1.x on npm.

## Recent
- 2027-01-01 — T18: version 2.0.0, packed and installed in an empty project, upgrade from 1.0.1 tried; final review of T13–T20: no code defects, docs fixed (T18b); 1244 tests
- 2027-01-01 — T17: T17: README, CHANGELOG with upgrade notes, CONTRIBUTING; every README command was run; T20b closes the action's last low findings
- 2027-01-01 — T20: T20: GitHub Action with check and fix modes; security review round 2 clean (0 critical, 0 high, 0 medium, 3 low)
- 2027-01-01 — T19: T19: --check lists functions without JSDoc and writes nothing (exit 1 if any, 2 on an error); T16b closes the T12b-T15 review
- 2027-01-01 — T16: T16: ESLint 10 with type-checked rules, run in every CI job; T13c fixes a false new.target warning. Review of T12b-T15: 0 critical, 0 high, 1 medium, 4 low
- 2026-12-31 — T15: T15: strict TypeScript, built with tsc to dist/; output identical to the JS version on 1234 files; T13b drops Babel 8's false redeclaration warning
- 2026-12-31 — T14: T14: commander 15.1.0, typescript is development-only; two runtime dependencies
- 2026-12-31 — T13: T13: @babel/parser 8.1.9, Node ^22.18 || >=24.11; output identical to the old parser on 9400 files
- 2026-12-31 — T12b: no placeholder on implementations whose overloads are documented; a Windows-only test fixed; 1094 tests
- 2026-12-31 — T7–T12 approved by the human; no placeholder on documented overloads; branch `v2` pushed so CI runs
- 2026-12-31 — T12: several files per run, safe writes, hostile names escaped; group review 0 critical, 0 high; 1063 tests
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
