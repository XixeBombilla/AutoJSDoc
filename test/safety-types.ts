// The part of the safety check about what a new block says: its shape, types
// TypeScript can read and, where the source declares none, types the tool may
// name. The type tests pin how declarations are copied. It shares no code with
// src/.
import type * as t from "@babel/types";
import assert from "node:assert/strict";
import ts from "typescript";

export const BREAK = String.raw`(?:\r\n|[\r\n\u2028\u2029])`;
export const WORD_NAME = String.raw`[\p{ID_Start}$_][\p{ID_Continue}$\u200C\u200D]*`;

// What may stand between the first and last line of a new block.
const DEFAULT = String.raw`(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|-?(?:\d|\.\d)[\w.+-]*|${WORD_NAME}|\{\}|\[\])`;
const PATH = String.raw`${WORD_NAME}(?:\.${WORD_NAME})*`;
// The types a block may name without the source declaring them.
const PARAM_TYPE = /^(?:\.\.\.any|any|number|string|boolean|bigint|RegExp|Object|Array|Function)$/;
// What an inferred `@returns` may name, besides classes the source constructs.
const RETURN_TYPES = new Set(
  "void undefined null number string boolean bigint RegExp Object Array Function Generator AsyncGenerator".split(" ")
);
const PARAM_LINE = new RegExp(
  String.raw`^ \* @param \{(?<type>.+)\} (?:(?<plain>${PATH})|\[(?<optional>${PATH})(?:=${DEFAULT})?\]) - (?<name>${PATH}) of the (?<owner>\S+) function\.$`,
  "u"
);

/** Every node of the tree under `root`, with its parent. */
export function* walk(
  root: t.Node
): Generator<[t.Node, t.Node | undefined]> {
  const stack: [t.Node, t.Node | undefined][] = [[root, undefined]];
  while (stack.length > 0) {
    const [node, parent] = stack.pop()!;
    yield [node, parent];
    for (const value of Object.values(node)) {
      // Anything on a node: only what has a string `type` is a child.
      for (const child of [value].flat() as ({ type?: unknown } | null | undefined)[]) {
        if (typeof child?.type === "string") {
          stack.push([child as t.Node, node]);
        }
      }
    }
  }
}

/** A name that can be written in a comment, from a key or a member. */
export function writable(key: t.Node | undefined, computed?: boolean) {
  if (!key || computed) return undefined;
  if (key.type === "PrivateName") return `#${key.id.name}`;
  const name =
    key.type === "Identifier" ? key.name : (key as { value?: unknown }).value;
  return typeof name === "string" &&
    new RegExp(`^${WORD_NAME}$`, "u").test(name)
    ? name
    : undefined;
}

/** Fail unless TypeScript's JSDoc parser reads `type` whole, without complaint. */
function assertReadable(tag: string, type: string) {
  const file = ts.createSourceFile(
    "doc.js",
    `/** ${tag} {${type}} a */\nfunction f(a) {}`,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS
  );
  const [found] = ts.getJSDocTags(file.statements[0]);
  // Both lists are there but not in TypeScript's public types.
  const { parseDiagnostics, jsDocDiagnostics } = file as ts.SourceFile & {
    parseDiagnostics: unknown[];
    jsDocDiagnostics?: unknown[];
  };
  assert.ok(
    parseDiagnostics.length === 0 &&
      (jsDocDiagnostics?.length ?? 0) === 0 &&
      (found as ts.JSDocReturnTag | undefined)?.typeExpression?.type.getText(
        file
      ) === type,
    `TypeScript can't read the type {${type}}`
  );
}

/** A source and its tree. */
export interface Parsed {
  code: string;
  program: t.Program;
}

/** The function a block stands above. */
export interface Holder {
  fn: t.Function;
  name: string;
}

/** Fail unless every line of a new block is one the tool may write for `fn`. */
export function assertWellFormed(
  block: string,
  { fn, name }: Holder,
  parsed: Parsed
) {
  // Only a method has a `kind`.
  const { kind } = fn as { kind?: string };
  const [open, description, ...rest] = block
    .split(new RegExp(BREAK))
    .map((line, index) =>
      index === 0 ? line : line.replace(/^\s*/, " ")
    );
  const shape = `a new block of another shape: ${block}`;
  assert.equal(open, "/**", shape);
  assert.equal(rest.pop(), " */", shape);
  assert.equal(
    description,
    ` * ${name} - Automatically generated function description.`,
    shape
  );

  if (kind !== "constructor" && kind !== "set") {
    const result = rest
      .pop()
      ?.match(
        /^ \* @returns \{(?<type>.+)\} - The result of (?<owner>\S+)\.$/
      )?.groups;
    assert.equal(result?.owner, name, shape);
    const type = result.type;
    if (!fn.returnType) assert.ok(isInferred(type, parsed), shape);
    assertReadable("@returns", type);
  }

  assert.ok(kind !== "get" || rest.length === 0, shape);
  const declared = declaredTypes(fn);
  for (const line of rest) {
    const found = line.match(PARAM_LINE)?.groups;
    const bad = `a line a new block may not have: ${line}`;
    assert.ok(
      found &&
        (found.plain ?? found.optional) === found.name &&
        found.name !== "undefined" &&
        found.owner === name,
      bad
    );
    const type = found.type;
    assertReadable("@param", type);
    if (!declared(found.name)) assert.match(type, PARAM_TYPE, bad);
  }
}

/**
 * Whether the `@param` called `name` belongs to a parameter with a declared type.
 * It must be asked in the order of the lines: a destructured parameter has no
 * name of its own, so each new one belongs to the next such parameter.
 */
function declaredTypes(fn: t.Function) {
  const named = new Map<string, boolean>();
  const patterns: boolean[] = [];
  for (let param of fn.params as t.Node[]) {
    if (param.type === "TSParameterProperty") param = param.parameter;
    // A rest parameter's type is on the element, a default's on what it is for.
    const outer = param as t.Identifier | t.RestElement;
    let binding: t.Node =
      param.type === "RestElement" ? param.argument : param;
    if (binding.type === "AssignmentPattern") binding = binding.left;
    const typed = Boolean(
      outer.typeAnnotation ?? (binding as t.Identifier).typeAnnotation
    );
    if (binding.type !== "Identifier") patterns.push(typed);
    else if (!named.has(binding.name)) named.set(binding.name, typed);
  }

  return (name: string) => {
    const [root] = name.split(".");
    if (!named.has(root)) named.set(root, patterns.shift() ?? false);
    return named.get(root)!;
  };
}

const constructedIn = new WeakMap<t.Program, Set<string>>();

/** The dotted name of every class `program` calls `new` on. */
function constructedNames({ code, program }: Parsed) {
  if (constructedIn.has(program)) return constructedIn.get(program)!;
  const names = new Set<string>();
  constructedIn.set(program, names);
  for (const [node] of walk(program)) {
    if (node.type !== "NewExpression") continue;
    const { start, end } = node.callee as { start: number; end: number };
    const name = code.slice(start, end).replace(/\s+/g, "");
    if (new RegExp(`^${PATH}$`, "u").test(name)) names.add(name);
  }
  return names;
}

/**
 * Whether `type` is `any`, or a union of known names without repeats, either of
 * them possibly in one `Promise<…>`.
 */
function isInferred(type: string, parsed: Parsed) {
  const inner = type.match(/^Promise<(.+)>$/)?.[1] ?? type;
  if (inner === "any") return true;
  const parts = inner.split(" | ");
  const unknown = parts.filter((part) => !RETURN_TYPES.has(part));
  if (new Set(parts).size !== parts.length) return false;
  if (unknown.length === 0) return true;
  const constructed = constructedNames(parsed);
  return unknown.every((part) => constructed.has(part));
}
