# Audit: AutoJSDoc

2026-12-30. Audited by architect, typescript-reviewer and kit-curator, with key claims reproduced by the lead on scratch copies.
Skipped: security-reviewer (no auth, network, payments or secrets) and a11y-architect (no UI).

## Survey
- Public npm CLI, v1.0.1, MIT, 64 downloads in the last month (npm, 2026-11-30 to 2026-12-29). Repo: XixeBombilla/AutoJSDoc.
- ESM JavaScript, not TypeScript. 126 lines of source: `bin/cli.js` (71) and `src/generateJSDoc.js` (55).
- Published package matches the repo, apart from `.gitignore`, `node_modules` and the lockfile, which aren't in the tarball.
- 4 commits, all 2025-02-19. No git tags, issues or pull requests.
- 604 of 614 tracked files are `node_modules` (32 MB on disk); `.gitignore` is empty.

## Verify
| Check | Result |
|---|---|
| Build, typecheck, lint, test | None exist |
| CLI runs on Node 25.9.0 | Yes |
| `npm audit` | 0 vulnerabilities |

| Dependency | Installed | Latest on npm |
|---|---|---|
| @babel/parser | 7.26.9 | 8.1.9 |
| commander | 10.0.1 | 15.1.0 |
| recast | 0.20.5 | 0.25.5 |
| typescript | 5.7.3 | 7.1.2 |
| @types/node | 18.19.76 | 26.6.12 |

## Behaviour to keep
- `autojsdoc <file>`, `-o/--overwrite`, `--dry-run`, `--version`, in-place writes, exit 1 on errors.
- JS and TS input, and JSX in `.js` and `.jsx`, which works today.
- The description, `@param` and `@returns` template, and type guesses from parameter names when nothing better is known.
- Golden test: `examples/example.js` run with `-o` comes out byte-identical. Only A8 (`sorting` returns `any`, not `number`) and A19 (comment endings) may change it.

## Fix first
| Id | Severity | Finding | Fix | Effort |
|---|---|---|---|---|
| A1 | CRITICAL | In JS files, existing JSDoc is replaced even without `--overwrite`. The JS parser labels comments `Block`; the check looks for `CommentBlock` (`bin/cli.js:42,64-69`) | One parser for all files; only `/**` blocks count as JSDoc | S |
| A2 | CRITICAL | Writing a JSDoc block discards every other comment above the function: license headers, `eslint-disable`, `@ts-ignore`, `//` notes (`bin/cli.js:49`) | Replace only the JSDoc block, keep the rest in order | S |
| A3 | HIGH | No tests, so nothing protects current behaviour; logic sits inside the CLI action | Extract a pure `transform(source, options)`; add fixtures before other changes | M |
| A4 | HIGH | Crashes on modern syntax: `?.`, `??`, class fields and shebangs in JS; types in `.tsx` and `.mts`; `#private` and decorators in TS | Babel for everything, plugins by extension, `tokens: true`. Keep JSX in `.js` working | M |
| A5 | HIGH | Exported functions: comment lands between `export` and `function`, and existing docs are missed, so they end up with two blocks | Attach comments to the export node; recognise blocks v1 left behind | M |
| A6 | HIGH | Default, destructured and rest parameters print as `@param {any} undefined` | Handle each parameter shape | M |
| A7 | HIGH | Declared TypeScript types are ignored: `a: string` is documented as `any` | Use the declared type; guess only when there is none | M |
| A8 | HIGH | Return types are often wrong: every call, comparison and string join is `number`; returns inside `if` give `void`; async is ignored; TS literals give `any` | Walk all returns except nested functions; unknown calls become `any`; wrap async in `Promise` | M |

## Improvements
| Id | Severity | Finding | Fix | Effort |
|---|---|---|---|---|
| A9 | MEDIUM | Arrow functions, methods and most nested functions are skipped silently, though the README says "all functions" | Correct the README, or add support (changes what gets rewritten) | M |
| A10 | MEDIUM | Banner goes to stdout, so `--dry-run file.js > out.js` is invalid JS | Banner and status to stderr | S |
| A11 | MEDIUM | Syntax errors print raw stack traces; success message prints even when nothing was added | Short `file:line` errors; report the count | S |
| A12 | MEDIUM | Only the first file of a glob is processed; the rest are ignored with exit 0 | Accept several files | S |
| A13 | MEDIUM | File is rewritten even when unchanged, not atomically, and CRLF becomes LF | Skip unchanged files, keep line endings, write to a temp file then rename, keeping mode and symlinks | S |
| A14 | MEDIUM | Outdated dependencies; `typescript` is a runtime dependency but never imported; `engines` says Node 14 | Upgrade one at a time with tests green, recast on its own; drop `typescript` from runtime. Raising the Node minimum is a breaking change | M |
| A15 | MEDIUM | `node_modules` is committed, `.gitignore` and CONTRIBUTING.md are empty | Ignore and untrack (needs approval; no history rewrite); fill or drop CONTRIBUTING | S |
| A16 | MEDIUM | Type guesses match prefixes loosely: `issue` and `hash` become `boolean` | Require a word boundary after the prefix | S |
| A17 | LOW | `--version` says 1.0.0 on 1.0.1; no `files`, `repository`, `bugs` or `homepage`; `main` runs the CLI on import | Read version from package.json; complete the metadata | S |
| A18 | LOW | Not TypeScript, no lint or CI | Small strict TypeScript migration with plain `tsc`, after tests exist | M |
| A19 | LOW | `*/` is glued to the last line; stray blank line when there are no parameters | Clean formatting (changes the golden output) | S |

## Kit alignment
- No kit module applies and none is duplicated. A public MIT package can't depend on private `@guyze/*` packages.
- Worth borrowing from the `node-service` template: ESLint, tsconfig and Vitest setup (A3, A18).

## Kit candidates
None. The existing `write-file-atomic` candidate relates to A13 but shouldn't be copied as is: its 0600 file mode would change users' permissions.

## Leave as is
- Single-purpose CLI: no config files, plugins, watch mode, AI descriptions or bundler.
- Placeholder descriptions ("Automatically generated function description") stay; they are the tool's template.
