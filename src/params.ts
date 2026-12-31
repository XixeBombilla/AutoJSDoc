// The `@param` entries of a function: one per parameter, plus one per property
// of a destructured object.
import type * as t from "@babel/types";
import type { SourceFile } from "./comments.ts";
import { IDENTIFIER, LITERAL_TYPES } from "./nodes.ts";
import { membersOf, restText, typeText, type Member } from "./types.ts";

/** One `@param` line. */
export interface Entry {
  type: string;
  name: string;
  label: string;
}

/** A parameter, or what a destructured property binds. */
type Binding = t.Identifier | t.ArrayPattern | t.ObjectPattern;
type Pattern = Binding | t.AssignmentPattern;

// Words a name may start with, per type. leftovers.js keeps its own, looser copy
// of the 1.x rules.
const PREFIXES: [string, string[]][] = [
  ["number", ["num", "number", "count", "total", "sum", "amount"]],
  ["string", ["str", "string", "text", "message", "name"]],
  ["boolean", ["is", "has", "can", "should"]],
  ["Array", ["arr", "array", "list", "items", "values"]],
  ["Function", ["cb", "callback", "fn", "handler"]],
];

const UPPERCASE = /\p{Lu}/u;

// The word ends the name, or is followed by `_`, `$`, a digit, or an uppercase
// letter that starts a new word: not the second `S` of `ISSUE`.
function startsWithWord(name: string, word: string) {
  if (name.slice(0, word.length).toLowerCase() !== word) return false;
  const next = name[word.length];
  if (next === undefined || /[\d_$]/.test(next)) return true;
  return UPPERCASE.test(next) && !UPPERCASE.test(name[word.length - 1]);
}

const typeFromName = (name: string) =>
  PREFIXES.find(([, words]) =>
    words.some((word) => startsWithWord(name, word))
  )?.[0] ?? "any";

const isNegative = (node: t.Expression) =>
  node.type === "UnaryExpression" &&
  node.operator === "-" &&
  ["NumericLiteral", "BigIntLiteral"].includes(node.argument.type);

/** The type a default value shows, if any: `null` and names show none. */
function typeFromDefault(node: t.Expression | undefined) {
  if (!node) return undefined;
  return LITERAL_TYPES[
    isNegative(node) ? (node as t.UnaryExpression).argument.type : node.type
  ];
}

// Text taken from the source must not end the comment or start a new line.
const UNSAFE = /\*\/|[\r\n\u2028\u2029]/;

/** How a default is printed, or nothing if it isn't short and safe to copy. */
function printDefault(node: t.Expression): string | undefined {
  switch (node.type) {
    case "NumericLiteral":
    case "BigIntLiteral":
    case "StringLiteral": {
      const raw = node.extra!.raw as string;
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
function labelFor(
  name: string,
  fallback: t.Expression | undefined,
  optional: boolean | null | undefined
) {
  if (!fallback) return optional ? `[${name}]` : name;
  const value = printDefault(fallback);
  return value === undefined ? `[${name}]` : `[${name}=${value}]`;
}

// Property names that can follow a dot in a JSDoc name.

/** The name of a property's key, unless it is computed or can't be written. */
function keyName({
  key,
  computed,
}: {
  key: t.Node;
  computed?: boolean | null;
}) {
  if (computed) return undefined;
  const name = key.type === "Identifier"
      ? key.name
      : String((key as t.StringLiteral | t.NumericLiteral).value);
  return IDENTIFIER.test(name) ? name : undefined;
}

/**
 * The entries for one binding called `name`. `guessFrom` is the word to guess a
 * type from: the parameter's or property's own name. `member` is set below a
 * declared type, and holds what it says about the property: a guess could
 * contradict it, so what can't be read there is `any`.
 */
function describe(
  file: SourceFile,
  pattern: Pattern,
  name: string,
  guessFrom: string,
  member?: Member
): Entry[] {
  const fallback =
    pattern.type === "AssignmentPattern" ? pattern.right : undefined;
  const target = (
    pattern.type === "AssignmentPattern" ? pattern.left : pattern
  ) as Binding;
  const label = labelFor(name, fallback, target.optional || member?.optional);

  const declared =
    (target.typeAnnotation as t.TSTypeAnnotation | null | undefined)
      ?.typeAnnotation ?? member?.type;
  // The declared type if there is one, else `guess`, unless below one.
  const typeOr = (guess: () => string) => {
    if (declared) return typeText(file, declared) ?? "any";
    if (member) return member.isMethod ? "Function" : "any";
    return guess();
  };

  if (target.type === "ArrayPattern") {
    return [{ type: typeOr(() => "Array"), name, label }];
  }
  if (target.type !== "ObjectPattern") {
    // The name says nothing against a default such as `null` or a call.
    const open = !fallback || fallback.type === "Identifier";
    const type = typeOr(
      () =>
        typeFromDefault(fallback) ?? (open ? typeFromName(guessFrom) : "any")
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
          (property as t.ObjectProperty).value as Pattern,
          `${name}.${key}`,
          key,
          members.get(key) ?? (declared || member ? {} : undefined)
        );
  });
  return [{ type: typeOr(() => "Object"), name, label }, ...properties];
}

/** The entry for `...name`: the type is that of each argument. */
function describeRest(
  file: SourceFile,
  rest: t.RestElement,
  name: string
): Entry {
  const declared = (
    rest.typeAnnotation as t.TSTypeAnnotation | null | undefined
  )?.typeAnnotation;
  const type = (declared && restText(file, declared)) ?? "any";
  return { type: `...${type}`, name, label: name };
}

const bindingOf = (node: t.Node) =>
  (node.type === "AssignmentPattern" ? node.left : node) as Binding;

/**
 * `{ type, name, label }` for each line, one per name. A parameter without a name of its own
 * is called `param` plus its position, not counting a TypeScript `this`, or the
 * next number that no other parameter has.
 */
function describeParams(
  file: SourceFile,
  params: (t.FunctionParameter | t.TSParameterProperty)[]
) {
  const own = params
    .map((param) =>
      param.type === "TSParameterProperty" ? param.parameter : param
    )
    .filter((param) => !(param.type === "Identifier" && param.name === "this"));
  const bindings = own.map((param) =>
    bindingOf(param.type === "RestElement" ? param.argument : param)
  );
  // A pattern has no name.
  const nameOf = (binding: Binding) => (binding as { name?: string }).name;
  const used = new Set(bindings.map(nameOf));

  const entries = own.flatMap((param, position) => {
    const rest = param.type === "RestElement";
    let name = nameOf(bindings[position]);
    if (name === undefined) {
      let number = position;
      while (used.has(`param${number}`)) number += 1;
      name = `param${number}`;
      used.add(name);
    }

    if (rest) return [describeRest(file, param as t.RestElement, name)];
    return describe(file, param as Pattern, name, name);
  });

  // A key destructured twice, or a name repeated in sloppy code.
  const seen = new Set<string>();
  return entries.filter(
    ({ name }) => !seen.has(name) && Boolean(seen.add(name))
  );
}

export default describeParams;
