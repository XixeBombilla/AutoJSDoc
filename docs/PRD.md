# PRD: AutoJSDoc — what exists

Drawn from the code and README at v1.0.1. No new scope.

## Users
Developers who want JSDoc blocks added to a JavaScript or TypeScript file from the command line.

## Features
- `autojsdoc <file>` adds a JSDoc block above function declarations and writes the file in place.
- `-o, --overwrite` replaces existing blocks. `--dry-run` prints the result without writing.
- Parameter types are guessed from names (`count` → number, `isOpen` → boolean); return types from the first top-level `return`.

Known gaps between these and real behaviour are in AUDIT.md.

## Platforms
Command line, any OS with Node. Published on npm as `autojsdoc`, MIT, free.
