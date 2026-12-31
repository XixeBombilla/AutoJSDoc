// The type a function without a declared one gives back, read from its
// `return`s. What can't be told for sure is `any`. Both walks use explicit
// stacks: long expression chains nest deeper than the call stack.

import { isNode, LITERAL_TYPES } from "./nodes.js";

// A type while it is worked out: the set of types a value may have. It keeps the
// others next to `any`, as `+` needs to know that a string is possible.
const ANY = "any";

const BOOLEAN_OPERATORS = new Set(
  ["==", "!=", "===", "!==", "<", "<=", ">", ">=", "in", "instanceof"]
);

// Unlike a default, a returned `null` says something about the type.
const VALUE_TYPES = { ...LITERAL_TYPES, NullLiteral: "null" };

const GLOBAL_VALUES = new Map([
  ["undefined", "undefined"],
  ["NaN", "number"],
  ["Infinity", "number"],
]);

// Wrappers that leave the value as it is.
const TRANSPARENT = new Set(["TSNonNullExpression", "TSSatisfiesExpression"]);

const OWN_SCOPE = /Function|Method|^Class|^TSModule/;

const only = (set, type) => set.size === 1 && set.has(type);

const isConstAssertion = ({ type, typeAnnotation }) =>
  type === "TSAsExpression" && typeAnnotation.typeName?.name === "const";

/** The names a parameter or variable pattern binds. */
function boundNames(pattern) {
  const names = [];
  const patterns = [pattern];
  for (const node of patterns) {
    if (!node) continue;
    if (node.type === "Identifier") names.push(node.name);
    patterns.push(
      node.left,
      node.argument,
      node.parameter,
      node.expression,
      ...(node.elements ?? []),
      ...(node.properties ?? []).map((property) =>
        property.type === "RestElement" ? property : property.value
      )
    );
  }
  return names;
}

const childrenOf = (node) => Object.values(node).flat().filter(isNode);

/** What `node` writes to, if it writes to anything. */
function targetOf(node) {
  switch (node.type) {
    case "AssignmentExpression":
      return node.left;
    case "UpdateExpression":
      return node.argument;
    case "ForInStatement":
    case "ForOfStatement":
      // A declaration there makes a new variable.
      return node.left.type === "VariableDeclaration" ? undefined : node.left;
    default:
      return undefined;
  }
}

/** The names written to anywhere in `func`, nested functions included. */
function writtenNames(func) {
  const written = new Set();
  const nodes = [...func.params, func.body];
  // The list grows while it is walked.
  for (const node of nodes) {
    for (const name of boundNames(targetOf(node))) written.add(name);
    for (const child of childrenOf(node)) nodes.push(child);
  }
  return written;
}

/**
 * The names of the module's variables that may hold any class: not those set to
 * a function, a class or what `require` or `import()` gives.
 */
export function moduleVariables(program) {
  const names = new Set();
  const nodes = [program];
  for (const node of nodes) {
    if (node.type === "VariableDeclarator" && !isDefinition(node.init)) {
      for (const name of boundNames(node.id)) names.add(name);
    }
    if (OWN_SCOPE.test(node.type)) continue;
    for (const child of childrenOf(node)) nodes.push(child);
  }
  return names;
}

function isDefinition(init) {
  let value = init;
  while (value?.type === "MemberExpression" || value?.type === "AwaitExpression") {
    value = value.object ?? value.argument;
  }
  if (!value) return false;
  if (value.type === "CallExpression") {
    const { type, name } = value.callee;
    return type === "Import" || name === "require";
  }
  return /^(Arrow|Function|Class|Import).*Expression$/.test(value.type);
}

/**
 * The argument of each `return` of `body` itself, in source order, and the names
 * declared there. Nested functions and classes are not entered.
 */
function readBody(body) {
  const returned = [];
  const declared = [];
  const stack = [body];

  while (stack.length > 0) {
    const node = stack.pop();
    if (node.type === "ReturnStatement") returned.push(node.argument);
    else if (node.type === "VariableDeclarator") {
      declared.push(...boundNames(node.id));
    } else if (node.type === "CatchClause") {
      declared.push(...boundNames(node.param));
    }
    if (OWN_SCOPE.test(node.type)) continue;
    const children = childrenOf(node);
    for (let k = children.length - 1; k >= 0; k -= 1) stack.push(children[k]);
  }

  return { returned, declared };
}

/**
 * `Name` or `a.b.Name` for `new`, if it reads as the name of a class. A
 * parameter or variable holds a class chosen at run time.
 */
function constructorName({ callee, arguments: args }, variables) {
  const parts = [];
  let node = callee;
  while (node.type === "MemberExpression" && !node.computed) {
    if (node.property.type !== "Identifier") return ANY;
    parts.unshift(node.property.name);
    node = node.object;
  }
  if (node.type !== "Identifier" || variables.has(node.name)) return ANY;
  parts.unshift(node.name);

  const name = parts.at(-1);
  // These two can give back what they are given.
  if (name === "Proxy" || (name === "Object" && args.length > 0)) return ANY;
  return /^\p{Lu}/u.test(name) ? parts.join(".") : ANY;
}

/** The parts of `node` whose types decide its own. */
function operandsOf(node) {
  switch (node.type) {
    case "BinaryExpression":
      return BOOLEAN_OPERATORS.has(node.operator)
        ? []
        : [node.left, node.right];
    case "LogicalExpression":
      return [node.left, node.right];
    case "ConditionalExpression":
      return [node.consequent, node.alternate];
    case "SequenceExpression":
      return [node.expressions.at(-1)];
    case "UnaryExpression":
      return ["-", "~"].includes(node.operator) ? [node.argument] : [];
    default:
      return TRANSPARENT.has(node.type) || isConstAssertion(node)
        ? [node.expression]
        : [];
  }
}

/** `number` or `bigint`, or `any` if the operands could be either. */
function numeric(operands) {
  if (operands.some((set) => only(set, "bigint"))) return "bigint";
  return operands.some((set) => set.has("bigint")) ? ANY : "number";
}

/**
 * `string` if a side surely is one, or is a parameter that holds one. Else a number only if each side is one, or
 * a parameter that may well be one: `any` for everything else.
 */
function plus({ left, right }, operands, { strings, addable }) {
  const sides = [left, right];
  const textual = (node) =>
    node.type === "Identifier" && strings.has(node.name);
  if (operands.some((set) => only(set, "string")) || sides.some(textual)) {
    return "string";
  }
  const counts = sides.every(
    (node, side) =>
      only(operands[side], "number") ||
      only(operands[side], "bigint") ||
      (node.type === "Identifier" && addable.has(node.name))
  );
  return counts ? numeric(operands) : ANY;
}

/** The types of `node`, given those of its operands. */
function typesOf(node, operands, context) {
  const { variables } = context;
  const literal = VALUE_TYPES[node.type];
  if (literal) return new Set([literal]);

  switch (node.type) {
    case "Identifier": {
      const global =
        !variables.has(node.name) && GLOBAL_VALUES.get(node.name);
      return new Set([global || ANY]);
    }
    case "UnaryExpression": {
      const results = {
        "!": "boolean",
        delete: "boolean",
        typeof: "string",
        void: "undefined",
        "+": "number",
      };
      return new Set([results[node.operator] ?? numeric(operands)]);
    }
    case "UpdateExpression":
      return new Set(["number"]);
    case "BinaryExpression":
      if (BOOLEAN_OPERATORS.has(node.operator)) return new Set(["boolean"]);
      return new Set([
        node.operator === "+"
          ? plus(node, operands, context)
          : numeric(operands),
      ]);
    case "NewExpression":
      return new Set([constructorName(node, variables)]);
    default:
      return operands.length > 0
        ? new Set(operands.flatMap((set) => [...set]))
        : new Set([ANY]);
  }
}

/** The types `expression` may have. */
function evaluate(expression, context) {
  const results = new Map();
  const stack = [expression];

  while (stack.length > 0) {
    const node = stack.at(-1);
    const operands = operandsOf(node);
    const pending = operands.filter((operand) => !results.has(operand));
    if (pending.length > 0) {
      stack.push(...pending.reverse());
      continue;
    }
    stack.pop();
    const types = operands.map((operand) => results.get(operand));
    results.set(node, typesOf(node, types, context));
  }

  return results.get(expression);
}

/** The union of what the returns give; `void` if none gives a value. */
function unionOf(returned, context) {
  const values = returned.filter(Boolean);
  const types = new Set(
    values.flatMap((value) => [...evaluate(value, context)])
  );
  if (values.length < returned.length && values.length > 0) {
    types.add("undefined");
  }

  if (types.has(ANY)) return ANY;
  if (types.size === 0 || only(types, "undefined")) return "void";
  return [...types].join(" | ");
}

// `new Promise()`, and names like it, that an async function would unwrap.
const PROMISE = /Promise(?![\p{ID_Continue}$.])/u;

/**
 * The type text for `func`, which may be an arrow with an expression body.
 * `params` are its `{ type, name }` entries, which decide what `+` gives, and
 * `variables` the file's, from `moduleVariables`.
 */
function inferReturnType(func, params, variables = new Set()) {
  if (!func.body) return "void";
  if (func.generator) return func.async ? "AsyncGenerator" : "Generator";

  const { returned, declared } =
    func.body.type === "BlockStatement"
      ? readBody(func.body)
      : { returned: [func.body], declared: [] };
  // Parameters that are a binding of their own and are never given another
  // value, mapped to whether their default speaks against a number.
  const written = writtenNames(func);
  const plain = new Map(
    func.params.flatMap((param) => {
      const fallback =
        param.type === "AssignmentPattern" ? param.right : undefined;
      const { type, name } = fallback ? param.left : param;
      const kept =
        type === "Identifier" &&
        !written.has(name) &&
        !declared.includes(name);
      const open =
        !fallback ||
        fallback.type === "Identifier" ||
        ["NumericLiteral", "UnaryExpression"].includes(fallback.type);
      return kept ? [[name, open]] : [];
    })
  );
  const documented = (accepts) =>
    new Set(
      params
        .filter(({ type, name }) => plain.has(name) && accepts(type, name))
        .map(({ name }) => name)
    );
  const strings = documented((type) => type === "string");
  const addable = documented(
    (type, name) => (type === "number" || type === ANY) && plain.get(name)
  );
  const type = unionOf(returned, {
    strings,
    addable,
    variables: new Set([
      ...variables,
      ...func.params.flatMap(boundNames),
      ...declared,
    ]),
  });

  if (!func.async) return type;
  return `Promise<${PROMISE.test(type) ? ANY : type}>`;
}

export default inferReturnType;
