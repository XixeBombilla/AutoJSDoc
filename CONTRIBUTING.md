# Contributing

## Setup

You need Node.js 22.18 or a later 22 release, or 24.11 or later, and git.

```bash
git clone https://github.com/XixeBombilla/AutoJSDoc.git
cd AutoJSDoc
npm ci
```

`npm ci` also builds `dist/`, through the `prepare` script. The build needs the development dependencies, so `npm ci --omit=dev` doesn't work in a clone.

## Scripts

| Command | What it does |
|---|---|
| `npm run build` | Compile `src/` into `dist/`. |
| `npm run typecheck` | Check the types of `src/`, `test/` and `action/`. |
| `npm run lint` | Run ESLint. Warnings fail. |
| `npm test` | Build, then run all tests. |
| `npm start -- <files>` | Run the built command. |

To run one test file, build first:

```bash
npm run build
node --test test/cli.test.ts
```

## Adding a fixture

`test/fixtures.ts` holds sources that every safety property must hold for: nothing but our blocks is added, the result still parses, and a second run changes nothing. Add an entry to `fixtures`:

```ts
["a short title", "a.js", "function a() {}\n"],
```

The items are the title, the file name (which selects the language) and the source. A fourth item lists the comments that `-o` may replace. Use `flagFixtures` for cases about `--all-functions`.

Write the source as a string with its line endings in it. `test/safety.test.ts` runs each one with and without `-o`, and again with CRLF line endings and a byte order mark.

Tests about what a block says go in the file for that subject, such as `test/params.test.ts` or `test/returns.test.ts`.

## Trying the GitHub Action

`test/action.test.ts` runs `action/run.ts` against temporary repositories with a local remote, using the local build:

```bash
npm run build
node --test test/action.test.ts
```

The workflows in `examples/workflows/` are also shown in the README. A test fails if the two differ, so change both.

## Pull requests

Pull requests run lint, typecheck and tests. Run all three before you open one.
