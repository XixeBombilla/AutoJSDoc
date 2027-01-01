import type * as t from "@babel/types";
import type { SourceFile } from "./comments.ts";
import type { FoundFunction } from "./findFunctions.ts";
import describeParams from "./params.ts";
import inferReturnType from "./returns.ts";
import { returnText } from "./types.ts";

function generateJSDoc(
  file: SourceFile & { variables: Set<string> },
  { node: func, name: functionName }: FoundFunction
) {
  // Only a method has a `kind`.
  const { kind } = func as { kind?: string };
  // A getter takes nothing; a setter and a constructor give nothing back.
  const entries = kind === "get" ? [] : describeParams(file, func.params);
  const params = entries.map(
    ({ type, name, label }) =>
      ` * @param {${type}} ${label} - ${name} of the ${functionName} function.`
  );

  const returns = [];
  if (kind !== "constructor" && kind !== "set") {
    const declared = (
      func.returnType as t.TSTypeAnnotation | null | undefined
    )?.typeAnnotation;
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
