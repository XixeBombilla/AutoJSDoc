import type * as t from "@babel/types";
import { commentsWithin, type SourceFile } from "./comments.ts";
import { IDENTIFIER, isNode, type Located } from "./nodes.ts";

/** Where the docs of a function, or of a signature of one, may be. */
export interface DocTarget {
  statement: Located;
  previousEnd?: number;
  signatureStart: number;
  outside: Located[];
  computed?: boolean;
}

/** A function to document. */
export interface FoundFunction extends DocTarget {
  node: Located<t.Function>;
  name: string;
  /** What names the function: a variable, a property or a member's key. */
  key?: t.Node;
  overloads?: DocTarget[];
}

/** What `held` gives. */
interface Held {
  node: t.Function;
  key?: t.Node;
  computed?: boolean;
  outside?: t.Node[];
}

type Method = t.ObjectMethod | t.ClassMethod | t.ClassPrivateMethod;

/** A list item that may be part of an overloaded function. */
type Part =
  | t.FunctionDeclaration
  | t.TSDeclareFunction
  | t.TSDeclareMethod
  | Method;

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
function functionValue(node: t.Node | null | undefined) {
  let value = node;
  while (
    value?.type === "TSAsExpression" ||
    value?.type === "TSSatisfiesExpression"
  ) {
    value = value.expression;
  }
  return FUNCTION_VALUES.has(value?.type as string)
    ? (value as t.ArrowFunctionExpression | t.FunctionExpression)
    : undefined;
}

/** The name a key or member gives, if it can be written in a comment. */
function keyName(key: t.Node | undefined, computed: boolean | undefined) {
  if (!key || computed) return undefined;
  if (key.type === "PrivateName") return `#${key.id.name}`;
  const name =
    key.type === "Identifier" ? key.name : (key as { value?: unknown }).value;
  return typeof name === "string" && IDENTIFIER.test(name) ? name : undefined;
}

const ownName = (node: t.Function) =>
  (node as Partial<t.FunctionDeclaration>).id?.name;

/**
 * Where a report finds `found` and what it calls it: at the name, if anything
 * names it. A block says `anonymousFunction` for what has no name to write in a
 * comment; a report can show the key as typed, or what is exported.
 */
export function reportAs(file: SourceFile, found: FoundFunction) {
  const { node, key, computed, name, statement, outside, signatureStart } = found;
  const text = ({ start, end }: t.Node) => file.source.slice(start!, end!);
  const position =
    key?.start ??
    (node as Partial<t.FunctionDeclaration>).id?.start ??
    signatureStart;
  if (ownName(node) ?? keyName(key, computed)) return { position, name };
  if (key) {
    return { position, name: computed ? `[${text(key)}]` : text(key) };
  }
  if (statement.type === "ExportDefaultDeclaration") {
    return { position, name: "default" };
  }
  // Without a key, what is in front of an assigned value is `module.exports`.
  const target = outside.find(({ type }) => type === "MemberExpression");
  return { position, name: target ? text(target) : name };
}

/**
 * The function that `node` is the statement or member of, as
 * `{ node, key, computed, outside }`. `outside` lists the parts in front of the
 * function whose comments are about something else.
 */
function held(node: t.Node, parent: t.Node | undefined): Held | undefined {
  const { type } = node;
  if (type === "FunctionDeclaration") return { node };

  if (type === "VariableDeclaration") {
    const [{ id, init }, second] = node.declarations;
    const value = functionValue(init);
    const single =
      !second && id.type === "Identifier" && parent!.type !== "ForStatement";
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
      (left as { object?: { name?: string } }).object?.name === "module" &&
      (left as t.MemberExpression & { property: t.Identifier }).property
        .name === "exports";
    const { property, computed } = left as Partial<t.MemberExpression>;
    const key = named ? left : whole ? undefined : property;
    return { node: value, key, computed, outside: [left] };
  }

  // A member of a class or an object, if it is anything handled below.
  const member = node as t.ObjectProperty | t.ClassProperty;
  const { key, computed } = member;
  const decorators: t.Node[] = member.decorators ?? [];
  if (METHODS.has(type)) {
    return { node: node as Method, key, computed, outside: decorators };
  }

  const property = type === "ObjectProperty" && parent!.type !== "ObjectPattern";
  if (property || FIELDS.has(type)) {
    const value = functionValue(member.value);
    const outside = [
      ...decorators,
      key,
      (node as t.ClassProperty).typeAnnotation,
    ];
    return value
      ? {
          node: value,
          key,
          computed,
          outside: outside.filter(Boolean) as t.Node[],
        }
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
function signatureStart(file: SourceFile, node: Located<t.Function>) {
  if (METHODS.has(node.type)) return (node as Method).key.start!;
  if (!node.async) return node.start;
  let position = node.start + "async".length;
  for (const comment of commentsWithin(file, position, node.body.start!)) {
    if (file.source.slice(position, comment.start).trim() !== "") break;
    position = comment.end;
  }
  return position + file.source.slice(position).search(/\S/);
}

/** The export statements whose declaration is what gets documented. */
function exported(node: t.Node) {
  const { type } = node;
  const { declaration } = node as Partial<t.ExportNamedDeclaration>;
  const exports =
    type === "ExportNamedDeclaration" || type === "ExportDefaultDeclaration";
  return exports &&
    (declaration?.type === "FunctionDeclaration" ||
      declaration?.type === "VariableDeclaration")
    ? declaration
    : undefined;
}

/**
 * What a method's key names, so that `m`, `'m'`, `"m"` and `["m"]` are one
 * method, and `#m` and `[m]` are others. Any other computed key is known only by
 * its text.
 */
function memberId(file: SourceFile, { key, computed }: t.ClassMethod) {
  const literal = key.type === "StringLiteral" || key.type === "NumericLiteral";
  if (computed && !literal) return `[${file.source.slice(key.start!, key.end!)}]`;
  // The parser's types leave out private keys.
  const name = key as t.Node;
  if (name.type === "PrivateName") return `#${name.id.name}`;
  const { value } = name as t.StringLiteral;
  return `.${name.type === "Identifier" ? name.name : String(value)}`;
}

/**
 * What `item` of a list is to TypeScript's overloads, if anything: a signature
 * or an implementation. Both have the same `id` when they go together.
 */
function overloadPart(file: SourceFile, item: t.Node) {
  const node = (
    item.type === "ExportNamedDeclaration" ||
    item.type === "ExportDefaultDeclaration"
      ? item.declaration
      : item
  ) as Part | null | undefined;
  const type = node?.type;

  // `declare` and `abstract` ones have no implementation.
  if (type === "TSDeclareFunction" || type === "FunctionDeclaration") {
    const fn = node as t.FunctionDeclaration | t.TSDeclareFunction;
    return fn.declare
      ? undefined
      : {
          node: fn,
          id: `function ${fn.id?.name}`,
          signature: !(fn as t.FunctionDeclaration).body,
        };
  }
  if (type === "TSDeclareMethod" || METHODS.has(type!)) {
    const method = node as t.ClassMethod & { abstract?: boolean };
    return method.abstract
      ? undefined
      : {
          node: method,
          id: `${method.static} ${method.kind} ${memberId(file, method)}`,
          signature: type === "TSDeclareMethod",
        };
  }
  return undefined;
}

/** Where the docs of a signature may be, as for a function that is found. */
function signatureOf(
  { node }: { node: t.Node },
  statement: t.Node,
  previousEnd: number | undefined
): DocTarget {
  const method = node as Partial<t.ClassMethod>;
  return {
    statement: statement as Located,
    previousEnd,
    signatureStart: method.key?.start ?? node.start!,
    outside: (method.decorators ?? []) as Located[],
    computed: method.computed,
  };
}

/** A node still to be looked at, and what was passed on the way to it. */
interface Child {
  node: t.Node;
  parent?: t.Node;
  previousEnd?: number;
  overloads?: DocTarget[];
}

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
function findFunctions(
  file: SourceFile,
  program: t.Program,
  { allFunctions = false } = {}
): FoundFunction[] {
  const found: Omit<FoundFunction, "name" | "signatureStart">[] = [];
  // An explicit stack: long expression chains nest deeper than the call stack.
  const stack: Child[] = [{ node: program }];

  while (stack.length > 0) {
    const { node, parent, previousEnd, overloads } = stack.pop()!;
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
        ...(match as Held & { node: Located<t.Function>; outside?: Located[] }),
        statement: node as Located,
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
    .map((entry) => ({
      ...entry,
      name:
        ownName(entry.node) ??
        keyName(entry.key, entry.computed) ??
        "anonymousFunction",
      signatureStart: signatureStart(file, entry.node),
    }));
}

function children(file: SourceFile, node: t.Node) {
  const result: Child[] = [];

  for (const [key, value] of Object.entries(node)) {
    if (Array.isArray(value)) {
      // Directives ("use strict") are kept apart from the statements after them.
      let previousEnd = openerEnd(node, key);
      // The signatures just passed, all of one function.
      let overloads: DocTarget[] = [];
      let id: string | undefined;
      for (const item of value) {
        if (isNode(item)) {
          const part = overloadPart(file, item);
          if (part?.id !== id) overloads = [];
          id = part?.id;
          const entry: Child = { node: item, previousEnd };
          if (part?.signature) {
            overloads.push(signatureOf(part, item, previousEnd));
          } else {
            if (part) entry.overloads = overloads;
            overloads = [];
          }
          result.push(entry);
        }
        previousEnd = (item as Partial<t.Node> | null)?.end ?? undefined;
      }
    } else if (isNode(value)) {
      result.push({ node: value });
    }
  }

  return result;
}

// A position on the line of whatever opens the list `node[key]`.
function openerEnd(node: t.Node, key: string): number | undefined {
  // A switch case has a `test`, and most lists sit beside `directives`.
  const { test, directives } = node as {
    test?: t.Node | null;
    directives?: t.Directive[];
  };
  if (key === "consequent") return test?.end ?? node.start!;
  if (key === "properties") return node.start!;
  if (key !== "body" || node.type === "Program") {
    return directives?.at(-1)?.end ?? undefined;
  }
  return directives?.at(-1)?.end ?? node.start!;
}

export default findFunctions;
