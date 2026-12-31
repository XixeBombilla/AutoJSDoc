// The `@param` entries of a function: one per parameter, plus one per property
// of a destructured object.
import { membersOf, restText, typeText } from "./types.js";

// Words a name may start with, per type. leftovers.js keeps its own, looser copy
// of the 1.x rules.
const PREFIXES = [
  ["number", ["num", "number", "count", "total", "sum", "amount"]],
  ["string", ["str", "string", "text", "message", "name"]],
  ["boolean", ["is", "has", "can", "should"]],
  ["Array", ["arr", "array", "list", "items", "values"]],
  ["Function", ["cb", "callback", "fn", "handler"]],
];

const UPPERCASE = /\p{Lu}/u;

// The word ends the name, or is followed by `_`, `$`, a digit, or an uppercase
// letter that starts a new word: not the second `S` of `ISSUE`.
function startsWithWord(name, word) {
  if (name.slice(0, word.length).toLowerCase() !== word) return false;
  const next = name[word.length];
  if (next === undefined || /[\d_$]/.test(next)) return true;
  return UPPERCASE.test(next) && !UPPERCASE.test(name[word.length - 1]);
}

const typeFromName = (name) =>
  PREFIXES.find(([, words]) =>
    words.some((word) => startsWithWord(name, word))
  )?.[0] ?? "any";

const LITERAL_TYPES = {
  NumericLiteral: "number",
  StringLiteral: "string",
  TemplateLiteral: "string",
  BooleanLiteral: "boolean",
  BigIntLiteral: "bigint",
  RegExpLiteral: "RegExp",
  ObjectExpression: "Object",
  ArrayExpression: "Array",
  ArrowFunctionExpression: "Function",
  FunctionExpression: "Function",
};

const isNegative = (node) =>
  node.type === "UnaryExpression" &&
  node.operator === "-" &&
  ["NumericLiteral", "BigIntLiteral"].includes(node.argument.type);

/** The type a default value shows, if any: `null` and names show none. */
function typeFromDefault(node) {
  if (!node) return undefined;
  return LITERAL_TYPES[isNegative(node) ? node.argument.type : node.type];
}

// Text taken from the source must not end the comment or start a new line.
const UNSAFE = /\*\/|[\r\n\u2028\u2029]/;

/** How a default is printed, or nothing if it isn't short and safe to copy. */
function printDefault(node) {
  switch (node.type) {
    case "NumericLiteral":
    case "BigIntLiteral":
    case "StringLiteral": {
      const { raw } = node.extra;
      return UNSAFE.test(raw) ? undefined : raw;
    }
    case "UnaryExpression": {
      const digits = isNegative(node) ? printDefault(node.argument) : undefined;
      return digits && `-${digits}`;
    }
    case "BooleanLiteral":
      return String(node.value);
    case "NullLiteral":
      return "null";
    case "Identifier":
      return node.name;
    case "ObjectExpression":
      return node.properties.length === 0 ? "{}" : undefined;
    case "ArrayExpression":
      return node.elements.length === 0 ? "[]" : undefined;
    default:
      return undefined;
  }
}

/** `name`, `[name]` or `[name=default]`. */
function labelFor(name, fallback, optional) {
  if (!fallback) return optional ? `[${name}]` : name;
  const value = printDefault(fallback);
  return value === undefined ? `[${name}]` : `[${name}=${value}]`;
}

// Property names that can follow a dot in a JSDoc name.
const PROPERTY_NAME = /^(?:[\p{ID_Start}$_][\p{ID_Continue}$\u200C\u200D]*|\d+)$/u;

/** The name of a property's key, unless it is computed or can't be written. */
function keyName({ key, computed }) {
  if (computed) return undefined;
  const name = key.type === "Identifier" ? key.name : String(key.value);
  return PROPERTY_NAME.test(name) ? name : undefined;
}

/**
 * The entries for one binding called `name`. `guessFrom` is the word to guess a
 * type from: the parameter's or property's own name. `member` is set below a
 * declared type, and holds what it says about the property: a guess could
 * contradict it, so what can't be read there is `any`.
 */
function describe(file, pattern, name, guessFrom, member) {
  const fallback =
    pattern.type === "AssignmentPattern" ? pattern.right : undefined;
  const target = fallback ? pattern.left : pattern;
  const label = labelFor(name, fallback, target.optional || member?.optional);

  const declared = target.typeAnnotation?.typeAnnotation ?? member?.type;
  // The declared type if there is one, else `guess`, unless below one.
  const typeOr = (guess) => {
    if (declared) return typeText(file, declared) ?? "any";
    if (member) return member.isMethod ? "Function" : "any";
    return guess();
  };

  if (target.type === "ArrayPattern") {
    return [{ type: typeOr(() => "Array"), name, label }];
  }
  if (target.type !== "ObjectPattern") {
    const type = typeOr(
      () => typeFromDefault(fallback) ?? typeFromName(guessFrom)
    );
    return [{ type, name, label }];
  }

  // A rest element has no property name of its own, so it gets no line.
  const members = membersOf(declared, keyName);
  const properties = target.properties.flatMap((property) => {
    const key =
      property.type === "ObjectProperty" ? keyName(property) : undefined;
    return key === undefined
      ? []
      : describe(
          file,
          property.value,
          `${name}.${key}`,
          key,
          members.get(key) ?? (declared || member ? {} : undefined)
        );
  });
  return [{ type: typeOr(() => "Object"), name, label }, ...properties];
}

/** The entry for `...name`: the type is that of each argument. */
function describeRest(file, rest, name) {
  const declared = rest.typeAnnotation?.typeAnnotation;
  const type = (declared && restText(file, declared)) ?? "any";
  return { type: `...${type}`, name, label: name };
}

/**
 * `{ type, name, label }` for each line. A parameter without a name of its own
 * is called `param` plus its position, not counting a TypeScript `this`.
 */
function describeParams(file, params) {
  return params
    .map((param) =>
      param.type === "TSParameterProperty" ? param.parameter : param
    )
    .filter((param) => !(param.type === "Identifier" && param.name === "this"))
    .flatMap((param, position) => {
      const rest = param.type === "RestElement";
      const target = rest ? param.argument : param;
      const binding =
        target.type === "AssignmentPattern" ? target.left : target;
      const name =
        binding.type === "Identifier" ? binding.name : `param${position}`;

      if (rest) return [describeRest(file, param, name)];
      return describe(file, target, name, name);
    });
}

export default describeParams;
