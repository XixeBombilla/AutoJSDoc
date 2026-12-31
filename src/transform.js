import {
  applyEdits,
  commentsWithin,
  docsWithin,
  insertion,
  inspectFunction,
  isSectionHeader,
  readFile,
  removals,
  replacement,
  splitsCoveredLine,
} from "./comments.js";
import findFunctions from "./findFunctions.js";
import generateJSDoc from "./generateJSDoc.js";
import { isGenerated } from "./leftovers.js";
import parse, { assertStillParses } from "./parse.js";
import { moduleVariables } from "./returns.js";

// A block with one of these at the start of a line, or `@type {` after another
// tag, types the code below it, so it is never replaced.
const TYPE_TAG =
  /^[\s*]*(@(type|satisfies|overload|this|template)(?![\w$/-])|@[\w$-]+[^\r\n\u2028\u2029]*\s@type\s*\{)/m;

const typesCode = ({ value }) => TYPE_TAG.test(value);

/**
 * Add JSDoc comments to the functions in `source`: its function declarations,
 * or with `allFunctions` also arrows, methods and nested ones. No file access
 * and no logging; a syntax error is thrown to the caller.
 *
 * Comments are inserted into the source text, so everything else stays byte for
 * byte. `filename` only selects the language. `added` counts new blocks,
 * `replaced` counts functions whose block was overwritten with `overwrite`,
 * which also takes out the blocks 1.x left behind.
 *
 * Only when there are any: `removed` counts those leftovers, `identical` the
 * replaced blocks that read the same as before, and `errors` lists what the
 * parser recovered from.
 */
function transform(
  source,
  { filename, overwrite = false, allFunctions = false }
) {
  // Positions, and a shebang after it, don't allow for a byte order mark.
  const bom = source.startsWith("\uFEFF") ? "\uFEFF" : "";
  const text = source.slice(bom.length);
  const ast = parse(text, filename);
  const file = {
    ...readFile(text, ast.comments),
    variables: moduleVariables(ast.program),
  };
  const edits = [];
  let added = 0;
  let replaced = 0;
  let removed = 0;
  let identical = 0;

  const functions = findFunctions(file, ast.program, { allFunctions });
  const statements = new Set(functions.map(({ statement }) => statement.start));
  for (const found of functions) {
    const change = documentFunction(file, found, { overwrite, statements });
    edits.push(...change.edits);
    added += change.added;
    replaced += change.replaced;
    removed += change.removed ?? 0;
    identical += change.same ? 1 : 0;
  }

  const extra = {
    ...(removed > 0 && { removed }),
    ...(identical > 0 && { identical }),
    ...(ast.errors.length > 0 && { errors: ast.errors }),
  };
  if (edits.length === 0) return { code: source, added, replaced, ...extra };

  // The edits of a function nested in another's signature come in between.
  const code = applyEdits(
    text,
    edits.sort((a, b) => a.start - b.start)
  );
  assertStillParses(ast, code, filename);
  return { code: bom + code, added, replaced, ...extra };
}

/**
 * The comments between the start of the statement and the function's signature
 * that read as its documentation: after `export`, `const f =` or a decorator.
 */
function innerDocs(file, { statement, signatureStart, outside, computed }) {
  return docsWithin(file, statement.start, signatureStart).filter(
    ({ start, end }) =>
      !outside.some((node) => node.start <= start && end <= node.end) &&
      !(computed && /\[\s*$/.test(file.source.slice(statement.start, start)))
  );
}

/** Whether only whitespace and comments lead from `comment` to a statement. */
function isAbove(file, comment, statements) {
  let { end } = comment;
  const { source } = file;
  for (const next of commentsWithin(file, end, source.length)) {
    if (source.slice(end, next.start).trim() !== "") break;
    end = next.end;
  }
  return statements.has(end + source.slice(end).search(/\S/));
}

/**
 * The edits for one function. Its docs are the block above its statement, else
 * the nearest one before the signature, which `overwrite` moves up. Other
 * hand-written comments stay where they are.
 */
function documentFunction(file, found, { overwrite, statements }) {
  const { node, statement, name, signatureStart } = found;
  const { doc, locked, insertAt } = inspectFunction(file, found);
  const inner = innerDocs(file, found);
  const unchanged = { edits: [], added: 0, replaced: 0 };
  if (!overwrite && (doc || inner.length > 0)) return unchanged;

  // Moving such a block up would replace it too.
  if (!doc && inner.some(typesCode)) return unchanged;

  // 1.x only documented function declarations.
  const declaration = node.type === "FunctionDeclaration";

  // A line a directive covers stays in one piece.
  const position = overwrite && doc ? doc.start : insertAt;
  if (splitsCoveredLine(file, position, statement.start)) return unchanged;

  const block = `/*${generateJSDoc(file, found)}*/`;
  if (!overwrite) {
    const edits = [insertion(file, insertAt, block)];
    return { ...unchanged, edits, added: 1 };
  }

  const signature = declaration
    ? commentsWithin(file, signatureStart, node.body.start)
    : [];
  const moved = doc ? undefined : inner.at(-1);
  // Filtering both lists keeps them in source order, as `removals` needs.
  const taken = [...inner, ...signature].filter(
    (comment) =>
      comment === moved ||
      // One above a function in a default value is that function's.
      (declaration &&
        isGenerated(comment, name) &&
        !isAbove(file, comment, statements))
  );
  const edits = removals(file, taken);
  const removed = taken.length - (moved ? 1 : 0);

  const kept =
    doc &&
    (locked || typesCode(doc) || isSectionHeader(file, doc, statement.start));
  if (kept) {
    return { ...unchanged, edits, removed };
  }
  const edit = doc
    ? replacement(file, doc, block, statement.start)
    : insertion(file, insertAt, block);
  edits.push(edit);
  const replaced = doc || moved ? 1 : 0;
  const same = file.source.slice(edit.start, edit.end) === edit.text;
  return { edits, added: 1 - replaced, replaced, removed, same };
}

export default transform;
