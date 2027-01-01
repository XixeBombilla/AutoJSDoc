# Codemap: AutoJSDoc

Updated: 2027-01-01 · Stack: TypeScript (strict, ESM, built with `tsc` to `dist/`), @babel/parser, commander, ESLint, `node:test` · Entry points: `src/cli.ts` (CLI, built to `dist/cli.js`), `src/transform.ts`, `action/run.ts` (GitHub Action)

## Layout

- `src/` — the library and CLI: parse, find functions, build and splice text; only `writeFile.ts` touches the disk
- `action/` — `run.ts`, the GitHub Action script: checks or fixes the pull request's changed files
- `action.yml` — the composite action definition; `examples/` — sample source and workflows
- `test/` — `node:test` suites (`*.test.ts`, run directly), plus shared helpers, fixtures and frozen 1.x and safety code
- `dist/` — tsc output, untracked; tests and the CLI run from it
- `.github/workflows/` — `ci.yml` (lint, typecheck, test) and `action-test.yml` (runs the action on itself)

## Key modules

| Path | Purpose | Main exports |
|---|---|---|
| `src/cli.ts` | Commander program: reads each file as strict UTF-8, runs `transform`, writes or prints, `--check` mode, messages and exit codes | none (top-level script); `--version` from package.json |
| `src/transform.ts` | Plans the edits for one source text; returns the new text, counts and the `missing` list | default `transform(source, {filename, overwrite, allFunctions})` → `{code, added, replaced, removed, errors, missing}` |
| `src/parse.ts` | Babel parse with several plugin sets; output guard | default `parse`; `assertStillParses`, `isTypeScript`, `babel` |
| `src/findFunctions.ts` | Lists functions in source order; with `allFunctions` also arrows, methods, nested; handles TypeScript overloads | default `findFunctions`; `reportAs`, types `DocTarget`, `FoundFunction` |
| `src/comments.ts` | Reads comments, finds a function's JSDoc, builds insert/replace/remove edits | `readFile`, `inspectFunction`, `insertion`, `replacement`, `removals`, `applyEdits`, `isSectionHeader`, `splitsCoveredLine`, `commentsWithin`, `docsWithin`, `lineNumber`; types `Comment`, `Edit`, `SourceFile` |
| `src/params.ts` | Parameter lines: names, type guesses, defaults, rest | default `describeParams`; type `Entry` |
| `src/returns.ts` | Return type from the body: literals, operators, `new`, Promise, module variables | default `inferReturnType`; `moduleVariables` |
| `src/types.ts` | Copies declared TypeScript types as one-line JSDoc type text | `typeText`, `restText`, `returnText`, `membersOf`; type `Member` |
| `src/generateJSDoc.ts` | Builds one block's text from params and return type | default `generateJSDoc` |
| `src/leftovers.ts` | Recognises whole blocks 1.x generated, so `-o` can remove them | `isGenerated` |
| `src/nodes.ts` | Node test, literal-to-type map and shared regexes | `isNode`, `LITERAL_TYPES`, `LINE_BREAK`, `IDENTIFIER`; types `Span`, `Located` |
| `src/errors.ts` | One-line messages for read, write and parse errors | `atPosition`, `describeError` |
| `src/printable.ts` | Escapes control characters in names and messages before printing | default `printable` |
| `src/writeFile.ts` | Replaces file content by temp file and rename; in-place fallback | default `writeFile(path, code, original)` |
| `action/run.ts` | Action logic: reads the pull request event, finds changed files, runs the CLI in batches, commits in fix mode | none (script); uses `printable` from `src/` |
| `action.yml` | Action inputs (`mode`, `all-functions`, `version`, `local-build`) and outputs (`files`, `changed`, `status`) | composite action, runs `action/run.ts` with Node 24 |
| `test/helpers.ts` | Runs the CLI with `spawnSync`, temp dirs, expected-block builders | `CLI_PATH`, `BANNER`, `spawnCli`, `runCli`, `withTempDir`, `document`, `block`, `documentedNames`, `paramTypes`, `returnType` |
| `test/fixtures.ts` | Shared sources for the safety suite; flag fixtures (not linted) | `fixtures`, `flagFixtures` |
| `test/safety.ts`, `test/safety-types.ts` | Independent check (shares no code with `src/`): output minus our blocks equals input, reparses, second run is a no-op | `assertSafe`, `compareBlocks`; `assertWellFormed`, `walk` |
| `test/v1.ts` | Output 1.x wrote, frozen as data | `v1Block`, `v1Output` |
| `eslint.config.js` | ESLint flat config: recommended JS and typed TypeScript rules; ignores `dist/`, `examples/`, `test/fixtures.ts` | default config |
| `tsconfig.json`, `tsconfig.build.json` | Strict typecheck of `src`, `test`, `action` (no emit); build config emits `src` to `dist/` | — |

Test groups (`test/*.test.ts`):
- Output rules: `transform`, `parse`, `comments`, `exports`, `preservation`, `ownership`, `all-functions`, `overloads`
- Types and values: `params`, `returns`, `types`
- Safety: `safety` (every fixture, with and without `-o`, CRLF, BOM)
- CLI and files: `cli` (options, messages, golden output), `check` (`--check` mode), `files` (several files, one run), `writeFile` (each failure step), `hostile` (names, contents, devices)
- Packaging and docs: `package` (the packed tarball's contents), `readme` (README workflows match `examples/workflows/`; options table matches `--help`), `action` (the GitHub Action script against temp repositories)

## Data flow

UTF-8 text, BOM kept → `parse` (Babel) → `moduleVariables` → `findFunctions` (overloads grouped) → `comments` finds existing JSDoc → `params` / `returns` / `types` → `generateJSDoc` → `comments` edits → `applyEdits` → `assertStillParses` → stdout (`--dry-run`), `missing` report (`--check`), or `writeFile`.

GitHub Action: pull request event → `action/run.ts` finds changed JS/TS files → dist CLI (npm package or `local-build`) runs in batches → check mode reports and sets `status`; fix mode commits to the pull request branch (same-repo, non-default branch only).

## Commands

- `npm run build` — clears `dist/` and runs `tsc -p tsconfig.build.json`
- `npm test` — builds, then `node --test "test/**/*.test.ts"`
- `npm run typecheck` — `tsc` (no emit); `npm run lint` — ESLint with `--max-warnings 0`
- `npm start` — `node dist/cli.js`
- `autojsdoc <files...>` — **rewrites each changed file in place**; no preview
- `autojsdoc <files...> --dry-run` — prints the new code to stdout, writes nothing
- `autojsdoc <files...> --check` — lists functions without JSDoc, writes nothing

## CLI options

- `-o, --overwrite` — replaces the JSDoc above a function (unless a directive locks it) and removes 1.x leftovers; other comments stay
- `--dry-run` — show output without modifying files
- `--all-functions` — also document arrows, function expressions, methods, nested functions
- `--check` — list functions without JSDoc, write nothing; exit 1 if any are missing, 2 on an error (conflicts with `--overwrite` and `--dry-run`)
- `--version`

## Action inputs

- `mode` — `check` (default) or `fix`; fork pull requests and default-branch pull requests get `check`
- `all-functions` — `"true"` or `"false"`; `version` — npm version or dist-tag (2.0.0 or later); `local-build` — `"true"` runs `dist/` from this repo (testing only)

## Conventions

- ESM. Source is `.ts`, run by Node's type stripping; imports use `.ts` extensions (`rewriteRelativeImportExtensions`); `verbatimModuleSyntax`, `erasableSyntaxOnly`.
- `src/` edits are text splices (CRLF, BOM kept); only `writeFile.ts` does file I/O, and `action/run.ts` is the only other code that touches the disk or runs processes.
- Tests use `node:test` and run from `dist/` (`helpers.ts` `CLI_PATH`), so `npm test` builds first. Test helpers and safety code are typed TypeScript; `test/fixtures.ts` is excluded from lint.
- CI (`.github/workflows/ci.yml`): `npm ci`, `npm run lint`, `npm run typecheck`, `npm test` on Ubuntu (Node 22.18.0, 22, 24, 26), macOS and Windows (Node 24). `action-test.yml` runs the action in check mode on Ubuntu, macOS and Windows.
