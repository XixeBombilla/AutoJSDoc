<h1><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/XixeBombilla/AutoJSDoc/main/assets/logo/lockup-dark.png"><img src="https://raw.githubusercontent.com/XixeBombilla/AutoJSDoc/main/assets/logo/lockup-light.png" width="340" alt="AutoJSDoc"></picture></h1>

AutoJSDoc is a command line tool that adds JSDoc blocks to the functions in JavaScript and TypeScript files. Each block has one `@param` line per parameter and, except for constructors and setters, a `@returns` line. Types come from TypeScript annotations or are guessed from the code. The descriptions are placeholders for you to fill in.

It inserts comments and leaves the code as it was. With `--check` it only reports the functions that have no JSDoc. A GitHub Action does either on pull requests.

## What's new in 2.0

- **`--check`** lists the functions that have no JSDoc and writes nothing. [More](#check-for-missing-jsdoc)
- **`--all-functions`** also documents arrows, function expressions, methods and nested functions. [More](#which-functions)
- **A GitHub Action** checks pull requests, or adds the missing blocks to them. [More](#github-action)
- **TypeScript types** are copied into the blocks.
- **Several files** in one run.
- **Your code and comments stay as they are.** 1.x could delete comments above functions.

The minimum is now Node.js 22.18, or 24.11 on version 24. Coming from 1.x? Read the [upgrade notes](CHANGELOG.md#upgrading-from-1x) first.

## Install

You need Node.js 22.18 or a later 22 release, or 24.11 or later.

```console
$ npm install --save-dev autojsdoc
```

Then run it with `npx autojsdoc`. To have the `autojsdoc` command everywhere:

```console
$ npm install -g autojsdoc
```

## Example

AutoJSDoc rewrites files in place, so commit your work first.

`src/cart.js` before:

```js
export function total(items, taxRate = 0.2) {
  let sum = 0;
  for (const item of items) sum += item.price;
  return sum * (1 + taxRate);
}

export function isEmpty(items) {
  return items.length === 0;
}
```

```console
$ npx autojsdoc src/cart.js
🚀 AutoJSDoc CLI is running...
✅ JSDoc comments added to /home/you/project/src/cart.js: 2 new
```

`src/cart.js` after:

```js
/**
 * total - Automatically generated function description.
 * @param {Array} items - items of the total function.
 * @param {number} [taxRate=0.2] - taxRate of the total function.
 * @returns {number} - The result of total.
 */
export function total(items, taxRate = 0.2) {
  let sum = 0;
  for (const item of items) sum += item.price;
  return sum * (1 + taxRate);
}

/**
 * isEmpty - Automatically generated function description.
 * @param {Array} items - items of the isEmpty function.
 * @returns {boolean} - The result of isEmpty.
 */
export function isEmpty(items) {
  return items.length === 0;
}
```

`--dry-run` prints the new code and writes nothing. In TypeScript, declared types are copied:

```console
$ npx autojsdoc --dry-run src/user.ts
🚀 AutoJSDoc CLI is running...
export interface User {
  id: number;
  name: string;
}

/**
 * findUser - Automatically generated function description.
 * @param {User[]} users - users of the findUser function.
 * @param {number} id - id of the findUser function.
 * @returns {Promise<User | undefined>} - The result of findUser.
 */
export async function findUser(users: User[], id: number): Promise<User | undefined> {
  return users.find((user) => user.id === id);
}

/**
 * greet - Automatically generated function description.
 * @param {User} param0 - param0 of the greet function.
 * @param {any} param0.name - param0.name of the greet function.
 * @param {string} [greeting="Hello"] - greeting of the greet function.
 * @returns {string} - The result of greet.
 */
export function greet({ name }: User, greeting = "Hello") {
  return `${greeting}, ${name}`;
}
Dry run: /home/you/project/src/user.ts not written (2 new)
```

The code goes to stdout and the messages go to stderr, so you can redirect the code to a file.

## Options

```
autojsdoc [options] <files...>
```

| Option | What it does |
|---|---|
| `-o, --overwrite` | Replace every JSDoc block that isn't kept (see below), hand-written ones too. Review the diff. |
| `--dry-run` | Print the result and write nothing. |
| `--all-functions` | Also document arrows, function expressions, methods and nested functions. |
| `--check` | List functions without JSDoc and write nothing. Can't be used with `-o` or `--dry-run`. |
| `-V, --version` | Print the version. |
| `-h, --help` | Print the help. |

`-o` keeps blocks with type tags (`@type`, `@satisfies`, `@overload`, `@this`, `@template`), file headers such as license blocks, section headers (no tag, then a blank line) and ESLint comments such as `/** global x */`. It also removes the misplaced blocks that 1.x could leave after `export` or inside a signature.

### Update existing blocks

Functions that already have a JSDoc block are left alone, so a block can fall behind the code. Here `src/price.js` was documented before `currency` was added:

```js
/**
 * format - Automatically generated function description.
 * @param {number} amount - amount of the format function.
 * @returns {string} - The result of format.
 */
export function format(amount, currency = "USD") {
  return `${amount} ${currency}`;
}
```

```console
$ npx autojsdoc -o src/price.js
🚀 AutoJSDoc CLI is running...
✅ JSDoc comments replaced in /home/you/project/src/price.js: 1 replaced
```

```js
/**
 * format - Automatically generated function description.
 * @param {number} amount - amount of the format function.
 * @param {string} [currency="USD"] - currency of the format function.
 * @returns {string} - The result of format.
 */
export function format(amount, currency = "USD") {
  return `${amount} ${currency}`;
}
```

`-o` writes the whole block again, so a description you wrote yourself is replaced too.

## Which functions

By default: function declarations, exported or not. A declaration inside another function declaration is skipped.

With `--all-functions`, also:

- arrows and function expressions assigned to a variable or property, used as a class field or object property, or exported as default;
- methods, getters, setters and constructors;
- nested functions.

Callbacks passed straight to a call are not documented.

For this `shapes.js`:

```js
const square = (x) => x * x;

function outer() {
  function inner() {}
}

[1, 2].map((n) => n * 2);
```

```console
$ npx autojsdoc --check shapes.js
shapes.js:3 outer
1 function without JSDoc in 1 file
$ npx autojsdoc --check --all-functions shapes.js
shapes.js:1 square
shapes.js:3 outer
shapes.js:4 inner
3 functions without JSDoc in 1 file
```

## Check for missing JSDoc

`--check` writes nothing. It prints one `file:line name` line for each function a run would document, then a total. Here on the two files above, before they were documented:

```console
$ npx autojsdoc --check src/cart.js src/user.ts
src/cart.js:1 total
src/cart.js:7 isEmpty
src/user.ts:6 findUser
src/user.ts:10 greet
4 functions without JSDoc in 2 files
$ echo $?
1
```

The list goes to stdout and the total to stderr.

| Exit code | Meaning |
|---|---|
| 0 | No function is missing JSDoc. |
| 1 | At least one function is missing JSDoc. |
| 2 | A file couldn't be read or parsed, or the command was wrong. This wins over 1. |

Without `--check`, the exit code is 0 on success and 1 on an error.

## Several files and extensions

Name as many files as you like. A file that fails is reported and the others are still processed.

```console
$ npx autojsdoc src/cart.js src/user.ts
🚀 AutoJSDoc CLI is running...
✅ JSDoc comments added to /home/you/project/src/cart.js: 2 new
✅ JSDoc comments added to /home/you/project/src/user.ts: 2 new
2 files: 2 changed
```

AutoJSDoc doesn't search folders or expand patterns such as `src/*.js`; your shell has to expand them.

The extensions are `.js`, `.jsx`, `.mjs`, `.cjs`, `.ts`, `.tsx`, `.mts` and `.cts`. A file with any other name is read as JavaScript.

## Limits

- Descriptions are placeholders. AutoJSDoc doesn't know what your code is for.
- In JavaScript, types are guesses from default values, parameter names and `return` statements. Check them. What it can't tell is `any`.
- In TypeScript, types are copied from annotations and named types aren't expanded (see `param0.name` above). Without an annotation the type is guessed.
- A function that can fall off the end is typed only from its `return` statements. `function pick(flag) { if (flag) return "yes"; }` gets `@returns {string}`.
- Skipped without `-o`: functions that already have a JSDoc block, and the implementation of overloads when one of them is documented.
- Skipped always: a function that shares a line with other code, where adding a block would move it away from a directive comment such as `// @ts-ignore`.

## GitHub Action

The action looks at the JavaScript and TypeScript files a pull request added, changed or renamed. It skips `node_modules`, links and submodules, and never replaces existing JSDoc. Copy one of these into `.github/workflows/`. Both are in [examples/workflows](examples/workflows/).

Check mode fails the pull request when functions have no JSDoc:

```yaml
# Fails a pull request that leaves functions without JSDoc. Writes nothing.
# The action leaves Node 24 on PATH, so give it a job of its own.
name: AutoJSDoc

on:
  pull_request:

permissions:
  contents: read

jobs:
  jsdoc:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          # The branch's own commit, so line numbers match the pull request.
          # The checkout's token stays: the action fetches history with it, which private repositories require.
          ref: ${{ github.event.pull_request.head.sha }}
      - uses: XixeBombilla/AutoJSDoc@v2
        with:
          mode: check
```

Fix mode adds the blocks and commits them to the pull request's branch:

```yaml
# Commits missing JSDoc to the pull request's head branch: any branch of this repository except the default one.
# Pull requests from forks, or from the default branch, are only checked.
# It doesn't work on Dependabot pull requests, whose token is read-only.
# GitHub holds the pull request's checks on the bot's commit until someone with write access selects
# "Approve workflows to run" on the pull request.
# The action leaves Node 24 on PATH, so give it a job of its own.
name: AutoJSDoc

on:
  pull_request:

permissions:
  contents: write

concurrency:
  group: autojsdoc-${{ github.event.pull_request.number }}

jobs:
  jsdoc:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          # The branch's own commit; the default is a merge commit, which can't be pushed back.
          ref: ${{ github.event.pull_request.head.sha }}
      - uses: XixeBombilla/AutoJSDoc@v2
        with:
          mode: fix
```

| Input | Default | Meaning |
|---|---|---|
| `mode` | `check` | `check` or `fix`. |
| `all-functions` | `"false"` | `"true"` to include arrows, function expressions, methods and nested functions. |
| `version` | empty | Version or dist-tag of the `autojsdoc` package, 2.0.0 or later. Empty means the version the action was released with. |
| `local-build` | `"false"` | For testing the action itself: run the `dist/` folder next to `action.yml` instead of installing from npm. |

| Output | Meaning |
|---|---|
| `files` | How many of the pull request's files were examined. |
| `changed` | How many files were committed in fix mode. |
| `status` | 0 success, 1 missing JSDoc (check) or a failure (fix), 2 a failure (check). Read it after a step with `continue-on-error: true`. |

Things to know:

- Give it a job of its own. It sets up Node 24, which stays on `PATH` for the steps after it.
- Check out the head commit, as above. The default checkout is a merge commit. Fix mode can't push it, and it can fail the job when the base branch renamed a file of the pull request.
- Fix mode commits to any head branch of the same repository except the default branch, long-lived branches included. Pull requests from forks, or from the default branch, are only checked.
- Fix mode doesn't work on Dependabot pull requests, whose token is read-only.
- Fix mode leaves out files that git would convert (a filter such as Git LFS, `ident` or `working-tree-encoding`), and the job fails.
- Fix mode pushes nothing, and fails, if the commit would also change a file's CRLF line endings to LF.
- `pull_request_target` is not supported.
- GitHub creates the pull request's checks for the bot's commit but holds them until someone with write access selects **Approve workflows to run** on the pull request. Pushing another commit runs them too. Workflows that run on `push` don't start for the bot's commit.

## More

- [Changelog](CHANGELOG.md), with notes for upgrading from 1.x
- [Contributing](CONTRIBUTING.md)
- [MIT license](LICENSE)
