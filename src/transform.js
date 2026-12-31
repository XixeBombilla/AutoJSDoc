import {
  applyEdits,
  insertion,
  inspectFunction,
  readFile,
  replacement,
} from "./comments.js";
import findFunctions from "./findFunctions.js";
import generateJSDoc from "./generateJSDoc.js";
import parse, { assertStillParses } from "./parse.js";

/**
 * Add JSDoc comments to the function declarations in `source`. No file access
 * and no logging; a syntax error is thrown to the caller.
 *
 * Comments are inserted into the source text, so everything else stays byte for
 * byte. `filename` only selects the language. `added` counts new blocks,
 * `replaced` counts blocks overwritten with `overwrite`.
 */
function transform(source, { filename, overwrite = false }) {
  // Positions, and a shebang after it, don't allow for a byte order mark.
  const bom = source.startsWith("\uFEFF") ? "\uFEFF" : "";
  const text = source.slice(bom.length);
  const ast = parse(text, filename);
  const file = readFile(text, ast.comments);
  const edits = [];
  let added = 0;
  let replaced = 0;

  for (const found of findFunctions(ast.program)) {
    const { doc, locked, insertAt } = inspectFunction(file, found);
    if (doc && (!overwrite || locked)) continue;

    const block = `/*${generateJSDoc(found.node)}*/`;
    if (doc) {
      edits.push(replacement(file, doc, block));
      replaced += 1;
    } else {
      edits.push(insertion(file, insertAt, block));
      added += 1;
    }
  }

  if (edits.length === 0) return { code: source, added, replaced };

  const code = applyEdits(text, edits);
  assertStillParses(ast, code, filename);
  return { code: bom + code, added, replaced };
}

export default transform;
