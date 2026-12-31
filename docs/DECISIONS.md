# Decisions: AutoJSDoc

Newest first. One entry per decision.

## 2026-12-30 — Edit source text directly instead of upgrading recast (proposed in PLAN.md)
- Context: the tool only adds or replaces comments, but recast reprints code and re-parses it with esprima, which causes several crashes
- Decision: parse with Babel, insert text at positions, drop recast; takes effect when the plan is approved
- Alternatives: keep recast with `tokens: true` and upgrade it (the fallback if T4 fails review twice)
- Decided by: agent, pending human approval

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
