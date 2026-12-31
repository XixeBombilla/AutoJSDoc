# Codemap: AutoJSDoc

Updated: 2026-12-31 · Stack: Node (ESM), @babel/parser, commander · Entry points: `bin/cli.js`, `src/transform.js`

## Layout

- `bin/` — command-line entry point; all file I/O lives here
- `src/` — pure transform: parse, find functions, read and edit comments, build text
- `test/` — `node:test` suites, plus shared helpers, fixtures and 1.x and safety code

## Key modules

| Path | Purpose | Main exports |
|---|---|---|
| `bin/cli.js` | Reads file as strict UTF-8, calls `transform`, prints or writes | flags `<file>`, `-o`, `--dry-run` |
| `src/transform.js` | Inserts blocks into the source text, keeps other bytes, checks result parses | `transform(source, {filename, overwrite})` → `{code, added, replaced}` |
| `src/parse.js` | Babel parse with several option sets; output guard | `parse`, `assertStillParses` |
| `src/findFunctions.js` | Lists function declarations in source order, incl. under `export` | default `findFunctions` |
| `src/comments.js` | Finds a function's JSDoc, insertion point; builds text edits | `readFile`, `inspectFunction`, `insertion`, `replacement`, `removals`, `applyEdits` |
| `src/leftovers.js` | Recognises blocks 1.x generated, so `-o` removes only those | `isGenerated` |
| `src/generateJSDoc.js` | Builds block text; guesses types from names and literals | default `generateJSDoc` |
| `test/helpers.js` | Runs CLI via `spawnSync`, temp dirs, expected-block builders | `spawnCli`, `runCli`, `withTempDir`, `block`, `document` |
| `test/fixtures.js` | Shared sources run by the safety suite (with and without `-o`, CRLF, BOM) | `fixtures` |
| `test/safety.js` | Independent check: output minus our blocks equals input, parses, second run is a no-op | `assertSafe`, `compareBlocks` |
| `test/v1.js` | Output 1.x wrote, frozen as test data | `v1Block`, `v1Output` |
| `test/*.test.js` | `transform`, `parse`, `comments`, `exports`, `preservation`, `known-bad` (pins current bugs by AUDIT ID), `cli`, `safety` | — |

## Data flow

UTF-8 text (BOM kept) → `parse` (Babel) → `findFunctions` → `comments` finds existing JSDoc → `generateJSDoc` → `comments` edits → `applyEdits` → `assertStillParses` → stdout (`--dry-run`) or file write.

## Commands

- `npm test` — `node --test "test/**/*.test.js"`
- `node bin/cli.js <file> --dry-run` — prints the result, changes nothing
- `node bin/cli.js <file>` — **overwrites the file in place**; without `--dry-run` there is no preview
- `-o` / `--overwrite` — replaces the JSDoc above a function (unless a directive locks it) and removes 1.x leftovers; other comments stay

- CI (`.github/workflows/ci.yml`): `npm ci` + `npm test` on push and PR; Ubuntu (Node 22, 24, 26), macOS and Windows (Node 24).

## Conventions

- ESM, `.js` import paths; `src/` has no I/O. Edits are text splices (CRLF, BOM kept).
- Tests use `node:test`; no lint script.
