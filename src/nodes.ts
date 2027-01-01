// What the modules that read the source and its syntax tree share.

import type * as t from "@babel/types";

/** Where something is in the source. */
export type Span = { start: number; end: number };

/** A node with its position, which Babel always sets when it parses. */
export type Located<T extends t.Node = t.Node> = T & Span;

/** One line break, of any kind the parser knows. */
export const LINE_BREAK = /\r\n|[\n\r\u2028\u2029]/;

/** A name that can be written as it is. */
export const IDENTIFIER = /^[\p{ID_Start}$_][\p{ID_Continue}$\u200C\u200D]*$/u;

/** Whether `value` is a node of the tree. */
export const isNode = (value: unknown): value is t.Node =>
  typeof (value as { type?: unknown } | null | undefined)?.type === "string";

/** The type each literal or value written out has. */
export const LITERAL_TYPES: Record<string, string> = {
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
