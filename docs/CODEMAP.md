# Codemap: AutoJSDoc

| File | What it does |
|---|---|
| `bin/cli.js` | Entry point: arguments, file read and write, parsing, finding functions, attaching comments |
| `src/generateJSDoc.js` | Builds the comment text; guesses parameter and return types |
| `examples/` | Sample input that already has generated comments |

Flow: read file → parse (Babel for `.ts`, recast's default esprima otherwise) → visit function declarations → `generateJSDoc` → recast print → write or print.

No build, lint or test commands. Run with `node bin/cli.js <file> --dry-run`; without `--dry-run` it overwrites the file.
