import {
  applyEdits,
  commentsWithin,
  docsWithin,
  insertion,
  inspectFunction,
  readFile,
  removals,
  replacement,
} from "./comments.js";
import findFunctions from "./findFunctions.js";
import generateJSDoc from "./generateJSDoc.js";
import { isGenerated } from "./leftovers.js";
import parse, { assertStillParses } from "./parse.js";

/**
 * Add JSDoc comments to the function declarations in `source`. No file access
 * and no logging; a syntax error is thrown to the caller.
 *
 * Comments are inserted into the source text, so everything else stays byte for
 * byte. `filename` only selects the language. `added` counts new blocks,
 * `replaced` counts functions whose block was overwritten with `overwrite`,
 * which also takes out the blocks 1.x left behind.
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
    const change = documentFunction(file, found, overwrite);
    edits.push(...change.edits.sort((a, b) => a.start - b.start));
    added += change.added;
    replaced += change.replaced;
  }

  if (edits.length === 0) return { code: source, added, replaced };

  const code = applyEdits(text, edits);
  assertStillParses(ast, code, filename);
  return { code: bom + code, added, replaced };
}

/** Where the `function` keyword is: after `async` and comments, if any. */
function keywordStart(file, node) {
  const { source } = file;
  if (!node.async) return node.start;
  const after = node.start + "async".length;
  let position = after;
  for (const comment of commentsWithin(file, after, node.body.start)) {
    if (source.slice(position, comment.start).trim() !== "") break;
    position = comment.end;
  }
  return source.indexOf("function", position);
}

/**
 * The edits for one function. Its docs are the block above it (above `export`,
 * if exported), else the nearest one before the `function` keyword (after
 * `export` or `async`), which `overwrite` moves up. Other hand-written comments
 * stay where they are.
 */
function documentFunction(file, found, overwrite) {
  const { node, statement } = found;
  const { doc, locked, insertAt } = inspectFunction(file, found);
  const keyword = keywordStart(file, node);
  const inner = docsWithin(file, statement.start, keyword);
  const unchanged = { edits: [], added: 0, replaced: 0 };
  if (!overwrite && (doc || inner.length > 0)) return unchanged;

  const block = `/*${generateJSDoc(file, node)}*/`;
  if (!overwrite) {
    const edits = [insertion(file, insertAt, block)];
    return { ...unchanged, edits, added: 1 };
  }

  const name = node.id?.name ?? "anonymousFunction";
  const signature = commentsWithin(file, keyword, node.body.start);
  const moved = doc ? undefined : inner.at(-1);
  // Filtering both lists keeps them in source order, as `removals` needs.
  const taken = [...inner, ...signature].filter(
    (comment) => comment === moved || isGenerated(comment, name)
  );
  const edits = removals(file, taken);

  if (doc && locked) return { ...unchanged, edits };
  edits.push(
    doc
      ? replacement(file, doc, block, statement.start)
      : insertion(file, insertAt, block)
  );
  const replaced = doc || moved ? 1 : 0;
  return { edits, added: 1 - replaced, replaced };
}

export default transform;
