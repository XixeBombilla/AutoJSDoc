import describeParams from "./params.js";
import inferReturnType from "./returns.js";
import { returnText } from "./types.js";

function generateJSDoc(file, func) {
  const functionName = func.id?.name || "anonymousFunction";

  const entries = describeParams(file, func.params);
  const params = entries.map(
    ({ type, name, label }) =>
      ` * @param {${type}} ${label} - ${name} of the ${functionName} function.`
  );

  const declared = func.returnType?.typeAnnotation;
  const returnType = declared
    ? returnText(file, declared) ?? "any"
    : inferReturnType(func, entries);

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
