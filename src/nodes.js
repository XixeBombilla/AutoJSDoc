// What the modules that read the syntax tree share.

/** Whether `value` is a node of the tree. */
export const isNode = (value) => typeof value?.type === "string";

/** The type each literal or value written out has. */
export const LITERAL_TYPES = {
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
