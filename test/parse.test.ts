import assert from "node:assert/strict";
import type { ParserOptions } from "@babel/parser";
import { describe, test } from "node:test";
import { block, documentedNames, returnType } from "./helpers.ts";
import parse, { assertStillParses, babel } from "../src/parse.ts";
import transform from "../src/transform.ts";
import { assertSafe } from "./safety.ts";

const FN = "function probe() {}\n";

describe("syntax that must parse", () => {
  for (const [title, name, source] of [
    ["optional chaining", "a.js", "a?.b?.();"],
    ["nullish coalescing", "a.js", "a ?? b;"],
    ["class fields", "a.js", "class A { x = 1; static y; }"],
    ["#private in JS", "a.js", "class A { #x = 1; h(o) { return #x in o; } }"],
    ["#private in TS", "a.ts", "class A { #x = 1; }"],
    ["a shebang", "a.js", "#!/usr/bin/env node\n"],
    ["a shebang after a BOM", "a.js", "\uFEFF#!/usr/bin/env node\n"],
    ["a top-level return", "a.js", "if (x) return;"],
    ["a top-level await", "a.js", "await x;"],
    ["a top-level await in a module", "a.mjs", "await x;"],
    ["await as a name", "a.cjs", "var await = 1; await;"],
    ["super outside a method", "a.js", "super.x;"],
    ["new.target outside a function", "a.js", "new.target;"],
    ["JSX in .js", "a.js", "const x = <a/>;"],
    ["types in .tsx", "a.tsx", "const x = (a: string) => <a/>;"],
    ["types in .mts", "a.mts", "const x: number = 1;"],
    ["types in .cts", "a.cts", "const x: number = 1;"],
    ["a <T>x cast", "a.ts", "const x = <string>y;"],
    ["decorators before export", "a.ts", "@dec export class A {}"],
    ["decorators after export", "a.ts", "export @dec class A {}"],
    ["decorators in JS", "a.js", "export @dec() class A { @d m() {} }"],
    ["parameter decorators", "a.ts", "class A { m(@p x: string) {} }"],
    ["accessor fields", "a.ts", "class A { @d accessor x = 1; }"],
    ["using", "a.ts", "{ using x = y; }"],
    ["a declaration file", "a.d.ts", "export declare const x: number;\n"],
    ["an indexed decorator", "a.ts", "@a[0] class A {}"],
    ["a chained decorator", "a.js", "@a.b().c() class A {}"],
  ]) {
    test(title, () => {
      const text = `${source}\n${FN}`;
      const result = assertSafe(text, { filename: name });

      assert.deepEqual(parse(text.replace("\uFEFF", ""), name).errors, []);

      assert.deepEqual(documentedNames(result.code), ["probe"]);
    });
  }

  // Errors Babel recovers from. Sloppy octals are legal in a script, but
  // Babel's "unambiguous" reading reports them.
  for (const [title, name, source] of [
    ["sloppy-mode octals", "a.js", "var x = 010, y = '\\01';"],
    ["both decorator styles", "a.ts", "export @d class A { m(@p x) {} }"],
  ]) {
    test(`${title} are recovered from`, () => {
      const result = assertSafe(`${source}\n${FN}`, { filename: name });

      assert.deepEqual(documentedNames(result.code), ["probe"]);
    });
  }

  test("a failure reports how far the parser got", () => {
    // The first decorators plugin already gives up at the `[`.
    const source = "@a[0] class A {}\nfunction (\n";

    assert.throws(() => parse(source, "a.js"), (error) => (error as { pos: number }).pos > 20);
  });

  test("types are rejected in a .js file", () => {
    assert.throws(() => parse("const x: number = 1;", "a.js"), SyntaxError);
  });

  for (const name of ["a.js", "a.ts"]) {
    test(`broken code in ${name} is rejected`, () => {
      assert.throws(() => parse("function (\n", name), SyntaxError);
      assert.throws(() => parse("function a( {", name), SyntaxError);
    });
  }
});

describe("the check before output is returned", () => {
  test("accepts code with the errors the source already had", () => {
    const ast = parse("let a; let a;", "a.js");

    assert.doesNotThrow(() => assertStillParses(ast, "let a; let a;", "a.js"));
  });

  test("rejects output that parses worse than the source", () => {
    const ast = parse("let a;", "a.js");

    for (const broken of ["let a; let a;", "let a; /*"]) {
      assert.throws(
        () => assertStillParses(ast, broken, "a.js"),
        /would break/
      );
    }
  });
});

describe("transform", () => {
  test("refuses output that no longer parses", (t) => {
    const original = babel.parse;
    // Stands in for a bug in the editing: the edited code fails to parse.
    t.mock.method(babel, "parse", (code: string, options?: ParserOptions) => {
      if (code.includes("Automatically generated")) throw new SyntaxError("x");
      return original(code, options);
    });

    assert.throws(
      () => transform(FN, { filename: "a.js" }),
      /would break a\.js/
    );
  });
});

describe("literal returns in JavaScript and TypeScript", () => {
  for (const [literal, type] of [
    ["1", "number"],
    ["'s'", "string"],
    ["false", "boolean"],
    ["null", "null"],
    ["/r/", "RegExp"],
    ["1n", "bigint"],
    ["`t`", "string"],
  ]) {
    test(`${literal} gives ${type}`, () => {
      for (const filename of ["a.js", "a.ts"]) {
        const source = `function a() { return ${literal}; }\n`;

        const { code } = assertSafe(source, { filename });

        assert.equal(returnType(code), type);
        assert.equal(code, `${block("a", [], type)}\n${source}`);
      }
    });
  }
});
