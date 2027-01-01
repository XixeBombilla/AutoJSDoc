import assert from "node:assert/strict";
import type * as t from "@babel/types";
import { describe, test } from "node:test";
import inferReturnType from "../src/returns.ts";
import parse from "../src/parse.ts";
import { returnType } from "./helpers.ts";
import { assertSafe } from "./safety.ts";

/** The `@returns` type of the first function in `source`, safe in both modes. */
function returned(source: string, filename = "a.js") {
  const [plain, overwritten] = [false, true].map(
    (overwrite) => assertSafe(`${source}\n`, { filename, overwrite }).code
  );
  assert.equal(overwritten, plain);
  return returnType(plain);
}

/** `[title, source, type]`. */
type Row = [string, string, string];

/** `[title, source, type]` rows. */
function gives(rows: Row[], filename?: string) {
  for (const [title, source, type] of rows) {
    test(`${title} gives ${type}`, () => {
      assert.equal(returned(source, filename), type);
    });
  }
}

/** A function that returns `expression`. */
const of = (expression: string) => `function f(x, y) { return ${expression}; }`;
const rows = (list: [string, string][]) =>
  list.map(
    ([expression, type]): Row => [expression, of(expression), type]
  );

describe("A8: operators", () => {
  gives(
    rows([
      ...["==", "!=", "===", "!==", "<", "<=", ">", ">=", "in", "instanceof"].map(
        (operator): [string, string] => [`x ${operator} y`, "boolean"]
      ),
      ["!x", "boolean"],
      ["delete x.y", "boolean"],
      ...["-", "*", "/", "%", "**", "<<", ">>", ">>>", "&", "|", "^"].map(
        (operator): [string, string] => [`x ${operator} y`, "number"]
      ),
      ["-x", "number"],
      ["+x", "number"],
      ["~x", "number"],
      ["x++", "number"],
      ["-1", "number"],
      ["-1n", "bigint"],
      ["x * 2n", "bigint"],
      ["x + 1n", "bigint"],
      ["x * (y ? 1n : 2)", "any"],
      ["typeof x", "string"],
      ["`t ${x}`", "string"],
      ["tag`t`", "any"],
      ["void x", "void"],
    ])
  );
});

describe("A8: +", () => {
  gives(
    rows([
      ["x + y", "number"],
      ["x + 1", "number"],
      ["this.a + x", "any"],
      ["x.length + 1", "any"],
      ["g() + 1", "any"],
      ["g() + h()", "any"],
      ["x + z", "any"],
      ["x + y + 1", "number"],
      ["x * y + z.a * 2", "number"],
      ["x * 2 + g() * 2", "number"],
      ["(x ? 1 : 2) + y", "number"],
      ["'a' + 'b'", "string"],
      ["x + 'b'", "string"],
      ["`a` + x", "string"],
      ["'a' + x + y", "string"],
      ["x + y + 'a' + x", "string"],
      ["typeof x + y", "string"],
      ["x + (y ? 'a' : 'b')", "string"],
      ["x + (y || '')", "any"],
      ["x + (y ? 'a' : 1)", "any"],
      ["x + [1]", "any"],
    ])
  );
  gives([
    ["a parameter guessed as string", "function f(name, x) { return x + name; }", "string"],
    ["a parameter with a string default", "function f(a = '') { return a + a; }", "string"],
    ["a redeclared string parameter", "function f(name) { { const name = 1; return name + 1; } }", "any"],
    ["golden add", "function add(a, b) { return a + b; }", "number"],
    ["a parameter guessed as number", "function f(count) { return count + 1; }", "number"],
    ["a parameter guessed as Array", "function f(items) { return items + 1; }", "any"],
    ["a parameter with an object default", "function f(a = {}) { return a + 1; }", "any"],
    ["a rest parameter", "function f(...a) { return a + 1; }", "any"],
    ["a destructured name", "function f({ a }) { return a + 1; }", "any"],
    ["a reassigned parameter", "function f(a) { a = g(); return a + 1; }", "any"],
    ["an appended parameter", "function f(a) { a += g(); return a + 1; }", "any"],
    ["paths held in variables", "function f(o) { const path = g(o); const ext = h(o); return path + ext; }", "any"],
    ["a path and a call", "function f(path, ext) { return trim(path) + ext; }", "any"],
    ["a property after a call", "function f(error) { if (error) return g(error) + line; return error.fileName + line; }", "any"],
    ["an indented string", "function f(str, indent) { const indentStr = g(indent); return indentStr + str.replace(/a/g, indentStr); }", "any"],
  ]);
  gives(
    [
      ["a parameter declared string", "function f(a: string, b) { return b + a; }", "string"],
      ["parameters declared number", "function f(a: number, b: number) { return a + b; }", "number"],
      ["a parameter declared otherwise", "function f(a: Path, b) { return a + b; }", "any"],
    ],
    "a.ts"
  );
});

describe("T9b: a string guessed from a name", () => {
  gives([
    ["a reassigned name", "function f(name) { name = name.length; return name + 1; }", "any"],
    ["a conditional", "function f(name, ok) { return ok ? name : 'none'; }", "any"],
    ["a logical expression", "function f(name) { return name || null; }", "any"],
    ["a sequence", "function f(x, message) { return (x, message); }", "any"],
    ["a sum inside a conditional", "function f(name, x) { return x ? name + x : ''; }", "string"],
    ["a conditional as an operand", "function f(name, x) { return x + (x ? name : 'a'); }", "any"],
    ["an updated name", "function f(name) { name++; return name + x; }", "any"],
  ]);
});

describe("T9b: writes anywhere in the function", () => {
  gives([
    ["a for-in target", "function f(key, o) { for (key in o) return key + 1; }", "any"],
    ["a for-of target", "function f(a, o) { for ([a] of o) g(); return a + 1; }", "any"],
    ["a write in a nested function", "function f(a) { g(() => { a = 'x'; }); return a + 1; }", "any"],
    ["a write in a method", "function f(a) { g({ m() { a += 'x'; } }); return a + 1; }", "any"],
    ["a name written in a nested function", "function f(name) { g(function () { name = 1; }); return name + x; }", "any"],
    ["a name with a default that shows no type", "function f(name = null) { return name + 1; }", "any"],
    ["a name with a call default", "function f(a = g()) { return a + 1; }", "any"],
  ]);
});

describe("T9b: new on a module-level variable", () => {
  const made = (before: string) => `${before}\nfunction f() { return new Impl(); }`;
  /** The type of `f`, the last function, whatever stands before it. */
  const type = (source: string) => {
    const { code } = assertSafe(`${source}\n`, { filename: "a.ts" });
    return [...code.matchAll(/@returns \{([^}]*)\}/g)].at(-1)![1];
  };

  for (const [before, expected] of [
    ["const Impl = pick();", "any"],
    ["let Impl;", "any"],
    ["export var Impl = window.Impl;", "any"],
    ["if (x) { var Impl = a; }", "any"],
    ["const { Impl } = registry;", "any"],
    ["const Impl = class {};", "Impl"],
    ["const Impl = function () {};", "Impl"],
    ["class Impl {}", "Impl"],
    ["function Impl() {}", "Impl"],
    ["import Impl from 'a';", "Impl"],
    ["const Impl = require('a');", "Impl"],
    ["const { Impl } = require('a');", "Impl"],
    ["const Impl = require('a').Impl;", "Impl"],
    ["function g() { const Impl = 1; }", "Impl"],
  ]) {
    test(`${before} gives ${expected}`, () => {
      assert.equal(type(made(before)), expected);
    });
  }

  test("a member of a variable is any too", () => {
    assert.equal(type("const ns = pick();\nfunction f() { return new ns.Impl(); }"), "any");
  });
});

describe("T9b: arrows and methods", () => {
  test("follow the same rules", () => {
    const source = [
      "const Impl = pick();",
      "const a = (name, ok) => (ok ? name : 'none');",
      "const b = (key) => { g(() => { key = 'x'; }); return key + 1; };",
      "const o = { m() { return new Impl(); } };",
      "class C { m(name = null, { 0: z }, param1) { return name + 1; } }",
      "",
    ].join("\n");

    const { code } = assertSafe(source, { filename: "a.js", allFunctions: true });

    assert.deepEqual(
      [...code.matchAll(/@returns \{([^}]*)\}/g)].map((match) => match[1]),
      ["any", "any", "any", "any"]
    );
    assert.doesNotMatch(code, /\.0 /);
    assert.match(code, /@param \{Object\} param2 /);
    assert.match(code, /@param \{any\} \[name=null\] - name of the m /);
  });
});

describe("A8: other values", () => {
  gives(
    rows([
      ["null", "null"],
      ["/r/", "RegExp"],
      ["undefined", "void"],
      ["NaN", "number"],
      ["g()", "any"],
      ["x.y()", "any"],
      ["x?.y()", "any"],
      ["x", "any"],
      ["x.y", "any"],
      ["this", "any"],
      ["x = 1", "any"],
      ["(x, 1)", "number"],
      ["new Date()", "Date"],
      ["new a.b.Thing()", "a.b.Thing"],
      ["new Promise(g)", "Promise"],
      ["new x()", "any"],
      ["new X.y()", "any"],
      ["new this.Thing()", "any"],
      ["new (g())()", "any"],
      ["new Proxy(x, y)", "any"],
      ["new Object(x)", "any"],
      ["x ? 1 : 2", "number"],
      ["x ? 1 : 's'", "number | string"],
      ["x ? [] : null", "Array | null"],
      ["x ? 1 : y", "any"],
      ["x === 1 || y === 2", "boolean"],
      ["x > 0 && 'yes'", "boolean | string"],
      ["x ?? 1", "any"],
    ])
  );
  gives([
    ["a constructor parameter", "function f(Type) { return new Type(); }", "any"],
    ["a constructor held in a variable", "function f() { const C = g(); return new C(); }", "any"],
    ["a class declared inside", "function f() { class A {} return new A(); }", "A"],
  ]);
  gives(
    [
      ["as const", "function f() { return 'a' as const; }", "string"],
      ["satisfies", "function f() { return {} satisfies T; }", "Object"],
      ["a cast", "function f() { return {} as T; }", "any"],
      ["a non-null assertion", "function f() { return g()!; }", "any"],
    ],
    "a.ts"
  );
});

describe("A8: every return is read", () => {
  gives([
    ["if", "function f(x) { if (x) { return 1; } }", "number"],
    ["else", "function f(x) { if (x) g(); else return 1; }", "number"],
    ["switch", "function f(x) { switch (x) { case 1: return 's'; default: return 2; } }", "string | number"],
    ["try", "function f() { try { return 1; } catch { return null; } finally { g(); } }", "number | null"],
    ["loops", "function f(x) { for (;;) return 1; while (x) return true; do return 's'; while (x); for (const a of x) return 2n; for (const a in x) return []; }", "number | boolean | string | bigint | Array"],
    ["a label", "function f() { a: { return 1; } }", "number"],
    ["the same type twice", "function f(x) { if (x) return 1; return 2; }", "number"],
    ["any among them", "function f(x) { if (x) return 1; return x; }", "any"],
    ["a bare return next to a value", "function f(x) { if (x) return; return 1; }", "number | undefined"],
    ["a value before a bare return", "function f(x) { if (x) return 1; return; }", "number | undefined"],
    ["undefined next to a value", "function f(x) { if (x) return undefined; return 1; }", "undefined | number"],
    ["only bare returns", "function f(x) { if (x) return; return; }", "void"],
    ["no return", "function f() { g(); }", "void"],
    [
      "returns only inside nested functions and classes",
      "function f() { function g() { return 1; } const a = () => { return 2; }; const b = function () { return 3; }; const o = { m() { return 4; }, get n() { return 5; } }; class C { m() { return 6; } #p() { return 7; } static { } } }",
      "void",
    ],
  ]);
});

describe("A8: async and generators", () => {
  gives([
    ["async", "async function f() { return 1; }", "Promise<number>"],
    ["async without return", "async function f() {}", "Promise<void>"],
    ["async with a union", "async function f(x) { if (x) return 1; return; }", "Promise<number | undefined>"],
    ["async with await", "async function f() { return await g(); }", "Promise<any>"],
    ["async returning a promise", "async function f() { return new Promise(g); }", "Promise<any>"],
    ["async returning another promise", "async function f(x) { return x ? new x.Promise(g) : 1; }", "Promise<any>"],
    ["a generator", "function* f() { yield 1; }", "Generator"],
    ["a generator with a return", "function* f() { return 1; }", "Generator"],
    ["an async generator", "async function* f() { yield 1; }", "AsyncGenerator"],
  ]);
  gives(
    [
      ["a declared Promise", "async function f(): Promise<number> { return 1; }", "Promise<number>"],
      ["a declared type over the body", "function f(): string { return 1; }", "string"],
    ],
    "a.ts"
  );
});

describe("A8: size and reuse", () => {
  // Deeper than Babel itself can parse, so the trees are built by hand.
  const literal = { type: "StringLiteral" };
  const x = { type: "Identifier", name: "x" };
  for (const [title, expression, type] of [
    [
      "a long + chain",
      Array.from({ length: 100_000 }).reduce(
        (left) => ({ type: "BinaryExpression", operator: "+", left, right: x }),
        literal
      ),
      "string",
    ],
    [
      "a long conditional chain",
      Array.from({ length: 10_000 }).reduce(
        (alternate) => ({
          type: "ConditionalExpression",
          consequent: literal,
          alternate,
        }),
        literal
      ),
      "string",
    ],
  ]) {
    test(`${String(title)} does not overflow the stack`, () => {
      const func = { params: [], body: expression } as unknown as t.Function;

      assert.equal(inferReturnType(func, []), type);
    });
  }

  test("the expression body of an arrow function is its return", () => {
    for (const [source, type] of [
      ["(x) => x > 1", "boolean"],
      ["async () => 1", "Promise<number>"],
      ["() => {}", "void"],
    ]) {
      const [{ expression }] = parse(source, "a.js").program
        .body as t.ExpressionStatement[];
      assert.equal(inferReturnType(expression as t.Function, []), type);
    }
  });
});
