# Decisions: AutoJSDoc

Newest first. One entry per decision.

## 2027-01-01 — GitHub Action: what fix mode may touch
- Fix mode never commits to the default branch; those pull requests, and those from forks, are only checked. Other long-lived
  branches do get commits when they are a pull request's head. The README says so.
- No check of who opened the pull request: private organisation members can show up as plain contributors.
- Each run installs the newest compatible @babel/parser and commander. Normal for npm packages; not locked.
- The check example keeps the checkout's read-only token: the action fetches history with it, which private repositories need.

## 2026-12-31 — No placeholder block when an overload is already documented
- Context: 1.x put a placeholder above the implementation although editors show the overload's own docs
- Decision: skip the implementation when any of its overloads has JSDoc
- Alternatives: keep 1.x behaviour
- Decided by: human

## 2026-12-31 — `-o` keeps `@type`, `@satisfies` and `@overload` blocks
- Context: replacing them would remove type information JavaScript users rely on
- Decision: they count as documentation and are never replaced
- Alternatives: replace them like any other block, as v1 did
- Decided by: lead (routine, protects user code)

## 2026-12-31 — Unknown `+` results are documented as `any`
- Context: real code showed string joins such as `path + ext` documented as `number`
- Decision: `number` only when each side is a known number or a plain parameter; otherwise `any`, because a wrong type is worse than none
- Alternatives: keep `number` for every unknown `+`, as v1 did
- Decided by: lead (routine)

## 2026-12-31 — GitHub Action for pull requests, in 2.0.0
- Context: the human suggested a workflow that fixes missing JSDoc on pull requests
- Decision: add `--check` (T19) and an action with fix and check modes (T20), built before the docs and release tasks and shipped with 2.0.0
- Alternatives: ship it later as 2.1.0; check mode only
- Decided by: human

## 2026-12-30 — Edit source text directly instead of upgrading recast (PLAN.md)
- Context: the tool only adds or replaces comments, but recast reprints code and re-parses it with esprima, which causes several crashes
- Decision: parse with Babel, insert text at positions, drop recast; approved with the plan
- Alternatives: keep recast with `tokens: true` and upgrade it (the fallback if T4 fails review twice)
- Decided by: agent, approved by human

## 2026-12-30 — Plan all 19 audit findings
- Context: audit review (AUDIT.md)
- Decision: tests first, then every fix; arrow functions and methods are documented only behind a new flag, so default runs keep their current reach
- Alternatives: fix-first only (A1–A8), critical patch only (A1–A3), park it
- Decided by: human

## 2026-12-30 — Onboarded into the office
- Context: published in February 2025 and not updated since; the owner wants it improved without losing current functionality
- Decision: register as an existing project and audit before changing code
- Alternatives: rewrite from scratch
- Decided by: human
