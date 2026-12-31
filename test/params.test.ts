import assert from "node:assert/strict";
import type { Param } from "./helpers.ts";
import { describe, test } from "node:test";
import transform from "../src/transform.ts";
import { block, document, paramTypes } from "./helpers.ts";
import { assertSafe } from "./safety.ts";

/** Document `function f(<params>) {}` and check the whole block. */
function documents(params: string, lines: Param[], filename = "a.js") {
  const source = `function f(${params}) {}\n`;

  for (const overwrite of [false, true]) {
    const { code } = assertSafe(source, { filename, overwrite });
    assert.equal(code, `${block("f", lines)}\n${source}`);
  }
}

/** A line as the tables write it: the type first. */
type Line = [type: string, name: string, label?: string];

const any = (name: string, label?: string): Line => ["any", name, label];
const line = ([type, name, label]: Line): Param => [name, type, label];

describe("A6: parameter shapes", () => {
  for (const [title, params, lines] of [
    ["a default", "x = 1", [["number", "x", "[x=1]"]]],
    ["a string default", "a = 'b'", [["string", "a", "[a='b']"]]],
    ["a boolean default", "a = false", [["boolean", "a", "[a=false]"]]],
    ["a negative default", "a = -1.5", [["number", "a", "[a=-1.5]"]]],
    ["a bigint default", "a = 10n", [["bigint", "a", "[a=10n]"]]],
    ["an empty object default", "a = {}", [["Object", "a", "[a={}]"]]],
    ["an empty array default", "a = []", [["Array", "a", "[a=[]]"]]],
    ["a filled object default", "a = { b: 1 }", [["Object", "a", "[a]"]]],
    ["a filled array default", "a = [1]", [["Array", "a", "[a]"]]],
    ["a null default", "count = null", [any("count", "[count=null]")]],
    ["a negated default", "count = !1", [any("count", "[count]")]],
    ["a new default", "items = new Set()", [any("items", "[items]")]],
    ["a member default", "name = a.b", [any("name", "[name]")]],
    ["an undefined default keeps the guess", "count = undefined", [["number", "count", "[count=undefined]"]]],
    ["an identifier default", "isOn = other", [["boolean", "isOn", "[isOn=other]"]]],
    ["an undefined default", "a = undefined", [any("a", "[a=undefined]")]],
    ["a function default", "a = () => 1", [["Function", "a", "[a]"]]],
    ["a regular expression default", "a = /x*/", [["RegExp", "a", "[a]"]]],
    ["a template default", "a = `t`", [["string", "a", "[a]"]]],
    ["a call default", "a = g('*/')", [any("a", "[a]")]],
    ["a literal beats the name", "count = 'x'", [["string", "count", "[count='x']"]]],
    ["a default closing the comment", "a = '*/'", [["string", "a", "[a]"]]],
    ["a default with a line continuation", "a = 'x\\\ny'", [["string", "a", "[a]"]]],
    ["a default that opens a comment", "a = '/*'", [["string", "a", "[a='/*']"]]],
    ["a rest", "...r", [["...any", "r"]]],
    ["a destructured rest", "a, ...[b, c]", [any("a"), ["...any", "param1"]]],
    ["a destructured array", "[z]", [["Array", "param0"]]],
    ["a destructured array with a default", "[x, y] = []", [["Array", "param0", "[param0=[]]"]]],
    ["an empty object pattern", "{}", [["Object", "param0"]]],
    ["an empty array pattern", "[]", [["Array", "param0"]]],
    ["a destructured object", "{ y }", [["Object", "param0"], any("param0.y")]],
    [
      "an object pattern with defaults and a rest property",
      "{ a = 1, ...rest } = {}",
      [["Object", "param0", "[param0={}]"], ["number", "param0.a", "[param0.a=1]"]],
    ],
    [
      "an object pattern defaulting to a variable",
      "{ a } = opts",
      [["Object", "param0", "[param0=opts]"], any("param0.a")],
    ],
    [
      "property keys, not aliases",
      "{ count: c, 'isOk': ok, 'data-id': id, [key]: k, 0: zero }",
      [
        ["Object", "param0"],
        ["number", "param0.count"],
        ["boolean", "param0.isOk"],
      ],
    ],
    [
      "nested patterns",
      "a, { b: { c, d: [e], f: { g = '*/' } = {} }, h: [i] = [] }",
      [
        any("a"),
        ["Object", "param1"],
        ["Object", "param1.b"],
        any("param1.b.c"),
        ["Array", "param1.b.d"],
        ["Object", "param1.b.f", "[param1.b.f={}]"],
        ["string", "param1.b.f.g", "[param1.b.f.g]"],
        ["Array", "param1.h", "[param1.h=[]]"],
      ],
    ],
    [
      "every shape together",
      "{ a = 1, b: { c } }, [x], n = 5, ...rest",
      [
        ["Object", "param0"],
        ["number", "param0.a", "[param0.a=1]"],
        ["Object", "param0.b"],
        any("param0.b.c"),
        ["Array", "param1"],
        ["number", "n", "[n=5]"],
        ["...any", "rest"],
      ],
    ],
    [
      "a real parameter named like a pattern",
      "{ a }, param0",
      [["Object", "param1"], any("param1.a"), any("param0")],
    ],
    [
      "two patterns before a taken name",
      "{}, {}, param0",
      [["Object", "param1"], ["Object", "param2"], any("param0")],
    ],
    [
      "a key destructured twice",
      "{ a, a: b }",
      [["Object", "param0"], any("param0.a")],
    ],
    [
      "numeric keys",
      "{ 0: a, '1': { b } }",
      [["Object", "param0"]],
    ],
  ] satisfies [string, string, Line[]][]) {
    test(title, () => documents(params, lines.map(line)));
  }

  // After a first line, so U+2028 isn't taken for the file's line ending.
  test("a default with a line separator", () => {
    const source = "x();\nfunction f(a = '\u2028') {}\n";
    const added = block("f", [["a", "string", "[a]"]]);

    assert.equal(
      assertSafe(source, { filename: "a.js" }).code,
      `x();\n${added}\nfunction f(a = '\u2028') {}\n`
    );
  });

  test("a TS this parameter is skipped and not counted", () => {
    documents("this: Window, [a]", [["param0", "Array"]], "a.ts");
  });

  test("a TS parameter property is unwrapped", () => {
    const source = "function f(private a = 1, readonly b) {}\n";
    const expected = block("f", [
      ["a", "number", "[a=1]"],
      ["b", "any"],
    ]);

    assert.equal(
      transform(source, { filename: "a.ts" }).code,
      `${expected}\n${source}`
    );
  });
});

describe("A16: name guesses need a boundary", () => {
  const guesses = {
    any: [
      "issue", "hash", "candidate", "island", "cancel", "names", "textual",
      "listen", "summary", "ISSUE", "Issue", "numbers", "counter",
    ],
    boolean: ["is", "isOpen", "is_open", "IS_OPEN", "has$", "can2"],
    number: ["count", "count2", "number", "numberOfPages", "numId", "Num"],
    string: ["string", "strName", "strURL", "string_1", "textValue"],
    Array: ["array", "arrayOfIds", "list_", "itemsById"],
    Function: ["cb", "callbackFn", "handler2"],
  };

  for (const [type, names] of Object.entries(guesses)) {
    test(type, () => {
      const output = document(`function f(${names.join(", ")}) {}\n`);

      assert.deepEqual(
        paramTypes(output),
        Object.fromEntries(names.map((name) => [name, type]))
      );
    });
  }
});
