# Changelog

## 2.0.0 - Unreleased

### Upgrading from 1.x

- Node.js 22.18 or a later 22 release, or 24.11 or later, is required.
- 1.x could delete comments above functions, and replaced existing JSDoc in JavaScript files without `-o`. Check the diffs of past runs.
- Status messages are written to stderr, not stdout.
- The block format and the guessed types changed. Run with `-o` to refresh old blocks. This replaces text you wrote in them.
- `-o` keeps blocks with `@type`, `@satisfies`, `@overload`, `@this` or `@template`, and file and section headers.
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
- Default and rest parameters are no longer documented as `undefined`.
- `--version` prints the installed version.

## 1.0.1 - 2025-02-19

- Package keywords and a README badge. No code changes.
