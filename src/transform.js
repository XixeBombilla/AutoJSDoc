import recast from "recast";
import babelParser from "@babel/parser";
import generateJSDoc from "./generateJSDoc.js";

/**
 * Add JSDoc comments to the function declarations in `source`. No file access
 * and no logging; a syntax error is thrown to the caller.
 *
 * `filename` only selects the parser. `added` counts new blocks, `replaced`
 * counts functions whose existing block comment was overwritten.
 */
function transform(source, { filename, overwrite = false }) {
  const ast = parse(source, filename);
  let added = 0;
  let replaced = 0;

  recast.types.visit(ast, {
    visitFunctionDeclaration(path) {
      const func = path.node;
      if (!hasJSDoc(func) || overwrite) {
        if (hasBlockComment(func)) replaced += 1;
        else added += 1;
        const jsDoc = generateJSDoc(func);
        func.comments = [recast.types.builders.commentBlock(jsDoc)];
      }
      return false;
    },
  });

  return { code: recast.print(ast).code, added, replaced };
}

// Babel's parser for TypeScript, recast's default (esprima) for everything else.
function parse(source, filename) {
  if (!filename.endsWith(".ts")) return recast.parse(source);

  return recast.parse(source, {
    parser: {
      parse: (code) =>
        babelParser.parse(code, {
          sourceType: "module",
          plugins: ["typescript"],
        }),
    },
  });
}

function hasJSDoc(node) {
  return (
    node.comments &&
    node.comments.some((comment) => comment.type === "CommentBlock")
  );
}

// esprima calls a block comment "Block", so `hasJSDoc` misses it (finding A1).
// The counts must still report it as replaced.
function hasBlockComment(node) {
  return Boolean(
    node.comments?.some((comment) =>
      ["Block", "CommentBlock"].includes(comment.type)
    )
  );
}

export default transform;
