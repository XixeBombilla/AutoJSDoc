import describeParams from "./params.js";
import { returnText } from "./types.js";

function generateJSDoc(file, func) {
  const functionName = func.id?.name || "anonymousFunction";

  const params = describeParams(file, func.params).map(
    ({ type, name, label }) =>
      ` * @param {${type}} ${label} - ${name} of the ${functionName} function.`
  );

  const inferReturnType = (node) => {
    if (!node.body) return "void";
    const returnStatements = node.body.body.filter(
      (stmt) => stmt.type === "ReturnStatement"
    );
    if (returnStatements.length === 0) return "void";

    const returnValue = returnStatements[0].argument;
    if (!returnValue) return "void";

    switch (returnValue.type) {
      case "StringLiteral":
        return "string";
      case "NumericLiteral":
        return "number";
      case "BooleanLiteral":
        return "boolean";
      case "BigIntLiteral":
        return "bigint";
      case "NullLiteral":
      case "RegExpLiteral":
        return "object";
      case "BinaryExpression":
      case "CallExpression":
        return "number";
      case "ArrayExpression":
        return "Array";
      case "ObjectExpression":
        return "Object";
      case "ArrowFunctionExpression":
      case "FunctionExpression":
        return "Function";
      default:
        return "any";
    }
  };

  const declared = func.returnType?.typeAnnotation;
  const returnType = declared
    ? returnText(file, declared) ?? "any"
    : inferReturnType(func);

  // What goes between `/*` and `*/`, so the last line closes the block.
  return [
    "*",
    ` * ${functionName} - Automatically generated function description.`,
    ...params,
    ` * @returns {${returnType}} - The result of ${functionName}.`,
    " ",
  ].join("\n");
}

export default generateJSDoc;
