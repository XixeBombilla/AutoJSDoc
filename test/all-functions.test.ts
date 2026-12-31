// `--all-functions`: the flag table of PLAN.md, row by row.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { block, document, documentedNames, runCli } from "./helpers.ts";
import { assertSafe } from "./safety.ts";

/** Document with the flag, checking safety with and without -o. */
function all(source: string, name = "a.js") {
  const [plain, overwritten] = [false, true].map(
    (overwrite) =>
      assertSafe(source, { filename: name, overwrite, allFunctions: true }).code
  );
  assert.equal(overwritten, plain);
  return plain;
}

const byDefault = (source: string, name = "a.js") =>
  assertSafe(source, { filename: name }).code;

/** A block with no parameters, indented. */
const at = (indent: string, name: string, returns?: string) =>
  block(name, [], returns).replace(/\n/g, `\n${indent}`);

describe("rows that are documented only with the flag", () => {
  for (const [title, source, names, name = "a.js"] of [
    ["an arrow in a const", "const f = () => 1;\n", ["f"]],
    ["a function expression in a let", "let f = function () {};\n", ["f"]],
    ["its own name wins", "const f = function g() {};\n", ["g"]],
    ["var", "var f = async () => {};\n", ["f"]],
    ["an exported arrow", "export const f = () => 1;\n", ["f"]],
    ["assignment to a name", "f = () => 1;\n", ["f"]],
    ["a member", "exports.x = () => 1;\n", ["x"]],
    ["module.exports", "module.exports = function () {};\n", ["anonymousFunction"]],
    ["module.exports with an arrow", "module.exports = async () => 1;\n", ["anonymousFunction"]],
    ["module.exports with its own name", "module.exports = function go() {};\n", ["go"]],
    ["a member of module.exports", "module.exports.go = () => 1;\n", ["go"]],
    ["a prototype", "A.prototype.b = function () {};\n", ["b"]],
    ["a computed member", "a['b'] = () => 1;\n", ["anonymousFunction"]],
    ["a private member", "class A { #x; m() {} n() { this.#x = () => 1; } }\n", ["m", "n", "#x"]],
    ["export default arrow", "export default () => 1;\n", ["anonymousFunction"]],
    ["export default in parentheses", "export default (function g() {});\n", ["g"]],
    ["parentheses", "const f = (() => 1);\n", ["f"]],
    ["as and satisfies", "const f = ((() => 1) as F) satisfies G;\n", ["f"], "a.ts"],
    ["an object method", "const o = {\n  m() {},\n};\n", ["m"]],
    ["a property holding a function", "const o = { m: () => 1, n: function () {} };\n", ["m", "n"]],
    ["a string key", "const o = { 'a': () => 1, 'b c': () => 1 };\n", ["a", "anonymousFunction"]],
    ["computed keys", "const o = { [k]() {}, [l]: () => 1 };\n", ["anonymousFunction", "anonymousFunction"]],
    ["an object passed to a call", "f({ m() {} });\n", ["m"]],
    ["an object in a JSX attribute", "x = <a b={{ m: () => 1 }} onClick={() => 1} />;\n", ["m"], "a.jsx"],
    ["class methods", "class A {\n  static a() {}\n  async b() {}\n  *c() {}\n  #d() {}\n}\n", ["a", "b", "c", "#d"]],
    ["class fields", "class A { x = () => 1; static #y = async function () {}; accessor z = () => 1 }\n", ["x", "#y", "z"]],
    ["a class expression", "const A = class { m() {} };\n", ["m"]],
    ["TS modifiers", "class A {\n  public static async a() {}\n  private readonly b = () => 1;\n  protected override c() {}\n}\n", ["a", "b", "c"], "a.ts"],
    ["a nested declaration", "function a() { function b() { function c() {} } }\n", ["a", "b", "c"]],
    ["nested functions of every kind", "function a() { const b = () => { return { c() {} }; }; }\n", ["a", "b", "c"]],
    ["a static block", "class A { static { const f = () => 1; function g() {} } }\n", ["f", "g"]],
    ["inside a callback", "run(() => { const f = () => 1; });\n", ["f"]],
    ["a single statement", "if (x) a.b = () => 1;\nelse label: c = () => 2;\n", ["b", "c"]],
    ["a switch case", "switch (x) { case 1: const f = () => 1; }\n", ["f"]],
  ] satisfies [string, string, string[], string?][]) {
    test(title, () => {
      assert.deepEqual(documentedNames(all(source, name)), names);
    });

    test(`${title}: nothing without the flag`, () => {
      const nested = [...source.matchAll(/function [a-z]\(/g)].length;
      if (nested === 0) assert.equal(byDefault(source, name), source);
    });
  }
});

describe("rows that stay undocumented", () => {
  for (const [title, source, name = "a.js"] of [
    ["a callback", "a.map((x) => x);\non('x', function f() {});\n"],
    ["an IIFE", "(function () {})();\n(() => 1)();\n"],
    ["a returned function", "y(() => { return () => 2; });\n"],
    ["a default value", "a.b(function (c = () => 1) {});\n"],
    ["a wrapped function", "const f = useCallback(() => 1, []);\nexport default memo(() => 1);\n"],
    ["two declarators", "const a = () => 1, b = () => 2;\n"],
    ["a chained assignment", "a = b = () => 1;\n"],
    ["a compound assignment", "a ||= () => 1;\n"],
    ["a destructuring", "const { a = () => 1 } = b;\n[c = () => 2] = d;\n"],
    ["a for head", "for (let f = () => 1; ; ) {}\n"],
    ["a conditional", "const f = x ? () => 1 : () => 2;\n"],
    ["a shorthand property", "x({ a, ...b });\n"],
    ["signatures without a body", "declare function d(): void;\ninterface I { m(): void; p: () => void }\ntype T = { m(): void };\ndeclare class C { m(): void; x: () => void }\nabstract class B { abstract m(): void; declare y: () => void }\n", "a.ts"],
  ]) {
    test(title, () => {
      assert.equal(all(source, name), source);
    });
  }

  test("overloads: only the implementation", () => {
    const source = "class A {\n  m(a: string): void;\n  m(a: any) {}\n}\n";
    const added = block("m", [["a", "any"]]).replace(/\n/g, "\n  ");

    assert.equal(
      all(source, "a.ts"),
      `class A {\n  m(a: string): void;\n  ${added}\n  m(a: any) {}\n}\n`
    );
  });
});

describe("where the block goes", () => {
  for (const [title, source, expected, name = "a.js"] of [
    [
      "above export const",
      "export const f = () => {};\n",
      `${block("f")}\nexport const f = () => {};\n`,
    ],
    [
      "above export default",
      "export default () => {};\n",
      `${block("anonymousFunction")}\nexport default () => {};\n`,
    ],
    [
      "above static",
      "class A {\n  static m() {}\n}\n",
      `class A {\n  ${at("  ", "m")}\n  static m() {}\n}\n`,
    ],
    [
      "above a method's decorators",
      "class A {\n  @d()\n  @e\n  async m() {}\n}\n",
      `class A {\n  ${at("  ", "m", "Promise<void>")}\n  @d()\n  @e\n  async m() {}\n}\n`,
      "a.ts",
    ],
    [
      "above a field's decorators",
      "class A {\n  @d x = () => {};\n}\n",
      `class A {\n  ${at("  ", "x")}\n  @d x = () => {};\n}\n`,
      "a.ts",
    ],
    [
      "above a directive",
      "const o = {\n  // @ts-ignore\n  m() {},\n};\n",
      `const o = {\n  ${at("  ", "m")}\n  // @ts-ignore\n  m() {},\n};\n`,
      "a.ts",
    ],
    [
      "above a directive on the line of the brace",
      "const o = { // eslint-disable-next-line\n  m() {},\n};\n",
      `const o = { ${block("m")}\n// eslint-disable-next-line\n  m() {},\n};\n`,
    ],
  ]) {
    test(title, () => {
      const output = all(source, name);
      if (title.endsWith("brace")) assert.match(output, /\*\/\n\/\/ eslint/);
      else assert.equal(output, expected);
    });
  }

  test("two methods on one line give valid code", () => {
    assert.equal(
      all("const o = { a() {}, b() {} };\n"),
      `const o = { ${block("a")}\na() {}, ${block("b")}\nb() {} };\n`
    );
  });
});

describe("what each kind of block says", () => {
  test("a getter has no @param, a setter and a constructor no @returns", () => {
    const source = `class A {
  constructor(name) {}
  get size() { return 1; }
  set size(count) {}
}
`;
    const output = all(source);
    const [constructor, getter, setter] = output.match(/\/\*\*[\s\S]*?\*\//g)!;

    assert.match(constructor, /constructor - [\s\S]*@param \{string\} name /);
    assert.doesNotMatch(constructor, /@returns/);
    assert.match(getter, /@returns \{number\}/);
    assert.doesNotMatch(getter, /@param/);
    assert.match(setter, /@param \{number\} count /);
    assert.doesNotMatch(setter, /@returns/);
  });

  test("object getters and setters too", () => {
    const output = all("x = { get a() { return ''; }, set a(v) {} };\n");

    assert.equal(output.match(/@returns/g)!.length, 1);
    assert.equal(output.match(/@param/g)!.length, 1);
  });

  test("a constructor without parameters", () => {
    assert.match(
      all("class A { constructor() {} }\n"),
      /description\.\n \*\/\nconstructor/
    );
  });

  test("an object's `constructor` is an ordinary method", () => {
    assert.match(all("x = { constructor() {} };\n"), /@returns \{void\}/);
  });

  for (const [title, source, type] of [
    ["an expression", "const f = () => 1;\n", "number"],
    ["a comparison", "const f = (a) => a > 1;\n", "boolean"],
    ["an object", "const f = () => ({});\n", "Object"],
    ["a call", "const f = () => g();\n", "any"],
    ["an async expression", "const f = async () => 'a';\n", "Promise<string>"],
    ["a returned function", "const f = () => () => 1;\n", "Function"],
  ]) {
    test(`an arrow returning ${title} infers ${type}`, () => {
      assert.ok(all(source).includes(`@returns {${type}}`));
    });
  }

  test("declared types are read from the function", () => {
    const source =
      "class A {\n  constructor(private a?: Date) {}\n  m = <T,>(b: T, ...c: (T | A)[]): T => b;\n  get x(): string { return ''; }\n}\n";
    const output = all(source, "a.ts");

    assert.match(output, /\{Date\} \[a\]/);
    assert.match(output, /\{T\} b /);
    assert.match(output, /\{\.\.\.\(T \| A\)\} c /);
    assert.match(output, /@returns \{T\}/);
    assert.match(output, /@returns \{string\}/);
  });
});

describe("existing docs", () => {
  const DOC = "/** Mine. */";
  for (const [title, source, name = "a.js"] of [
    ["above a const", `${DOC}\nconst f = () => {};\n`],
    ["above export", `${DOC}\nexport const f = () => {};\n`],
    ["above an assignment", `${DOC}\nexports.f = () => {};\n`],
    ["above a method", `class A {\n  ${DOC}\n  m() {}\n}\n`],
    ["on a method's line", `x = { ${DOC} m() {} };\n`],
    ["above a property", `x = {\n  ${DOC}\n  m: () => 1,\n};\n`],
    ["above decorators", `class A {\n  ${DOC}\n  @d\n  m() {}\n}\n`, "a.ts"],
  ]) {
    test(`${title}: kept without -o, replaced with it`, () => {
      const options = { filename: name, allFunctions: true };
      assert.equal(assertSafe(source, options).code, source);

      const result = assertSafe(source, {
        ...options,
        overwrite: true,
        replaces: [DOC],
      });
      assert.equal(result.replaced, 1);
      assert.doesNotMatch(result.code, /Mine/);
    });
  }

  for (const [title, source] of [
    ["inside a const", `const f = ${DOC} () => {};\n`],
    ["after static", `class A { static ${DOC} m() {} }\n`],
    ["between decorator and method", `class A { @d ${DOC} m() {} }\n`],
    ["inside export default", `export default ${DOC} () => {};\n`],
    ["after async", `const f = async ${DOC} () => {};\n`],
  ]) {
    test(`${title}: kept without -o, moved up with it`, () => {
      const options = { filename: "a.ts", allFunctions: true };
      assert.equal(assertSafe(source, options).code, source);

      const result = assertSafe(source, {
        ...options,
        overwrite: true,
        moves: [0],
      });
      assert.equal(result.replaced, 1);
      assert.doesNotMatch(result.code, /Mine/);
    });
  }

  for (const [title, source] of [
    ["a type annotation", `const f: { ${DOC} a: A } = () => 1;\n`],
    ["a decorator's argument", `class A { @d({ ${DOC} a: 1 }) m() {} }\n`],
    ["a computed key", `x = { [${DOC} k]: () => 1 };\n`],
    ["a computed method key", `x = { [ ${DOC} k]() {} };\n`],
  ]) {
    test(`a comment in ${title} is not the function's`, () => {
      const result = assertSafe(source, {
        filename: "a.ts",
        allFunctions: true,
        overwrite: true,
      });
      assert.equal(result.added, 1);
      assert.ok(result.code.includes(DOC));
    });
  }

  for (const [title, source] of [
    ["a variable", "const f = /** @type {F} */ ((a) => a);\n"],
    ["a property", "x = { m: /** @satisfies {F} */ ((a) => a) };\n"],
    ["export default", "export default /** @type {F} */ (() => 1);\n"],
  ]) {
    test(`a type cast on ${title} is left alone`, () => {
      assert.equal(all(source), source);
    });
  }
});

describe("comments in the way of code", () => {
  for (const source of [
    "function f() {\n  return /** a */ { m() {} };\n}\n",
    "const f = () => {\n  return /** a */ () => 1;\n};\n",
    "x = async /** a */ (b) => b;\n",
    "x = /** a */\n(b) => b;\n",
    "class A { a = 1\n  b = () => 1;\n  ['c']() {}\n  static\n  d() {} }\n",
    "let a\na\n;[b].c = () => 1\nd.e = () => 2\n",
  ]) {
    test(`the code means the same: ${JSON.stringify(source)}`, () => {
      for (const overwrite of [false, true]) {
        assertSafe(source, {
          filename: "a.js",
          allFunctions: true,
          overwrite,
          replaces: null,
          moves: overwrite && /x = (async )?\/\*\*/.test(source) ? [0] : [],
        });
      }
    });
  }
});

test("-o keeps the block of a function in a default value", () => {
  const source = "function a(x = { a() {} }) {}\n";
  const options = { filename: "a.js", allFunctions: true };
  const once = assertSafe(source, options);
  assert.equal(once.added, 2);

  const twice = assertSafe(once.code, {
    ...options,
    overwrite: true,
    replaces: null,
  });
  assert.equal(twice.code, once.code);
});

describe("the --all-functions option", () => {
  const SOURCE = "const f = () => 1;\n";

  test("documents arrows through the CLI", () => {
    const output = document(SOURCE, { args: ["--all-functions"] });

    assert.equal(output, `${block("f", [], "number")}\n${SOURCE}`);
  });

  test("has no short form, and --all is not taken for it", () => {
    for (const args of [["-a"], ["--all"]]) {
      const result = runCli(SOURCE, { args });

      assert.equal(result.status, 1);
      assert.equal(result.output, SOURCE);
    }
  });
});

describe("-o leaves a block that types its function", () => {
  for (const tag of ["type {F}", "satisfies {F}", "overload"]) {
    const inline = `/** @${tag} */`;
    const lines = `/**\n * Mine.\n * @${tag}\n */`;

    for (const [title, source] of [
      ["a declaration", `${inline}\nfunction f(a) {}\n`],
      ["a declaration, on a later line", `${lines}\nfunction f(a) {}\n`],
      ["an export", `${inline}\nexport function f(a) {}\n`],
      ["after export", `export ${inline} function f(a) {}\n`],
      ["after async", `async ${inline} function f(a) {}\n`],
      ["an arrow", `${inline}\nconst f = (a) => a;\n`],
      ["an inline arrow", `const f = ${inline} (a) => a;\n`],
      ["a method", `class A {\n  ${inline}\n  m(a) {}\n}\n`],
    ]) {
      test(`@${tag}: ${title}`, () => {
        for (const allFunctions of [false, true]) {
          for (const overwrite of [false, true]) {
            const options = { filename: "a.js", allFunctions, overwrite };
            assert.equal(assertSafe(source, options).code, source);
          }
        }
      });
    }
  }

  for (const [title, doc] of [
    ["a tag in the prose", "/** Returns the @type of a. */"],
    ["a longer tag", "/** @typeParam T */"],
  ]) {
    test(`but replaces one with ${title}`, () => {
      const result = assertSafe(`${doc}\nfunction f(a) {}\n`, {
        filename: "a.js",
        overwrite: true,
        replaces: [doc],
      });

      assert.equal(result.replaced, 1);
    });
  }
});
