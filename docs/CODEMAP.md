# Codemap: AutoJSDoc

Updated: 2026-12-31 · Stack: Node (ESM), @babel/parser, commander, typescript (tests) · Entry points: `bin/cli.js`, `src/transform.js`

## Layout

- `bin/` — the `autojsdoc` command: argument parsing, file reads and writes, messages
- `src/` — parse, find functions, build and splice text; only `writeFile.js` touches the disk
- `test/` — `node:test` suites, plus shared helpers, fixtures and frozen 1.x and safety code

## Key modules

| Path | Purpose | Main exports |
|---|---|---|
| `bin/cli.js` | Reads each file as strict UTF-8, runs `transform`, writes or prints, prints messages | `program` (commander); helpers `processFile`, `uniquePaths`, `summary`, `total` (not exported) |
| `src/transform.js` | Plans the edits for one source text and returns the new text with counts | default `transform(source, {filename, overwrite, allFunctions})` → `{code, added, replaced, removed, errors}` |
| `src/parse.js` | Babel parse with several plugin sets; output guard | default `parse`, `assertStillParses` |
| `src/findFunctions.js` | Lists functions in source order; with `allFunctions` also arrows, methods, nested | default `findFunctions` |
| `src/comments.js` | Reads comments, finds a function's JSDoc, builds insert/replace/remove edits | `readFile`, `inspectFunction`, `insertion`, `replacement`, `removals`, `applyEdits`, `isSectionHeader`, `splitsCoveredLine` |
| `src/params.js` | Parameter lines: names, type guesses, defaults, rest | default `describeParams` |
| `src/returns.js` | Return type from the body: literals, operators, `new`, Promise, module variables | default `inferReturnType`, `moduleVariables` |
| `src/types.js` | Copies declared TypeScript types as one-line JSDoc type text | `typeText`, `restText`, `returnText`, `membersOf` |
| `src/generateJSDoc.js` | Builds one block's text from params and return type | default `generateJSDoc` |
| `src/leftovers.js` | Recognises whole blocks 1.x generated, so `-o` can remove them | `isGenerated` |
| `src/nodes.js` | Node test, literal-to-type map and shared regexes | `isNode`, `LITERAL_TYPES`, `LINE_BREAK`, `IDENTIFIER` |
| `src/errors.js` | One-line messages for read, write and parse errors | `atPosition`, `describeError` |
| `src/printable.js` | Escapes control characters in names and messages before printing | default `printable` |
| `src/writeFile.js` | Replaces file content by temp file and rename; in-place fallback | default `writeFile(path, code, original)` |
| `test/helpers.js` | Runs the CLI with `spawnSync`, temp dirs, expected-block builders | `CLI_PATH`, `BANNER`, `spawnCli`, `runCli`, `withTempDir`, `document`, `block`, `documentedNames`, `paramTypes`, `returnType` |
| `test/fixtures.js` | Shared sources for the safety suite; flag fixtures | `fixtures`, `flagFixtures` |
| `test/safety.js`, `test/safety-types.js` | Independent check (shares no code with `src/`): output minus our blocks equals input, reparses, second run is a no-op | `assertSafe`, `compareBlocks`; type helpers |
| `test/v1.js` | Output 1.x wrote, frozen as data | `v1Block`, `v1Output` |

Test groups (`test/*.test.js`):
- Output rules: `transform`, `parse`, `comments`, `exports`, `preservation`, `ownership`, `all-functions`
- Types and values: `params`, `returns`, `types`
- Safety: `safety` (every fixture, with and without `-o`, CRLF, BOM)
- CLI and files: `cli` (options, messages, golden output), `files` (several files, one run), `writeFile` (each failure step), `hostile` (names, contents, devices)

## Data flow

UTF-8 text, BOM kept → `parse` (Babel) → `moduleVariables` → `findFunctions` → `comments` finds existing JSDoc → `params` / `returns` / `types` → `generateJSDoc` → `comments` edits → `applyEdits` → `assertStillParses` → stdout (`--dry-run`) or `writeFile`.

## Commands

- `npm test` — `node --test "test/**/*.test.js"`; `npm start` — `node bin/cli.js`
- `autojsdoc <files...>` — **rewrites each changed file in place**; no preview
- `autojsdoc <files...> --dry-run` — prints the new code to stdout, writes nothing

## CLI options

- `-o, --overwrite` — replaces the JSDoc above a function (unless a directive locks it) and removes 1.x leftovers; other comments stay
- `--dry-run` — show output without modifying files
- `--all-functions` — also document arrows, function expressions, methods, nested functions
- `--version`

## Conventions

- ESM, `.js` import paths. `src/` edits are text splices (CRLF, BOM kept); only `writeFile.js` does file I/O.
- Tests use `node:test`; no lint script. CI (`.github/workflows/ci.yml`): `npm ci` + `npm test` on Ubuntu (Node 22, 24, 26), macOS and Windows (Node 24).
