import { commentsWithin } from "./comments.js";
import { IDENTIFIER, isNode } from "./nodes.js";

const FUNCTION_VALUES = new Set([
  "ArrowFunctionExpression",
  "FunctionExpression",
]);
const METHODS = new Set([
  "ObjectMethod",
  "ClassMethod",
  "ClassPrivateMethod",
]);
const FIELDS = new Set([
  "ClassProperty",
  "ClassPrivateProperty",
  "ClassAccessorProperty",
]);

/** The function `node` is, looking through `as` and `satisfies`. */
function functionValue(node) {
  let value = node;
  while (
    value?.type === "TSAsExpression" ||
    value?.type === "TSSatisfiesExpression"
  ) {
    value = value.expression;
  }
  return FUNCTION_VALUES.has(value?.type) ? value : undefined;
}

/** The name a key or member gives, if it can be written in a comment. */
function keyName(key, computed) {
  if (!key || computed) return undefined;
  if (key.type === "PrivateName") return `#${key.id.name}`;
  const name = key.type === "Identifier" ? key.name : key.value;
  return typeof name === "string" && IDENTIFIER.test(name) ? name : undefined;
}

/**
 * The function that `node` is the statement or member of, as
 * `{ node, key, computed, outside }`. `outside` lists the parts in front of the
 * function whose comments are about something else.
 */
function held(node, parent) {
  const { type } = node;
  if (type === "FunctionDeclaration") return { node };

  if (type === "VariableDeclaration") {
    const [{ id, init }, second] = node.declarations;
    const value = functionValue(init);
    const single =
      !second && id.type === "Identifier" && parent.type !== "ForStatement";
    return single && value
      ? { node: value, key: id, outside: [id] }
      : undefined;
  }

  if (type === "ExpressionStatement") {
    const { expression } = node;
    if (expression.type !== "AssignmentExpression") return undefined;
    const { left, operator, right } = expression;
    const value = functionValue(right);
    const named = left.type === "Identifier";
    if (operator !== "=" || !value) return undefined;
    if (!named && left.type !== "MemberExpression") return undefined;
    // `module.exports = …` is the module's value, not a function called `exports`.
    const whole =
      left.object?.name === "module" && left.property.name === "exports";
    const key = named ? left : whole ? undefined : left.property;
    return { node: value, key, computed: left.computed, outside: [left] };
  }

  const { key, computed } = node;
  const decorators = node.decorators ?? [];
  if (METHODS.has(type)) {
    return { node, key, computed, outside: decorators };
  }

  const property = type === "ObjectProperty" && parent.type !== "ObjectPattern";
  if (property || FIELDS.has(type)) {
    const value = functionValue(node.value);
    const outside = [...decorators, key, node.typeAnnotation];
    return value
      ? { node: value, key, computed, outside: outside.filter(Boolean) }
      : undefined;
  }

  if (type === "ExportDefaultDeclaration") {
    const value = functionValue(node.declaration);
    return value ? { node: value } : undefined;
  }

  return undefined;
}

/**
 * Where the signature starts: a method's at its key, after decorators and
 * modifiers; a function's after `async` and comments, if any.
 */
function signatureStart(file, node) {
  if (METHODS.has(node.type)) return node.key.start;
  if (!node.async) return node.start;
  let position = node.start + "async".length;
  for (const comment of commentsWithin(file, position, node.body.start)) {
    if (file.source.slice(position, comment.start).trim() !== "") break;
    position = comment.end;
  }
  return position + file.source.slice(position).search(/\S/);
}

/** The export statements whose declaration is what gets documented. */
function exported({ type, declaration }) {
  const exports =
    type === "ExportNamedDeclaration" || type === "ExportDefaultDeclaration";
  return exports &&
    (declaration?.type === "FunctionDeclaration" ||
      declaration?.type === "VariableDeclaration")
    ? declaration
    : undefined;
}

/**
 * What `item` of a list is to TypeScript's overloads, if anything: a signature
 * or an implementation. Both have the same `id` when they go together.
 */
function overloadPart(file, item) {
  const node =
    item.type === "ExportNamedDeclaration" ||
    item.type === "ExportDefaultDeclaration"
      ? item.declaration
      : item;
  const type = node?.type;

  // `declare` and `abstract` ones have no implementation.
  if (type === "TSDeclareFunction" || type === "FunctionDeclaration") {
    return node.declare
      ? undefined
      : { node, id: `function ${node.id?.name}`, signature: !node.body };
  }
  if (type === "TSDeclareMethod" || METHODS.has(type)) {
    const { key, kind, computed } = node;
    const name = file.source.slice(key.start, key.end);
    return node.abstract
      ? undefined
      : {
          node,
          id: `${node.static} ${kind} ${computed} ${name}`,
          signature: type === "TSDeclareMethod",
        };
  }
  return undefined;
}

/** Where the docs of a signature may be, as for a function that is found. */
const signatureOf = ({ node }, statement, previousEnd) => ({
  statement,
  previousEnd,
  signatureStart: node.key?.start ?? node.start,
  outside: node.decorators ?? [],
  computed: node.computed,
});

/**
 * The functions to document, in source order, as
 * `{ node, statement, previousEnd, name, signatureStart, outside }`.
 * `statement` is what the docs go above: the `export` statement, declaration or
 * member holding the function, else the function itself. `previousEnd` is where
 * the preceding statement of the same list ends; for the first one, where the
 * `{` or `case x:` that opens the list is. `overloads` lists the signatures
 * right before an implementation, each with the same parts to find its docs.
 *
 * Only function declarations are listed, and none nested in another one, unless
 * `allFunctions` is set.
 */
function findFunctions(file, program, { allFunctions = false } = {}) {
  const found = [];
  // An explicit stack: long expression chains nest deeper than the call stack.
  const stack = [{ node: program }];

  while (stack.length > 0) {
    const { node, parent, previousEnd, overloads } = stack.pop();
    const declaration = exported(node);
    const inner = declaration ?? node;
    let below = inner;
    const match = held(inner, declaration ? node : parent);

    // TypeScript overloads and abstract members have no body and another type.
    if (
      match?.node.body &&
      (allFunctions || inner.type === "FunctionDeclaration")
    ) {
      found.push({
        outside: [],
        ...match,
        statement: node,
        previousEnd,
        overloads,
      });
      if (!allFunctions) continue;
    } else {
      below = node;
    }
    for (const child of children(file, below)) {
      stack.push({ ...child, parent: below });
    }
  }

  return found
    .sort((a, b) => a.node.start - b.node.start)
    .map(({ key, ...entry }) => ({
      ...entry,
      name:
        entry.node.id?.name ??
        keyName(key, entry.computed) ??
        "anonymousFunction",
      signatureStart: signatureStart(file, entry.node),
    }));
}

function children(file, node) {
  const result = [];

  for (const [key, value] of Object.entries(node)) {
    if (Array.isArray(value)) {
      // Directives ("use strict") are kept apart from the statements after them.
      let previousEnd = openerEnd(node, key);
      // The signatures just passed, all of one function.
      let overloads = [];
      let id;
      for (const item of value) {
        if (isNode(item)) {
          const part = overloadPart(file, item);
          if (part?.id !== id) overloads = [];
          id = part?.id;
          const entry = { node: item, previousEnd };
          if (part?.signature) {
            overloads.push(signatureOf(part, item, previousEnd));
          } else {
            if (part) entry.overloads = overloads;
            overloads = [];
          }
          result.push(entry);
        }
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
  if (key === "properties") return node.start;
  if (key !== "body" || node.type === "Program") {
    return node.directives?.at(-1)?.end;
  }
  return node.directives?.at(-1)?.end ?? node.start;
}

export default findFunctions;
