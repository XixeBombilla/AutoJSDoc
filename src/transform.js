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
 * `replaced` counts functions whose block `overwrite` changed: one written
 * again as it was is not counted. `overwrite` also takes out the blocks 1.x left
 * behind, which `removed` counts. `errors` lists what the parser recovered from.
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

  const functions = findFunctions(file, ast.program, { allFunctions });
  const statements = new Set(functions.map(({ statement }) => statement.start));
  for (const found of functions) {
    const change = documentFunction(file, found, { overwrite, statements });
    edits.push(...change.edits);
    added += change.added;
    replaced += change.replaced;
    removed += change.removed;
  }

  const { errors } = ast;
  if (edits.length === 0) return { code: source, added, replaced, removed, errors };

  // The edits of a function nested in another's signature come in between.
  const code = applyEdits(
    text,
    edits.sort((a, b) => a.start - b.start)
  );
  assertStillParses(ast, code, filename);
  return { code: bom + code, added, replaced, removed, errors };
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

/** Whether a function, or a signature of one, has docs. */
const isDocumented = (file, found) =>
  Boolean(inspectFunction(file, found).doc) ||
  innerDocs(file, found).length > 0;

/**
 * The edits for one function. Its docs are the block above its statement, else
 * the nearest one before the signature, which `overwrite` moves up. Other
 * hand-written comments stay where they are. Documented overloads are docs
 * enough: the implementation then gets no new block.
 */
function documentFunction(file, found, { overwrite, statements }) {
  const { node, statement, name, signatureStart } = found;
  const { doc, locked, insertAt } = inspectFunction(file, found);
  const inner = innerDocs(file, found);
  const unchanged = { edits: [], added: 0, replaced: 0, removed: 0 };
  if (!overwrite && (doc || inner.length > 0)) return unchanged;

  // Moving such a block up would replace it too.
  if (!doc && inner.some(typesCode)) return unchanged;

  const overloaded = found.overloads?.some((signature) =>
    isDocumented(file, signature)
  );
  if (!overwrite && overloaded) return unchanged;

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
  // What 1.x left is replaced as usual, not just taken out.
  if (!doc && overloaded && taken.length === 0) return unchanged;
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
  return { edits, added: 1 - replaced, replaced: same ? 0 : replaced, removed };
}

export default transform;
