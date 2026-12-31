// Declared TypeScript types, as JSDoc type text: copied from the source, without
// comments and on one line. Each function gives `undefined` when a type can't be
// copied safely, so the caller writes `any`.
import type * as t from "@babel/types";
import { commentsWithin, type SourceFile } from "./comments.ts";
import { isNode, LINE_BREAK, type Located } from "./nodes.ts";

/** What `membersOf` says about one member. */
export interface Member {
  type?: t.TSType;
  isMethod?: boolean;
  optional?: boolean | null;
}

/** The property or method signature of an object type. */
type Signature = t.TSPropertySignature | t.TSMethodSignature;

const COMMENT_END = "*/";

// Types that need parentheses to follow `...`.
const COMPOUND = new Set([
  "TSConditionalType",
  "TSConstructorType",
  "TSFunctionType",
  "TSInferType",
  "TSIntersectionType",
  "TSTypeOperator",
  "TSUnionType",
]);

/** `root` and every node below it. */
function nodesOf(root: t.Node) {
  const nodes = [root];
  // The list grows while it is walked, so deep types don't use the call stack.
  for (const node of nodes) {
    for (const value of Object.values(node)) {
      for (const child of [value].flat()) {
        if (isNode(child)) nodes.push(child);
      }
    }
  }
  return nodes;
}

const isLiteral = (node: t.Node) =>
  [
    "StringLiteral",
    "TemplateLiteral",
    // Babel 8's node for a template type with `${}`.
    "TSTemplateLiteralType",
  ].includes(node.type);

/**
 * Where a type's text differs from the source once comments are gone: a `;` to
 * add between members that only a line break separates, and the leading `|` or
 * `&` of a union to drop.
 */
function punctuation(source: string, nodes: t.Node[]) {
  const added = new Set<number>();
  const dropped = new Set<number>();

  for (const node of nodes) {
    if (node.type === "TSTypeLiteral") {
      for (const member of node.members.slice(0, -1)) {
        const { end } = member as Located<t.TSTypeElement>;
        if (!";,".includes(source[end - 1])) added.add(end);
      }
    } else if (
      (node.type === "TSUnionType" || node.type === "TSIntersectionType") &&
      "|&".includes(source[node.start!])
    ) {
      dropped.add(node.start!);
    }
  }

  return { added, dropped };
}

/** What goes where a line break or a comment was, between two pieces. */
function joint(before: string | undefined, after: string) {
  return before === undefined || /[<([]$/.test(before) || /^[>)\]]/.test(after)
    ? ""
    : " ";
}

/**
 * The source of `node` on one line. String and template literals are copied
 * whole; one holding a line break or a comment can't be, so gives `undefined`.
 */
function oneLine(file: SourceFile, node: t.Node) {
  const { source } = file;
  const nodes = nodesOf(node);
  const { start, end } = node as Located;
  const comments = new Map(
    commentsWithin(file, start, end).map((c) => [c.start, c.end])
  );
  const literals = new Map<number, string>();
  for (const literal of nodes.filter(isLiteral) as Located[]) {
    const text = source.slice(literal.start, literal.end);
    const commented = commentsWithin(file, literal.start, literal.end).length;
    if (LINE_BREAK.test(text) || commented > 0) return undefined;
    literals.set(literal.start, text);
  }
  const { added, dropped } = punctuation(source, nodes);

  // Pieces, joined at the end: looking back into one long string is quadratic.
  const text: string[] = [];
  // Whitespace and comments not yet written: kept as is unless they span lines.
  let gap = "";
  let rewrite = false;
  const write = (piece: string) => {
    if (rewrite) {
      // A comma before a closing bracket only made sense on a line of its own.
      if (
        /^[>)\]}]/.test(piece) &&
        LINE_BREAK.test(gap) &&
        text.at(-1) === ","
      ) {
        text.pop();
      }
      const space = joint(text.at(-1), piece);
      if (space) text.push(space);
    } else if (gap) {
      text.push(gap);
    }
    text.push(piece);
    gap = "";
    rewrite = false;
  };

  for (let position = start; position < end; ) {
    if (added.has(position)) write(";");
    const commentEnd = comments.get(position);
    const literal = literals.get(position);
    const char = source[position];

    if (commentEnd !== undefined) {
      rewrite = true;
      position = commentEnd;
    } else if (literal !== undefined) {
      write(literal);
      position += literal.length;
    } else if (/\s/.test(char)) {
      gap += char;
      rewrite ||= LINE_BREAK.test(char);
      position += 1;
    } else if (dropped.has(position)) {
      position += 1;
      while (/\s/.test(source[position])) position += 1;
    } else {
      write(char);
      position += 1;
    }
  }

  return text.join("");
}

/** Whether a JSDoc reader, which counts braces, finds the end of `text`. */
function isSafe(text: string) {
  if (text.includes(COMMENT_END) || /\\[{}]/.test(text)) return false;
  let depth = 0;
  for (const [brace] of text.matchAll(/[{}]/g)) {
    depth += brace === "{" ? 1 : -1;
    if (depth < 0) return false;
  }
  return depth === 0;
}

/** The text of the type `node`, or `undefined`. */
export function typeText(file: SourceFile, node: t.Node) {
  const text = oneLine(file, node);
  return text !== undefined && isSafe(text) ? text : undefined;
}

function unwrap(node: t.TSType): t.TSType {
  if (node.type === "TSParenthesizedType") return unwrap(node.typeAnnotation);
  if (node.type === "TSTypeOperator" && node.operator === "readonly") {
    return unwrap(node.typeAnnotation);
  }
  return node;
}

/** The type of each argument a rest parameter of type `node` collects. */
export function restText(file: SourceFile, node: t.TSType) {
  const list = unwrap(node);
  let element: t.TSType | undefined;
  if (list.type === "TSArrayType") {
    element = list.elementType;
  } else if (
    list.type === "TSTypeReference" &&
    ["Array", "ReadonlyArray"].includes((list.typeName as t.Identifier).name)
  ) {
    element = list.typeArguments?.params[0];
  }
  // A tuple or a type name has no element type to show.
  if (!element) return undefined;

  const text = typeText(file, element);
  if (text === undefined) return undefined;
  // `T[]` keeps the parentheses it was written with; `Array<A | B>` has none.
  return COMPOUND.has(element.type) ? `(${text})` : text;
}

/** The type a function with the return type `node` gives back. */
export function returnText(file: SourceFile, node: t.TSType) {
  if (node.type !== "TSTypePredicate") return typeText(file, node);
  return node.asserts ? "void" : "boolean";
}

/**
 * The members written out in the object type `node`, by key: `{ type }` for a
 * property or getter with a type, or `{ isMethod }`. A named type has none to
 * show.
 */
export function membersOf(
  node: t.TSType | undefined,
  nameOf: (member: Signature) => string | undefined
): Map<string, Member> {
  const literal = node && unwrap(node);
  if (literal?.type !== "TSTypeLiteral") return new Map();

  return new Map(
    literal.members.flatMap((element): [string, Member][] => {
      // Anything but these two is left out just below.
      const member = element as Signature;
      const kind =
        member.type === "TSMethodSignature"
          ? member.kind ?? "method"
          : undefined;
      // A setter says nothing about what is read.
      if (member.type !== "TSPropertySignature" && !kind) return [];
      if (kind === "set") return [];
      const isMethod = kind === "method";
      const key = nameOf(member);
      if (key === undefined) return [];
      // A method's `typeAnnotation` is what it returns, which is what reading a
      // getter gives.
      const annotation =
        (member as t.TSMethodSignature).returnType ??
        (member as t.TSPropertySignature).typeAnnotation;
      let type = isMethod ? undefined : annotation?.typeAnnotation;
      if (type?.type === "TSTypePredicate") type = undefined;
      return [[key, { type, isMethod, optional: member.optional }]];
    })
  );
}
