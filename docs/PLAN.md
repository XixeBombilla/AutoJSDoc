# Plan: AutoJSDoc — audit fixes, 2.0.0

Track: onboard
PRD: docs/PRD.md (describes what exists). Approved scope: findings A1–A19 in docs/AUDIT.md, see docs/DECISIONS.md.

## Tasks
Each task is small enough for one builder session.
| ID | Task | Depends on | Kit module | Agent | Status |
|---|---|---|---|---|---|
| T1 | Characterise v1 with tests that spawn the CLI | — | — | builder | done |
| T2 | Untrack node_modules, fill .gitignore, add CI | T1 | — | builder | done |
| T3 | Extract a pure `transform(source, options)` | T2 | — | builder | done |
| T4 | One parser, insert text instead of reprinting, keep other comments | T3 | — | builder | done |
| T5 | Exported functions and blocks v1 left behind | T4 | — | builder | done |
| T6 | Clean block formatting, new golden output | T5 | — | builder | done |
| T7 | Parameter shapes and stricter name guesses | T6 | — | builder | done |
| T8 | Use declared TypeScript types | T7 | — | builder | done |
| T9 | Return type inference | T8 | — | builder | done |
| T10 | `--all-functions` flag | T9 | — | builder | done |
| T9b | Fix the T7 and T9 review findings | T10 | — | builder | done |
| T11 | CLI output, errors, version and package metadata | T9b | — | builder | done |
| T10b | Fix the T10 review findings | T11 | — | builder | done |
| T12 | Several files and safe writes | T10b | — | builder | done |
| T12b | No placeholder on documented overloads | T12 | — | builder | done |
| T13 | @babel/parser 8 and the new Node minimum | T12 | — | builder | done |
| T14 | commander 15, drop `typescript` from runtime | T13 | — | builder | done |
| T15 | Migrate to strict TypeScript, built with `tsc` | T14 | — | builder | done |
| T16 | ESLint and the full CI pipeline | T15 | — | builder | done |
| T19 | `--check`: report missing JSDoc without writing | T16 | — | builder | done |
| T20 | GitHub Action for pull requests, fix and check modes | T19 | — | builder | done |
| T17 | README, CHANGELOG with upgrade note, CONTRIBUTING | T20 | — | builder | in_progress |
| T18 | Release readiness: tarball check (no publish) | T17 | — | builder | todo |

D tasks (Agent `ux-designer`) design a feature before its build tasks; they end at a design review gate.
Status values: todo · in_progress · review · done · blocked

There are no D tasks: the tool has no UI.

## Verify commands
- build: none until T15, then `npm run build`
- typecheck: none until T15, then `npm run typecheck`
- lint: none until T16, then `npm run lint`
- test: `npm test` (created by T1, the first task)

Until T15, also run `node bin/cli.js examples/example.js --dry-run` as a smoke check. From T15 it is `node dist/cli.js`.

## Feature boundaries
Human review happens after these task groups: <T1–T6>, <T7–T12>, <T13–T20>

- **T1–T6, safe on any file:** no lost comments, no crashes on modern syntax, exports handled, clean format.
- **T7–T12, better docs and CLI:** correct types, the new flag, several files, safe writes.
- **T13–T20, modern package:** dependencies, TypeScript, CI, `--check` and the GitHub Action, docs, tarball check. Run order: T13–T16, T19, T20, T17, T18. Ends at the release gate.

## Human decision
- [x] Approved on 2026-12-30

## Coverage
| Finding | Closed by | | Finding | Closed by |
|---|---|---|---|---|
| A1 | T4 | | A11 | T11 |
| A2 | T4 | | A12 | T12 |
| A3 | T1 (tests), T3 (extract) | | A13 | T4 (line endings), T12 (writes) |
| A4 | T4 | | A14 | T4 (recast), T13 (Babel, engines), T14 (commander, typescript, @types/node) |
| A5 | T5 | | A15 | T2 (untrack, ignore), T17 (CONTRIBUTING) |
| A6 | T7 | | A16 | T7 |
| A7 | T8 | | A17 | T11 (T15 updates paths) |
| A8 | T9 (literals already in T4) | | A18 | T2 (first CI), T15 (TypeScript), T16 (lint, full CI) |
| A9 | T10 (flag), T17 (README) | | A19 | T6 |
| A10 | T11 | | | |

## Design choices

### Drop recast instead of upgrading it (deviates from the lead's leaning)
The tool only inserts or replaces comment text. From T4 it parses with Babel, finds positions, and edits the source
string directly.
- Everything outside our own blocks stays byte-identical by construction: formatting, tabs, CRLF, shebang, other comments.
- The token re-parsing trap (esprima crashing on `#private`) disappears, and so does one dependency upgrade.
- Cost: a small generic AST walker and our own comment lookup, both in T4.
- Fallback if T4 fails review twice: keep recast, pass `tokens: true`, and add a task to upgrade it to 0.25.5. Its
  `acorn` peer dependency is optional, so users' installs aren't affected.

### The golden output changes twice, not once
AUDIT.md asks for `examples/example.js -o` to stay byte-identical, but two approved findings contradict that:
- A19 (T6) moves `*/` to its own line.
- A8 (T9) turns `sorting`'s `@returns {number}` into `{any}`, because it returns an unknown call.

It must stay byte-identical through T1–T5. Each later change is made only in the task that names it.

### The flag: `--all-functions`
Opt-in, no short form. `--all` alone could be read as "all files".

| Function | Default | With `--all-functions` |
|---|---|---|
| Function declaration, including `export`, `export default`, async, generator | yes | yes |
| Function declaration inside a block, arrow, function expression or method, with no function declaration around it | yes (as today) | yes |
| Function declaration nested in a function declaration, at any depth | no (as today) | yes |
| Arrow or function expression assigned to a single variable, or to a member (`exports.x = …`, `A.prototype.b = …`) | no | yes, above the whole statement |
| `export default` arrow | no | yes |
| Object methods, and properties holding a function | no | yes |
| Class methods (static, async, private too) and class fields holding a function | no | yes |
| Constructors | no | yes, without `@returns` |
| Getters | no | yes, `@returns` only |
| Setters | no | yes, `@param` only |
| Callbacks passed as arguments, IIFEs, returned or default-value functions, functions wrapped in a call (`useCallback(…)`), `const a = …, b = …` | no | no |
| Signatures without a body: overloads, `declare`, abstract, interface members | no (as today) | no |

Parentheses, `as` and `satisfies` around a function are looked through. Names come from the function, then the
variable, property or member. Computed keys and unnamed functions use `anonymousFunction`, as today.

### Which comment is a function's JSDoc
- It starts with exactly `/**`. `/* … */`, `/*! … */`, `/*** … */`, `/**/` and `//` are never JSDoc.
- It sits before the function with only whitespace or other comments between them. Blank lines are allowed, as today.
- File-level blocks don't count: those with `@license`, `@preserve`, `@copyright`, `@file`, `@fileoverview`,
  `@overview`, `@module`, `@typedef` or `@callback` at the start of a comment line. So does an untagged license header, wherever it
  sits: no `@param`, `@arg`, `@argument`, `@return` or `@returns`, and a comment line that starts with
  `SPDX-License-Identifier`, with `Copyright` plus a year, `(c)` or `©`, or with `Licensed under` (also after
  "This file/code/source code/software is").
  Merely mentioning a license isn't enough: `/** Validates a license key. */` above a function is its documentation.
- With several candidates, the nearest one is the function's block.
- A block with `@type`, `@satisfies` or `@overload` at the start of a line counts as documentation, but `-o` never replaces it:
  JavaScript users rely on it for type checking.
- A comment that starts and ends on the line where the previous statement ends belongs to that statement. One that runs
  onto later lines is the function's (accepted: v1 and we write blocks there ourselves).
- A new block goes directly above the function, but above any adjacent directive comments (`@ts-ignore`,
  `@ts-expect-error`, `eslint-disable-next-line`, `prettier-ignore`, `biome-ignore`, `$FlowFixMe`, `deno-lint-ignore`, `oxlint-disable-next-line`, `istanbul`, `c8`, `v8`), because
  those must stay next to the code they affect.

## Task details

### T1 — Characterise v1 with tests that spawn the CLI
Closes: A3 (part)
Files: package.json, test/helpers.js, test/cli.test.js, test/known-bad.test.js, .gitattributes
Action: Add `"test": "node --test \"test/**/*.test.js\""`. Use the explicit pattern: a bare `node --test` would run
every file under `test/`. The helper copies input to a temp folder, spawns `bin/cli.js` through one `CLI_PATH`
constant, and returns stdout, stderr, exit code and the resulting file. Write CRLF, BOM and similar input as strings in
the tests. Mark `test/fixtures/` and `examples/` as `-text` in .gitattributes, so Windows checkouts keep their bytes. Add no dependency and change nothing in `bin/` or `src/`.
Done when:
- Kept behaviour is covered: in-place write, `-o`, `--overwrite`, `--dry-run` leaves the file untouched, `--version`
  exits 0, missing file and missing argument exit 1, JS, TS, and JSX in `.js` and `.jsx`.
- Golden: `examples/example.js` with `-o` is byte-identical.
- Reach is pinned: functions nested in an arrow, an `if` and a class method are documented; one nested in a function
  declaration, an arrow and a method are not.
- Every name guess and every return kind handled today has a case.
- Wrong outputs are asserted as they are today in `known-bad.test.js`, each titled `KNOWN-BAD A<n>`. At least one each
  for A1, A2, A4, A5, A6, A7, A8, A10, A11, A12, A13 (CRLF), A16, A17 and A19.
- `npm test` passes, and `git status` shows no example or source changes after a run.
Risk: low

### T2 — Untrack node_modules, fill .gitignore, add CI
Closes: A15 (part), A18 (part)
Files: .gitignore, .github/workflows/ci.yml, git index
Action: Ignore `node_modules/`, `dist/`, `*.tgz`, `coverage/` and `.DS_Store`. Run `git rm -r --cached node_modules`.
The files stay on disk and history isn't rewritten. CI runs `npm ci` and `npm test` on push and pull request, with
`permissions: contents: read`, on Ubuntu with Node 22, 24 and 26, plus macOS and Windows with Node 24.
Done when: `git ls-files node_modules` is empty; the folder still exists on disk; package-lock.json stays tracked;
`npm ci && npm test` passes in a fresh clone in a temp folder. The first real CI run waits for a push (human gate).
Risk: low — large diff, so commit it alone.

### T3 — Extract a pure `transform(source, options)`
Closes: A3 (rest)
Files: src/transform.js, bin/cli.js, test/transform.test.js
Action: Move parsing, visiting and printing out of the CLI action. Signature:
`transform(source, { filename, overwrite }) → { code, added, replaced }`. It does no file access, logging or exit. The CLI keeps
arguments, reading, writing and messages. Behaviour doesn't change.
Done when: every T1 test passes unedited, including the known-bad ones; direct tests cover a JS file, a TS file, the
counts, and a file with no functions.
Risk: low

### T4 — One parser, insert text instead of reprinting, keep other comments
Closes: A1, A2, A4, A13 (line endings), A14 (recast)
Files: src/parse.js, src/findFunctions.js, src/comments.js, src/transform.js, src/generateJSDoc.js (+ tests, package.json, lockfile)
Action:
- `parse.js`: Babel for every file. `.ts`, `.mts`, `.cts`: `typescript`, no `jsx`. `.tsx`: both. Everything else: `jsx`.
  Decorators everywhere, including parameter decorators and `accessor` fields; if one decorators plugin rejects a file,
  try the other. `sourceType` is `module` for `.mjs` and `.mts`, otherwise `unambiguous`. Set `errorRecovery` and
  `allowReturnOutsideFunction`, plus the other "allow outside" options needed to stay as tolerant as today.
- `findFunctions.js`: a generic walker with the default reach from the table above.
- `comments.js`: the comment rules above. Edits are applied to the source from last to first, use the file's own line
  ending, and copy the function's indentation.
- `generateJSDoc.js`: handle Babel's literal nodes, so string, number, boolean and null returns don't regress in JS.
- For exports, keep today's placement; T5 changes it. Remove `recast`.
Done when:
- KNOWN-BAD tests for A1, A2, A4 and A13 (CRLF, BOM, reformatted signature) are flipped; "an unchanged file is rewritten" waits
  for T12. A trailing `// tail` on the previous function survives. The golden and reach tests pass unedited.
- Without `-o`, existing JSDoc in JS and TS is untouched, and a second run changes nothing.
- With `-o`, a license header, `//` note, `eslint-disable-next-line`, `@ts-ignore` and trailing comment around the
  function all survive in order, and the directives still sit next to the function.
- A TS function under a plain `/* note */` now gets a block, and the note stays.
- A `/**` license header directly above the first function survives with and without `-o`, while a function documented as
  `/** Validates a license key. */` gets no second block.
- These parse: `?.`, `??`, class fields, `#private` in JS and TS, shebang, top-level `return`, top-level `await`,
  sloppy-mode octals, `.tsx` types, `.mts`, `.cts`, `<T>x` casts in `.ts`, decorators before and after `export`, and
  parameter decorators.
- CRLF, tabs, BOM, a missing final newline, an empty file and a comment-only file keep every other byte unchanged.
- A file that is not valid UTF-8 is refused with exit 1 and left untouched: decoding it loosely corrupts bytes far from our
  blocks. Many functions on one long line take roughly linear time.
- Two functions on one line, and `if (x) function f() {}`, still give valid code.
- For every fixture, removing our blocks from the output gives back the original source. With `-o`, compare both sides
  with the functions' JSDoc blocks removed.
Risk: high — replaces the core. The last check is the main safeguard.
Review: code-reviewer as well as typescript-reviewer

### T5 — Exported functions and blocks v1 left behind
Closes: A5
Files: src/comments.js, src/findFunctions.js, src/transform.js (+ tests)
Action: For `export` and `export default` functions, treat the export statement as the place to look for and insert
blocks. Also look between `export` and `function`: a `/**` block there counts as existing docs. T1 showed that v1, run
again, also leaves blocks inside the signature (`function /** … */ a()`, `function() /** … */ {}`), one more per run. Only
blocks with v1's generated text count there; a hand-written comment in a signature is never touched.
Done when:
- A new block goes above `export`, `export default`, `export async` and `export default async`, and above an unnamed
  default export.
- Docs above `export` are recognised, so there is no second block. A directive above `export` (`// @ts-ignore`) stays next to
  it: the block goes above the directive.
- A file processed by v1 (block after `export`) is unchanged without `-o`. With `-o` it ends with exactly one block,
  above `export`. The same holds when both positions have a block.
- v1 output after two default runs, and after three `-o` runs, ends with exactly one block above `export` with `-o`, and is
  left alone without it. `/** @type {X} */` inline parameter comments survive.
- Non-JSDoc comments between `export` and `function` stay where they are.
- Running `-o` twice gives the same result as once. KNOWN-BAD A5 is flipped.
Risk: medium — files already processed by v1 are the common case.

### T6 — Clean block formatting, new golden output
Closes: A19
Files: src/generateJSDoc.js, examples/example.js, examples/example.ts (+ tests)
Action: Update the `block()` test helper once, rather than each test. Put `*/` on its own line and drop the blank line when there are no parameters. Regenerate both examples.
Done when: the golden test matches the new examples, whose diff touches only comment endings; a function without
parameters has no empty line; nested functions have every block line indented correctly; v1 blocks with the glued `*/`
are recognised and replaced by `-o`; KNOWN-BAD A19 is flipped.
Risk: low

### T7 — Parameter shapes and stricter name guesses
Closes: A6, A16
Files: src/params.js, src/generateJSDoc.js (+ tests)
Action:
- Default: `[a=1]`, typed from a literal default, otherwise from the name. Show the default only if it is a simple
  literal, identifier, `{}` or `[]` that can't break the comment; otherwise print `[a]`.
- Destructured object: `@param {Object} param0`, then one line per property (`param0.a`), nested too, using the
  property key rather than its alias. Destructured array: `@param {Array} param0`. The number is the parameter's position.
- Rest: `@param {...any} args`. TS parameter properties are unwrapped, and a TS `this` parameter is skipped.
- Name guesses need a boundary after the prefix: end of name, uppercase letter, digit, `_` or `$`. Add the whole words
  `number`, `string` and `array`, which are guessed correctly today only through loose prefixes.
Done when: each shape and combination has a test, including `{ a = 1, ...rest } = {}`, `[x, y] = []`, an empty pattern
and a default string containing `*/`; no output contains `undefined` as a name; `issue`, `hash`, `candidate` and
`names` become `any`; `isOpen`, `is_open`, `IS_OPEN`, `count`, `count2`, `strName` and `number` keep their type;
KNOWN-BAD A6 and A16 are flipped.
Risk: medium

### T8 — Use declared TypeScript types
Closes: A7
Files: src/types.js, src/params.js, src/generateJSDoc.js (+ tests)
Action: Copy the declared parameter and return types from the source text, without comments and on one line. Order for
parameters: declared type, literal default, name guess, `any`. Fall back to `any` if the text contains `*/` or
unbalanced braces.
Done when: tests cover primitives, unions, generics, object types, function types, tuples, a multi-line type and a type
containing a comment; `a?: string` prints `{string} [a]`; `...a: string[]` prints `{...string} a`; a typed
destructured parameter uses its type on the root line and known member types on property lines; a declared return type
wins, `x is T` gives `boolean` and `asserts x` gives `void`; JS output is unchanged; KNOWN-BAD A7 is flipped.
Risk: medium

### T9 — Return type inference
Closes: A8
Files: src/returns.js, src/generateJSDoc.js, examples/example.js (+ tests)
Action: Used only when no return type is declared. Collect every `return` in the body, without entering nested
functions or classes.
- Comparisons, `!`, `in` and `instanceof` give `boolean`; arithmetic gives `number`; `typeof` and templates give `string`.
- `+` gives `string` if either side is a string literal, a template or a parameter documented as `string`. It gives `number`
  only if each side is a known number or a plain parameter (so `add(a, b)` stays as today), otherwise `any`.
- `new Foo()` gives `Foo`. Unknown calls, `await` and identifiers give `any`. A conditional combines both branches.
- Different types become a union without duplicates; any `any` makes the result `any`. A bare `return;` next to a value
  adds `undefined`.
- Async wraps in `Promise<…>`. Generators give `Generator` and `AsyncGenerator`.
Done when: tests cover each rule, returns inside `if`, `switch`, `try` and loops, returns only inside a nested function
(`void`), no return (`void`), async without return (`Promise<void>`), and a declared `Promise<T>` not wrapped twice.
Array, Object and Function results are unchanged. The only golden change is `sorting` to `{any}`. KNOWN-BAD A8 is flipped.
Risk: medium — falling off the end of a function isn't detected; accepted and documented in T17.

### T9b — Fix the T7 and T9 review findings
Closes: A6, A8, A16 (review fixes)
Files: src/returns.js, src/params.js (+ tests)
Action and done when, each with a failing test first:
- A parameter guessed as `string` from its name only matters as a direct operand of `+`: it never reaches a return type through
  conditionals, logical or sequence expressions, and not at all once it is reassigned.
- Reassignment includes writes in nested functions and `for (x in …)` / `for (x of …)` targets.
- Numeric property keys get no line: `param0.0` is invalid JSDoc.
- The name guess is used only without a default, or when the default is `undefined` or an identifier. Any other default that shows
  no type of its own, `null` included, gives `any`.
- `paramN` never repeats the name of a real parameter, and a key destructured twice gets one line.
- `new X()` gives `any` when `X` is a module-level variable that isn't a class, function or import.
- Shared literal types and node test live in one place.
Accepted: a `return` in `finally` is listed next to the `try` one (too wide, not wrong).

### T10 — `--all-functions` flag
Closes: A9 (flag)
Files: src/findFunctions.js, src/transform.js, src/generateJSDoc.js, bin/cli.js, test/safety.js (+ tests)
Action: First, with no behaviour change: `findFunctions` returns each function's name, statement and where its signature starts,
and the other modules use only those instead of searching for the word `function`. Rework `test/safety.js` the same way: a
block must sit above the statement that holds its function, worked out from its own Babel parse, for every kind of function.
Also from the T8 review: the check compares each documented type with the declared type of that same parameter, member or
return, read through the `typescript` package's JSDoc parser with no diagnostics, so a type on the wrong line, a lost `;` or
lost parentheses in `...(A | B)` fail. In src/types.js, avoid rescanning all text built so far at each line break, and
use a getter's return type for a destructured member. Add the type cases that review listed as untested.
Then add the `allFunctions` option and flag, exactly as in the flag table. Arrow functions with an expression body
infer their return type from that expression.
Done when:
- Without the flag, the T1 reach tests pass unedited.
- Every row of the table has a test, including the rows that stay undocumented.
- Blocks go above the whole statement (`export const f = …`), above `static`, and above a method's decorators.
- `{ a() {}, b() {} }` on one line gives valid code.
- Existing docs are respected without `-o` and replaced with it. A second run changes nothing.
- Getters have no `@param`; setters and constructors have no `@returns`.
- The "removing our blocks gives back the original" check covers these fixtures.
Risk: medium

### T10b — Fix the T10 review findings
Closes: A2, A9 (review fixes)
Files: src/comments.js, src/findFunctions.js, src/transform.js, test/safety.js, test/safety-types.js (+ tests)
Action and done when, each with a failing test first:
- A function that shares its line with other code before it is skipped when a line-scoped directive covers that line, from the
  line above (`@ts-ignore`, `@ts-expect-error`, any `*-next-line`, `prettier-ignore`, …) or on it (`eslint-disable-line`, …).
- The safety check asserts that the code on a directive's target line is still on that line.
- Semicolon-first style: with only `;` between the docs and the statement, the docs are recognised and new blocks go above the `;`.
- A comment on the line of an `if (…)`, `else` or label isn't the docs of the single statement below it.
- `-o` also keeps blocks with `@this` or `@template`, and with `@type {` after another tag on its line.
- A `/**` block without any tag, separated from the function by a blank line, may be a section header: it still counts as docs, but
  `-o` neither replaces it nor adds a second block.
- The type checks move from test/safety.js to their own file.

### T11 — CLI output, errors, version and package metadata
Closes: A10, A11, A17
Files: bin/cli.js, src/errors.js, package.json (+ tests)
Action: Send the banner and all status to stderr; stdout carries only `--dry-run` code. Print syntax errors as
`Error: <file>:<line>:<column> <message>`, warn when the parser only recovered from errors, and report the count, or "No changes". Read the version from package.json. Use
`process.exitCode` rather than `process.exit()`, so piped output isn't cut. Add `repository`, `bugs`, `homepage` and
`files`, and remove `main`: there is no public API to import.
Done when: `--dry-run a.js > out.js` equals the file a normal run writes, byte for byte; a dry run of more than 1 MB
through a pipe is complete; a syntax error exits 1 with one line, no stack trace, and an untouched file; missing file,
folder and unreadable file each give a one-line error and exit 1; a file with nothing to add says so and exits 0;
`--version` matches package.json; KNOWN-BAD A10, A11 and A17 are flipped.
Risk: low

### T12 — Several files and safe writes
Closes: A12, A13 (writes)
Files: bin/cli.js, src/writeFile.js (+ tests)
Action: Accept `<files...>`. Process each once, continue after a failure, and exit 1 at the end if any failed. Don't
write unchanged files. Otherwise write a temp file in the same folder with the original mode, then rename it over the
real path. Check first that the target is writable, since a rename would bypass read-only files. If the folder isn't
writable, the file has several hard links, or the rename is refused, write in place as today.
Done when: tests cover two files, a duplicate path, one bad file among good ones, and options before and after the
files; an unchanged file keeps its modification time; mode 755 is kept; a symlink stays a symlink and its target is
updated; a read-only file is refused and unchanged; a read-only folder with a writable file still works; no temp file is
left after success or a simulated failure; a multi-file dry run prints code in order on stdout and file names on stderr;
KNOWN-BAD A12 is flipped and no KNOWN-BAD test remains. Permission tests are skipped on Windows and as root.
Risk: medium — touches users' files.
Review: security-reviewer (file writes, symlinks)

### T12b — No placeholder on documented overloads
Closes: decision 3 of docs/qa/B2.md
Files: src/findFunctions.js or src/transform.js (+ tests)
Action: When any overload signature of a function already has JSDoc, don't add a block to its implementation. This covers function
declarations, exported ones, and with `--all-functions` class methods and constructors. An implementation's own block is still
replaced by `-o`, and a function whose overloads have no docs still gets its block above the implementation.
Done when: tests cover each kind, documented first or later overloads, two overloaded functions in a row and a static and an
instance method with the same name; the safety sweep passes.
Risk: low

### T13 — @babel/parser 8 and the new Node minimum
Closes: A14 (part)
Files: package.json, package-lock.json, src/parse.js, .github/workflows/ci.yml
Action: Upgrade to @babel/parser ^8.1.9. Set `engines.node` to `^22.18.0 || >=24.11.0`, the parser's own range. Check our
code against the changed nodes in the migration guide (see Platform check).
`test/parse.test.js` mocks `parse` on Babel's default export, which Babel 8 no longer has: rewrite that test without changing what it
proves. Template types with `${}` are a new node (`TSTemplateLiteralType`); T12 already handles it.
Done when: all tests pass with no expected output edited; `npm audit` shows 0 vulnerabilities; CI includes Node 22.18.0,
the exact minimum.
Risk: medium — breaking for users on older Node, hence 2.0.0.

### T14 — commander 15, drop `typescript` from runtime
Closes: A14 (rest)
Files: package.json, package-lock.json, bin/cli.js
Action: Upgrade to commander ^15.1.0. Move `typescript` to devDependencies, pinned below 7
(the tests import it to check generated types), and remove the unused `@types/node` 18 until T15.
Done when: runtime dependencies are exactly `@babel/parser` and `commander`; all tests pass unedited; `--help` lists
every option; an unknown option exits 1; `npm ls --omit=dev` is clean.
Risk: low

### T15 — Migrate to strict TypeScript, built with `tsc`
Closes: A18 (part)
Files: tsconfig.json, tsconfig.build.json, src/*.ts (`bin/cli.js` becomes src/cli.ts), test/*.ts, package.json, ci.yml
Action: First cut test/safety-types.js down: it predicts types a second time, which explicit cases in the type tests already
pin. Keep the check that TypeScript can read every generated type. Then rename and type the files; change no logic. Use `strict`, `nodenext`, `erasableSyntaxOnly`,
`verbatimModuleSyntax` and `rewriteRelativeImportExtensions`, and emit to `dist/`. Add TypeScript ~6.0 (not 7, because of
typed lint in T16) and @types/node 22, matching the Node minimum. Add `build`, `typecheck` and `prepack` scripts;
`npm test` builds first, then runs the `.ts` tests directly on Node. Point `bin`, `files`, `start` and `CLI_PATH` to `dist/`.
Done when: `npm run build`, `npm run typecheck` and `npm test` pass from a clean clone; test changes are limited to
types, imports and paths; there is no `any` in our source without a comment; `dist/cli.js` keeps its shebang and
`--version` works; `dist/` isn't tracked; no `.js` source remains in `src/` or `bin/`.
Risk: medium — more than 5 files, but mechanical. Split tests into T15b if needed.

### T16 — ESLint and the full CI pipeline
Closes: A18 (rest)
Files: eslint.config.js, package.json, .github/workflows/ci.yml, src/*.ts (lint fixes only)
Action: Add ESLint 10 and typescript-eslint 8 with type-checked rules, and a `lint` script. ESLint 10
runs on every Node version we support, so all CI jobs run the same steps: `npm ci`, lint, typecheck, build, test.
Done when: `npm run lint` passes with no warnings and fails on a deliberate unhandled promise (checked, then removed);
lint ignores `dist/`, `examples/` and fixtures; no test expectation changed.
Risk: low

### T19 — `--check`: report missing JSDoc without writing
Closes: none; added by the human on 2026-12-31
Files: src/cli.ts, src/transform.ts (+ tests)
Action: Add `--check`, with `transform` also returning the missing functions' names and lines. It writes nothing, leaves out the banner, prints one `file:line name` per function without JSDoc on stdout and a total on stderr.
Exit 1 if any are missing, 0 if none, and a different code (2) if a file can't be read or parsed, so a workflow can tell them apart.
With `--check`, usage errors exit 2 as well, and 2 wins when a run has both missing docs and a failed file.
It covers the same functions as a normal run, and more with `--all-functions`. Refuse it together with `-o` or `--dry-run`.
Names in the report go through the same escaping as every other message (T12).
Done when: tests cover clean, missing and broken files, several files at once, `--all-functions`, and the refused combinations;
no file changes, including its modification time; a run without `--check` right after makes `--check` pass.
Risk: low

### T20 — GitHub Action for pull requests, fix and check modes
Closes: none; added by the human on 2026-12-31
Files: action.yml, scripts used by it, .github/workflows/action-test.yml (+ tests)
Action: A composite action in this repo with inputs `mode` (`fix` or `check`), `all-functions` and `version`. It runs on the
JS and TS files the pull request added or changed, skipping deleted files and `node_modules`.
- Never uses `-o`, so existing docs are never replaced.
- `fix` commits the new blocks to the pull request's branch; with nothing to add it makes no commit. A second run adds nothing.
- Pull requests from forks get `check`, because their token can't write. `pull_request_target` is never used: it would give a
  fork's code write access.
- File names, branch names and titles are untrusted: read them from the environment or NUL-separated, never `${{ }}` inside a script.
- Skip any path that is a symlink or whose real path is outside the workspace: a pull request can add a link to any file on
  the runner, and following it would change that file or print it in the log (T12 review).
- Pass `--` before the file list, so a file named `-V.js` isn't read as an option. Never print `--dry-run` code in the log.
- The example workflow asks only for the permissions its mode needs.
- A commit made with the default token doesn't start other workflows, and a re-run uses the old commit. The README says to push another
  commit, or close and reopen the pull request, to run required checks on it.
Done when: the file selection and commit logic is tested locally against temp git repos, including names with spaces, quotes,
newlines and a leading `-`, and links to files outside the workspace; a fork event never reaches the commit step; an empty file list exits 0; the action works from the
local build, since 2.0.0 isn't on npm yet; action.yml is valid. A real pull request run waits for a push (human gate).
Risk: medium — writes to other people's branches.
Review: security-reviewer

### T17 — README, CHANGELOG with upgrade note, CONTRIBUTING
Closes: A9 (README), A15 (CONTRIBUTING)
Files: README.md, CHANGELOG.md, CONTRIBUTING.md, package.json (`files`)
Action: README: say exactly which functions are documented by default and with `--all-functions`; list every option,
several files, supported extensions and the Node minimum; show real output; state the limits (guesses, fall-through
returns). CONTRIBUTING: setup, scripts, how to add a fixture. CHANGELOG 2.0.0 upgrade note:
- Node 22.18+ or 24.11+ is required.
- 1.x could delete comments above functions, and replaced JSDoc in JS files without `-o`. Check past diffs.
- Status messages moved to stderr. Block format and guessed types changed; `-o` refreshes old blocks.
- `-o` keeps blocks with `@type`, `@satisfies` or `@overload`.
- `import "autojsdoc"` no longer runs the CLI.
- New: `--all-functions`, `--check`, several files per run, and a GitHub Action for pull requests (README has the workflow to copy).
Done when: every README command was run and its shown output matches; "all functions" is no longer claimed for default
runs; the link to LICENSE works; CHANGELOG.md is in the package.
Risk: low

### T18 — Release readiness: tarball check (no publish)
Closes: none; verifies the release
Files: package.json and package-lock.json (version 2.0.0), test/package.test.ts, docs/QA.md, docs/qa/B1.md
Action: Set the version with `npm version 2.0.0 --no-git-tag-version`. Run `npm pack` into a temp folder, install the
tarball in an empty project there, and run the installed `autojsdoc`. Write a short QA list for the human to try on a
real project of their own. Don't publish, tag or push.
Done when: the tarball holds only `dist/`, package.json, README, LICENSE and CHANGELOG; the installed command handles
`--version`, a JS file, a TS file, a `.tsx` file, `-o`, `--dry-run`, `--all-functions` and two files; it was run on Node
22.18 if available locally, otherwise on CI; lint, typecheck, build, test and `npm audit` all pass; `git status` is clean.
Risk: low
After it (human gates, run by the lead with approval): push and green CI, one real pull request run of the action, `npm publish`,
tag `v2.0.0` and a moving `v2` for the action.

## Testing strategy
- **CLI tests:** spawn the real command on temp copies. They survive the refactor, the parser change and TypeScript.
- **Unit tests:** `transform` and the type helpers, called directly with strings.
- **Known-bad tests:** record today's bugs. Only the task that fixes a finding may flip them; none remain after T12.
- **Safety check on every fixture:** output minus our blocks equals the input, the output parses again, and a second
  run changes nothing.
- **Runner:** Node's built-in `node:test`. Vitest 5 excludes Node 25.9.0, which this Mac runs.

## Platform check
Checked 2026-12-30. Versions the lead confirmed on npm the same day are not repeated here.
| Assumption | Result |
|---|---|
| recast 0.25.5's `acorn` peer affects users | No, it is marked optional ([npm](https://registry.npmjs.org/recast/latest)). Only matters for the fallback |
| @babel/parser 8 works with our code | ESM only, which suits us. Changes to literals and TS nodes are listed in the [migration guide](https://babeljs.io/docs/v8-migration-api). We copy type text from source, so few apply; T13 proves it |
| `unambiguous`, `errorRecovery`, `allowReturnOutsideFunction` exist | Yes ([docs](https://babeljs.io/docs/babel-parser)). The docs don't explain the two decorators plugins, so T4 settles that with tests |
| Node runs `.ts` tests without a build | Yes, by default from 22.18.0 and 23.6.0 ([Node docs](https://nodejs.org/api/typescript.html)). Imports need the `.ts` extension |
| TypeScript 6.0 is available | Yes, 6.0.3 ([npm](https://registry.npmjs.org/typescript/6.0.3)), within typescript-eslint's supported range |

**Security and privacy**
- Data: files are read and written locally. Nothing is collected or sent, and there is no network access.
- Source is only parsed, never executed.
- Main risk: damaging users' files. Covered by the safety check (T4) and safe writes (T12).
- Text copied into a comment (types, defaults) could close it early with `*/`. T7 and T8 test for that.
- Supply chain: runtime dependencies drop from 4 to 2, and CI has read-only permissions.
- Known issues: `npm audit` shows 0 vulnerabilities today and is rechecked in T13 and T18.

## Assumptions
- 2.0.0 ships everything at once; nothing is published in between.
- Dry-run output drops v1's extra trailing newline, so it matches the written file exactly.
- Default runs reach the same functions as today. A few more of them get a block, because plain comments and license
  headers no longer count as documentation.
- The placeholder description text stays as it is.
- A function that shares its line with other code is skipped when a directive covers that line (T10b). Documented in T17.

## Risks and mitigations
| Risk | Mitigation |
|---|---|
| T4 replaces the core and misses a case v1 handled | T1 pins v1 first; safety check on every fixture; recast fallback described above |
| Users see larger diffs on their first `-o` run | Upgrade note in T17; major version |
| Users on Node older than 22.18 | `engines` and the upgrade note; 1.0.1 stays installable |
| Windows and Linux problems not visible on this Mac | CI covers both, but only after a push (question 1) |

## Questions for the human
1. **May the lead push the work to GitHub at the first boundary, so CI runs on Windows and Linux?** Recommended: yes, on a
   branch. Otherwise CI first runs just before release.
2. **After 2.0.0 is published, should 1.x be marked deprecated on npm, with a message about lost comments?** Recommended:
   yes. It still installs, but shows a warning. This can wait until the release gate.

Neither blocks T1.

## Success criteria
- All 19 findings are closed as mapped in the coverage table, and no KNOWN-BAD test remains.
- Everything under "Behaviour to keep" in AUDIT.md still works, except the golden output changes from A19 and A8.
- No run changes anything except a function's own JSDoc block, and existing blocks change only with `-o`.
- The packed 2.0.0 tarball installs and runs in an empty folder, ready for the human to approve publishing.
