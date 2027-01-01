# Changelog

## 2.0.0 - 2027-01-01

### Upgrading from 1.x

- Node.js 22.18 or a later 22 release, or 24.11 or later, is required.
- 1.x could delete comments above functions, and replaced existing JSDoc in JavaScript files without `-o`. Check the diffs of past runs.
- Status messages are written to stderr, not stdout.
- The block format and the guessed types changed. Run with `-o` to refresh old blocks. `-o` replaces every JSDoc block it doesn't keep, including ones written by hand, not only old generated ones, so review the diff.
- `-o` keeps blocks with `@type`, `@satisfies`, `@overload`, `@this` or `@template`, and file and section headers.
- The implementation of an overloaded function no longer gets a block of its own when one of its signatures has JSDoc, with or without `-o`. With `-o`, a block already on the implementation is still replaced.
- A function that shares its line with other code under a directive comment such as `// @ts-ignore` is skipped. 1.x added a block, which moved the code away from the directive.
- `import "autojsdoc"` no longer runs the command. The package has no library entry point.

### Added

- `--all-functions`: also document arrows, function expressions, methods and nested functions.
- `--check`: list functions without JSDoc and write nothing. Exit code 1 if any are missing, 2 on an error.
- Several files in one run. 1.x processed only the first one.
- A GitHub Action for pull requests. The [README](README.md#github-action) has the workflows to copy.

### Changed

- Declared TypeScript types are used in the blocks.
- Files are only written when they change, and safely: to a temporary file that is then renamed over the original. Where a rename can't keep the file as it is, such as with hard links, it is written in place.
- Files that are not valid UTF-8, and things that are not regular files, are refused. `--dry-run` also reads a pipe.
- There are two runtime dependencies, `@babel/parser` and `commander`, instead of four.

### Fixed

- Syntax such as `?.` in JavaScript files no longer stops the run.
- The block of an exported function goes above `export`.
- ESLint comments written as `/** */`, such as `/** global x */`, are no longer taken for a function's docs.
- Default and rest parameters are no longer documented as `undefined`.
- `--version` prints the installed version.

## 1.0.1 - 2025-02-19

- Package keywords and a README badge. No code changes.
