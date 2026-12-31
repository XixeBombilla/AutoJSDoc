/**
 * The function declarations to document, in source order, as
 * `{ node, statement, previousEnd }`. `statement` is what the docs go above: the
 * `export` statement holding the function, else the function itself.
 * `previousEnd` is where the preceding statement of the same list ends; for the
 * first one, where the `{` or `case x:` that opens the list is.
 *
 * A declaration nested in another function declaration is not reached.
 */
function findFunctions(program) {
  const found = [];
  // An explicit stack: long expression chains nest deeper than the call stack.
  const stack = [{ node: program }];

  while (stack.length > 0) {
    const entry = stack.pop();
    if (entry.node.type === "FunctionDeclaration") {
      found.push({ statement: entry.node, ...entry });
      continue;
    }
    const { declaration, type } = entry.node;
    if (
      (type === "ExportNamedDeclaration" ||
        type === "ExportDefaultDeclaration") &&
      declaration?.type === "FunctionDeclaration"
    ) {
      found.push({ ...entry, node: declaration, statement: entry.node });
      continue;
    }
    for (const child of children(entry.node)) stack.push(child);
  }

  return found.sort((a, b) => a.node.start - b.node.start);
}

function children(node) {
  const result = [];

  for (const [key, value] of Object.entries(node)) {
    if (Array.isArray(value)) {
      // Directives ("use strict") are kept apart from the statements after them.
      let previousEnd = openerEnd(node, key);
      for (const item of value) {
        if (isNode(item)) result.push({ node: item, previousEnd });
        previousEnd = item?.end;
      }
    } else if (isNode(value)) {
      result.push({ node: value });
    }
  }

  return result;
}

// A position on the line of whatever opens the list `node[key]`.
function openerEnd(node, key) {
  if (key === "consequent") return node.test?.end ?? node.start;
  if (key !== "body" || node.type === "Program") {
    return node.directives?.at(-1)?.end;
  }
  return node.directives?.at(-1)?.end ?? node.start;
}

function isNode(value) {
  return typeof value?.type === "string";
}

export default findFunctions;
