// The blocks 1.x left inside a signature or after `export`. Only text that is
// wholly what it generated counts: anything added or edited makes a comment
// hand-written, and those are never taken out.

import type { Comment } from "./comments.ts";
import { LINE_BREAK } from "./nodes.ts";

const DESCRIPTION = /^(\S+) - Automatically generated function description\.$/;
const PARAM = /^@param \{(\w+)\} (\S+) - \2 of the (\S+) function\.$/;
const RETURNS =
  /^@returns \{(?:void|string|number|boolean|bigint|object|Array|Object|Function|any)\} - The result of (\S+)\.$/;

// 1.x guessed a parameter's type from its name. A frozen copy: the live rules
// may change, what 1.x left in files does not. It wrote `undefined` as the name
// of default, rest and destructured parameters, which matches none of these.
const PARAM_TYPES: [RegExp, string][] = [
  [/^(num|count|total|sum|amount)/i, "number"],
  [/^(str|text|message|name)/i, "string"],
  [/^(is|has|can|should)/i, "boolean"],
  [/^(arr|list|items|values)/i, "Array"],
  [/^(cb|callback|fn|handler)/i, "Function"],
];

const typeOf = (param: string) =>
  PARAM_TYPES.find(([prefix]) => prefix.test(param))?.[1] ?? "any";

function isParamLine(line: string, name: string) {
  const [, type, param, owner] = line.match(PARAM) ?? [];
  return owner === name && type === typeOf(param);
}

/** Whether `comment` holds nothing but the generated docs of function `name`. */
export function isGenerated(comment: Comment, name: string) {
  // The value of a `/**` comment starts with the second star.
  const [star, ...rest] = comment.value.split(LINE_BREAK);
  const lines = rest
    .map((line) => line.replace(/^\s*(\*\s*)?/, "").trimEnd())
    .filter((line) => line !== "");

  return (
    star === "*" &&
    lines.length >= 2 &&
    lines[0].match(DESCRIPTION)?.[1] === name &&
    lines.at(-1)!.match(RETURNS)?.[1] === name &&
    lines.slice(1, -1).every((line) => isParamLine(line, name))
  );
}
