// A function whose overload signatures are documented needs no block on its
// implementation.
import type { CompareOptions } from "./safety.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { block, documentedNames } from "./helpers.ts";
import { assertSafe } from "./safety.ts";
import { v1Block } from "./v1.ts";

const DOC = "/** Takes text. */";

/** Run on TS in both modes, with and without the flag; nothing may change. */
function untouched(source: string, flags = [false, true]) {
  for (const allFunctions of flags) {
    for (const overwrite of [false, true]) {
      const options = { filename: "a.ts", allFunctions, overwrite };
      assert.equal(assertSafe(source, options).code, source);
    }
  }
}

const names = (source: string, allFunctions = true) =>
  documentedNames(
    assertSafe(source, { filename: "a.ts", allFunctions }).code
  );

const pair = (lead = "", first = "", second = "") =>
  `${first}${lead}function a(x: string): void;\n` +
  `${second}${lead}function a(x: number): void;\n` +
  `${lead}function a(x: any) {}\n`;

describe("documented overloads", () => {
  for (const [title, source] of [
    ["the first", pair("", `${DOC}\n`)],
    ["a later one", pair("", "", `${DOC}\n`)],
    ["exported, above export", pair("export ", `${DOC}\n`)],
    ["exported, after export", `export ${DOC} function a(x: string): void;\nexport function a(x: any) {}\n`],
    ["export default", `${DOC}\nexport default function a(x: string): void;\nexport default function a(x: any) {}\n`],
    ["export default without a name", `${DOC}\nexport default function (x: string): void;\nexport default function (x: any) {}\n`],
    ["in a block", `{\n${pair("", `${DOC}\n`)}}\n`],
    ["with a directive in between", `${DOC}\n// @ts-ignore\nfunction a(x: string): void;\nfunction a(x: any) {}\n`],
  ]) {
    test(title, () => untouched(source));
  }

  for (const [title, members] of [
    ["a method", `  ${DOC}\n  m(a: string): void;\n  m(a: any) {}`],
    ["a later signature", `  m(a: string): void;\n  ${DOC}\n  m(a: number): void;\n  m(a: any) {}`],
    ["a static method", `  ${DOC}\n  static m(a: string): void;\n  static m(a: any) {}`],
    ["a constructor", `  ${DOC}\n  constructor(a: string);\n  constructor(a: any) {}`],
    ["a private method", `  ${DOC}\n  #m(a: string): void;\n  #m(a: any) {}`],
    ["a quoted key and a plain one", `  ${DOC}\n  'm'(a: string): void;\n  'm'(a: number): void;\n  m(a: any) {}`],
    ["a plain key and a quoted one", `  ${DOC}\n  m(a: string): void;\n  "m"(a: any) {}`],
    ["a number key and a quoted one", `  ${DOC}\n  1(a: string): void;\n  '1'(a: any) {}`],
    ["a computed key", `  ${DOC}\n  [k](a: string): void;\n  [k](a: any) {}`],
    ["after a decorator-free modifier", `  ${DOC}\n  public async m(a: string): Promise<void>;\n  public async m(a: any) {}`],
  ]) {
    test(title, () => untouched(`class A {\n${members}\n}\n`));
  }
});

describe("the implementation is still documented", () => {
  for (const [title, source] of [
    ["overloads without docs", pair()],
    ["a plain comment", pair("", "// about a\n")],
    ["a block comment", pair("", "/* about a */\n")],
    ["a license", pair("", "/** @license MIT */\n")],
    ["a file block", pair("", "/** @file Things. */\n")],
    ["docs trailing the previous line", `x(); ${DOC}\nfunction a(x: string): void;\nfunction a(x: any) {}\n`],
  ]) {
    test(title, () => assert.deepEqual(names(source), ["a"]));
  }

  for (const [title, source, expected] of [
    ["two overloaded functions in a row", `${pair("", `${DOC}\n`)}function b(x: string): void;\nfunction b(x: any) {}\n`, ["b"]],
    ["another name", `${DOC}\nfunction b(x: string): void;\nfunction a(x: any) {}\n`, ["a"]],
    ["something between", `${DOC}\nfunction a(x: string): void;\nlet y;\nfunction a(x: any) {}\n`, ["a"]],
    ["declare function", `${DOC}\ndeclare function a(x: string): void;\nfunction a(x: any) {}\n`, ["a"]],
    ["a static and an instance method", `class A {\n  ${DOC}\n  static m(a: string): void;\n  static m(a: any) {}\n  m(a: string): void;\n  m(a: any) {}\n}\n`, ["m"]],
    ["an abstract member", `abstract class A {\n  ${DOC}\n  abstract m(a: string): void;\n  m(a: any) {}\n}\n`, ["m"]],
    ["a private and a public method", `class A {\n  ${DOC}\n  #m(a: string): void;\n  m(a: any) {}\n}\n`, ["m"]],
    ["a quoted `#m` and a private one", `class A {\n  ${DOC}\n  '#m'(a: string): void;\n  #m(a: any) {}\n}\n`, ["#m"]],
    ["a computed and a plain key", `class A {\n  ${DOC}\n  [m](a: string): void;\n  m(a: any) {}\n}\n`, ["m"]],
    ["a plain and a computed key", `class A {\n  ${DOC}\n  m(a: string): void;\n  [m](a: any) {}\n}\n`, ["anonymousFunction"]],
    ["a static quoted and an instance method", `class A {\n  ${DOC}\n  static 'm'(a: string): void;\n  m(a: any) {}\n}\n`, ["m"]],
    ["another class", `class A {\n  ${DOC}\n  m(a: string): void;\n}\nclass B {\n  m(a: any) {}\n}\n`, ["m"]],
  ] satisfies [string, string, string[]][]) {
    test(title, () => assert.deepEqual(names(source), expected));
  }
});

describe("overloads with computed keys", () => {
  const member = (first: string, second: string) =>
    `class C {\n  ${DOC}\n  ${first}(a: string): void;\n  ${second}(a: any) {}\n}\n`;

  for (const [first, second] of [["m", '["m"]'], ['["m"]', "m"], ['"m"', "['m']"], ["1", "[1]"]]) {
    test(`${first} and ${second} are one method`, () => untouched(member(first, second)));
  }

  for (const [first, second] of [["m", "[m]"], ["m", "[`m`]"], ["#m", '["#m"]']]) {
    test(`${first} and ${second} are two`, () => {
      assert.equal(names(member(first, second)).length, 1);
    });
  }
});

describe("-o with documented overloads", () => {
  const head = `${DOC}\nfunction a(x: string): void;\n`;
  const added = block("a", [["x", "any"]]);
  const overwrite = (
    source: string,
    expected: string,
    options: CompareOptions
  ) => {
    const result = assertSafe(source, {
      filename: "a.ts",
      overwrite: true,
      ...options,
    });
    assert.equal(result.code, expected);
  };

  test("replaces the implementation's own block", () => {
    const own = "/** Any. */";

    overwrite(
      `${head}${own}\nfunction a(x: any) {}\n`,
      `${head}${added}\nfunction a(x: any) {}\n`,
      { replaces: [own] }
    );
  });

  // A pair where `v1Block` takes names: it prints as `x,any`, as it did in JavaScript.
  const pairs = [["x", "any"]] as unknown as string[];
  const old = v1Block("a", pairs);

  test("replaces what 1.x generated above it", () => {
    overwrite(
      `${head}${old}\nfunction a(x: any) {}\n`,
      `${head}${added}\nfunction a(x: any) {}\n`,
      { replaces: [old] }
    );
  });

  test("moves up what 1.x left after export", () => {
    const source = `export ${head.slice(DOC.length + 1)}`;
    const inner = v1Block("a", pairs, "void", "");

    overwrite(
      `${DOC}\n${source}export ${inner}\nfunction a(x: any) {}\n`,
      `${DOC}\n${source}${added}\nexport function a(x: any) {}\n`,
      { moves: [1] }
    );
  });
});
