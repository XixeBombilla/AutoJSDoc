// The type a function without a declared one gives back, read from its
// `return`s. What can't be told for sure is `any`. Both walks use explicit
// stacks: long expression chains nest deeper than the call stack.

// A type while it is worked out: the set of types a value may have. It keeps the
// others next to `any`, as `+` needs to know that a string is possible.
const ANY = "any";

const BOOLEAN_OPERATORS = new Set(
  ["==", "!=", "===", "!==", "<", "<=", ">", ">=", "in", "instanceof"]
);

const LITERAL_TYPES = {
  StringLiteral: "string",
  TemplateLiteral: "string",
  NumericLiteral: "number",
  BooleanLiteral: "boolean",
  BigIntLiteral: "bigint",
  NullLiteral: "null",
  RegExpLiteral: "RegExp",
  ArrayExpression: "Array",
  ObjectExpression: "Object",
  ArrowFunctionExpression: "Function",
  FunctionExpression: "Function",
};

const GLOBAL_VALUES = new Map([
  ["undefined", "undefined"],
  ["NaN", "number"],
  ["Infinity", "number"],
]);

// Wrappers that leave the value as it is.
const TRANSPARENT = new Set(["TSNonNullExpression", "TSSatisfiesExpression"]);

// Assignments that can leave something other than a number behind.
const TEXT_ASSIGNMENTS = new Set(["=", "+=", "||=", "&&=", "??="]);

const OWN_SCOPE = /Function|Method|^Class|^TSModule/;

const isNode = (value) => typeof value?.type === "string";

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
      ...(node.elements ?? []),
      ...(node.properties ?? []).map((property) =>
        property.type === "RestElement" ? property : property.value
      )
    );
  }
  return names;
}

/**
 * The argument of each `return` of `body` itself, in source order, the names
 * declared there, and those given a value of any type. Nested functions and
 * classes are not entered.
 */
function readBody(body) {
  const returned = [];
  const declared = [];
  const assigned = [];
  const stack = [body];

  while (stack.length > 0) {
    const node = stack.pop();
    if (node.type === "ReturnStatement") returned.push(node.argument);
    else if (node.type === "VariableDeclarator") {
      declared.push(...boundNames(node.id));
    } else if (node.type === "CatchClause") {
      declared.push(...boundNames(node.param));
    } else if (
      node.type === "AssignmentExpression" &&
      TEXT_ASSIGNMENTS.has(node.operator)
    ) {
      assigned.push(...boundNames(node.left));
    }
    if (OWN_SCOPE.test(node.type)) continue;
    const children = Object.values(node).flat().filter(isNode);
    for (let k = children.length - 1; k >= 0; k -= 1) stack.push(children[k]);
  }

  return { returned, declared, assigned };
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
 * `string` if a side surely is one. Else a number only if each side is one, or
 * a parameter that may well be one: `any` for everything else.
 */
function plus({ left, right }, operands, addable) {
  if (operands.some((set) => only(set, "string"))) return "string";
  const counts = [left, right].every(
    (node, side) =>
      only(operands[side], "number") ||
      only(operands[side], "bigint") ||
      (node.type === "Identifier" && addable.has(node.name))
  );
  return counts ? numeric(operands) : ANY;
}

/** The types of `node`, given those of its operands. */
function typesOf(node, operands, { strings, addable, variables }) {
  const literal = LITERAL_TYPES[node.type];
  if (literal) return new Set([literal]);

  switch (node.type) {
    case "Identifier": {
      // A string parameter only matters to `+`, so it stays `any` too.
      if (strings.has(node.name)) return new Set(["string"]);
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
          ? plus(node, operands, addable)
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

/** A returned identifier is `any`, unless it is a global value. */
function returnedTypes(expression, context) {
  if (!expression) return ["undefined"];
  const strings =
    expression.type === "Identifier" ? new Set() : context.strings;
  return evaluate(expression, { ...context, strings });
}

/** The union of what the returns give; `void` if none gives a value. */
function unionOf(returned, context) {
  const values = returned.filter(Boolean);
  const types = new Set(
    values.flatMap((value) => [...returnedTypes(value, context)])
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
 * `params` are its `{ type, name }` entries, which decide what `+` gives.
 */
function inferReturnType(func, params) {
  if (!func.body) return "void";
  if (func.generator) return func.async ? "AsyncGenerator" : "Generator";

  const { returned, declared, assigned } =
    func.body.type === "BlockStatement"
      ? readBody(func.body)
      : { returned: [func.body], declared: [], assigned: [] };
  const variables = new Set([
    ...func.params.flatMap(boundNames),
    ...declared,
  ]);
  const strings = new Set(
    params
      .filter(({ type, name }) => type === "string" && !declared.includes(name))
      .map(({ name }) => name)
  );
  // Parameters that are a binding of their own, with nothing against a number.
  const plain = new Set(
    func.params.flatMap((param) => {
      const binding = param.type === "AssignmentPattern" ? param.left : param;
      return binding.type === "Identifier" ? [binding.name] : [];
    })
  );
  const addable = new Set(
    params
      .filter(
        ({ type, name }) =>
          (type === "number" || type === ANY) &&
          plain.has(name) &&
          !declared.includes(name) &&
          !assigned.includes(name)
      )
      .map(({ name }) => name)
  );
  const type = unionOf(returned, { strings, addable, variables });

  if (!func.async) return type;
  return `Promise<${PROMISE.test(type) ? ANY : type}>`;
}

export default inferReturnType;
