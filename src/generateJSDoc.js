import describeParams from "./params.js";
import inferReturnType from "./returns.js";
import { returnText } from "./types.js";

function generateJSDoc(file, { node: func, name: functionName }) {
  // A getter takes nothing; a setter and a constructor give nothing back.
  const entries = func.kind === "get" ? [] : describeParams(file, func.params);
  const params = entries.map(
    ({ type, name, label }) =>
      ` * @param {${type}} ${label} - ${name} of the ${functionName} function.`
  );

  const returns = [];
  if (func.kind !== "constructor" && func.kind !== "set") {
    const declared = func.returnType?.typeAnnotation;
    const type = declared
      ? returnText(file, declared) ?? "any"
      : inferReturnType(func, entries, file.variables);
    returns.push(` * @returns {${type}} - The result of ${functionName}.`);
  }

  // What goes between `/*` and `*/`, so the last line closes the block.
  return [
    "*",
    ` * ${functionName} - Automatically generated function description.`,
    ...params,
    ...returns,
    " ",
  ].join("\n");
}

export default generateJSDoc;
