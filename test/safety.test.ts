import type * as t from "@babel/types";
import { parse } from "@babel/parser";
import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, test } from "node:test";
import { fixtures, flagFixtures } from "./fixtures.ts";
import { block } from "./helpers.ts";
import { assertWellFormed } from "./safety-types.ts";
import { assertSafe, compareBlocks, type CompareOptions } from "./safety.ts";

describe("safety check on every fixture", () => {
  /** Run `source` as written, with CRLF endings and with a BOM, in both modes. */
  function inEveryForm(
    source: string,
    replaces: string[],
    options: CompareOptions & { filename: string }
  ) {
    const crlf = source.replace(/(?<!\r)\n/g, "\r\n");

    for (const variant of [source, crlf, `\uFEFF${source}`]) {
      for (const overwrite of [false, true]) {
        const { code } = assertSafe(variant, {
          ...options,
          overwrite,
          replaces:
            variant === crlf
              ? replaces.map((comment) =>
                  comment.replace(/(?<!\r)\n/g, "\r\n")
                )
              : replaces,
        });

        assert.equal(code.startsWith("\uFEFF"), variant.startsWith("\uFEFF"));
        if (variant === crlf && !/(?<!\r)\n/.test(crlf)) {
          assert.doesNotMatch(code, /(?<!\r)\n/, "an LF was added");
        }
      }
    }
  }

  for (const [title, filename, source, replaces = [], taken] of fixtures) {
    test(title, () => {
      for (const allFunctions of [false, true]) {
        inEveryForm(source, replaces, { ...taken, filename, allFunctions });
      }
    });
  }

  for (const [title, filename, source, replaces = []] of flagFixtures) {
    test(`--all-functions: ${title}`, () => {
      inEveryForm(source, [], { filename });
      inEveryForm(source, replaces, { filename, allFunctions: true });
    });
  }

  for (const name of ["example.js", "example.ts"]) {
    test(`examples/${name}`, () => {
      const source = fs.readFileSync(
        new URL(`../examples/${name}`, import.meta.url),
        "utf8"
      );

      for (const overwrite of [false, true]) {
        const replaces = source.match(/\/\*\*[\s\S]*?\*\//g);
        assert.equal(
          assertSafe(source, { filename: name, overwrite, replaces }).code,
          source
        );
      }
    });
  }
});

/** `[title, source, damaged output, options]`. */
type Damage = [string, string, string, CompareOptions?];

describe("the safety check itself fails on damage", () => {
  const B = block("a");
  const HAND = "/** Mine. */";
  const O = { overwrite: true };

  for (const type of [
    "Banana",
    "any | string",
    "string | string",
    "Promise<Banana>",
    "Promise<Promise<void>>",
    "string | ",
  ]) {
    test(`a return type of ${type}`, () => {
      const source = "function a() {}\n";
      const output = `${block("a", [], type)}\n${source}`;

      assert.throws(() => compareBlocks(source, output), /another shape/);
    });
  }

  test("but accepts a declared leftover being taken out", () => {
    compareBlocks(
      `export ${B}\nfunction a() {}\n`,
      `${B}\nexport function a() {}\n`,
      { ...O, removes: [0] }
    );
  });

  for (const [title, source, output, options] of [
    [
      "removing a hand-written comment, even when declared",
      `function ${HAND} a() {}\n`,
      `${B}\nfunction a() {}\n`,
      { ...O, removes: [0] },
    ],
    [
      "removing generated text someone added to",
      `function ${B.replace("description.", "description. Mine.")} a() {}\n`,
      `${B}\nfunction a() {}\n`,
      { ...O, removes: [0] },
    ],
    [
      "removing a leftover without -o",
      `export ${B}\nfunction a() {}\n`,
      "export function a() {}\n",
      { removes: [0] },
    ],
    [
      "removing an undeclared leftover",
      `export ${B}\nfunction a() {}\n`,
      `${B}\nexport function a() {}\n`,
      O,
    ],
    [
      "leaving a declared leftover",
      `function ${B} a() {}\n`,
      `${B}\nfunction ${B} a() {}\n`,
      { ...O, removes: [0] },
    ],
    [
      "moving a block that was not after export",
      `${HAND}\nfunction a() {}\n`,
      `${B}\nfunction a() {}\n`,
      { ...O, moves: [0] },
    ],
    [
      "losing code with a leftover",
      `export ${B}\nfunction a() {}\n`,
      `${B}\nfunction a() {}\n`,
      { ...O, removes: [0] },
    ],
    [
      "a block left between a directive and a function that had a leftover",
      `// @ts-ignore\nfunction ${B} a(x) {}\n`,
      `// @ts-ignore\n${B}\nfunction a(x) {}\n`,
      { ...O, removes: [0] },
    ],
    [
      "joining a comment's line to the one a leftover was on",
      `foo();\nexport ${B}\n// c\nfunction a() {}\n`,
      `foo();\n${B}\nexport // c\nfunction a() {}\n`,
      { ...O, moves: [0] },
    ],
    [
      "a new block after async",
      "async function a() {}\n",
      `async ${B}\nfunction a() {}\n`,
      {},
    ],
    [
      "a new block after export",
      "export function a() {}\n",
      `export ${B}\nfunction a() {}\n`,
      {},
    ],
  ] satisfies Damage[]) {
    test(title, () => {
      assert.throws(
        () => compareBlocks(source, output, options),
        assert.AssertionError
      );
    });
  }

  const PARAMS = block("a", [
    ["x", "number", "[x=1]"],
    ["param1.y", "...any"],
  ]);

  test("but accepts every kind of parameter line", () => {
    const source = "function a() {}\n";

    compareBlocks(source, `${PARAMS}\n${source}`);
  });

  for (const [title, from, to] of [
    ["an added line", " * @returns", " * Mine.\n * @returns"],
    ["an unknown type", "{number}", "{Mine}"],
    ["a name that differs from its description", "[x=1]", "[y=1]"],
    ["a default that is not simple", "[x=1]", "[x=f()]"],
    ["an unclosed default", "[x=1]", "[x='1]"],
    ["an undefined name", "param1.y - param1.y", "undefined - undefined"],
    ["another function's parameter", "of the a function", "of the b function"],
  ]) {
    test(`a new block with ${title}`, () => {
      const source = "function a() {}\n";
      const damaged = PARAMS.replace(from, to);
      assert.notEqual(damaged, PARAMS);

      assert.throws(
        () => compareBlocks(source, `${damaged}\n${source}`),
        assert.AssertionError
      );
    });
  }

  test("but accepts U+2028 endings", () => {
    const added = B.replaceAll("\n", "\u2028");
    const source = "function a() {}\u2028";

    assert.equal(
      compareBlocks(source, `${added}\u2028${source}`).inserted,
      1
    );
  });

  test("and accepts a correctly indented mid-line block", () => {
    const indented = B.replace(/\n(?=.)/g, "\n  ");

    compareBlocks(
      "  x(); function a() {}\n",
      `  x(); ${indented}\n  function a() {}\n`
    );
  });

  for (const [title, source, output, options] of [
    ["a lost comment", "// x\nfunction a() {}\n", `${B}\nfunction a() {}\n`, {}],
    ["a changed byte", "function a(b,  c) {}\n", `${B}\nfunction a(b, c) {}\n`, {}],
    ["a lost ending", "a();\n", "a();", {}],
    ["an extra blank line", "function a() {}\n", `${B}\n\nfunction a() {}\n`, {}],
    ["JSDoc dropped without -o", "/** M */\nfunction a() {}\n", `${B}\nfunction a() {}\n`, {}],
    ["a /* note */ dropped with -o", "/* n */\nfunction a() {}\n", `${B}\nfunction a() {}\n`, { overwrite: true }],
    [
      "a @license block replaced",
      "/** @license MIT */\nfunction a() {}\n",
      `${B}\nfunction a() {}\n`,
      { overwrite: true },
    ],
    [
      "a distant @typedef replaced",
      "/** @typedef {object} T */\nfoo();\nfunction a() {}\n",
      `${B}\nfoo();\nfunction a() {}\n`,
      { overwrite: true },
    ],
    [
      "a block between a directive and its function",
      "// @ts-ignore\nfunction a() {}\n",
      `// @ts-ignore\n${B}\nfunction a() {}\n`,
      {},
    ],
    [
      "a mid-line block with the wrong indentation",
      "  x(); function a() {}\n",
      `  x(); ${B}\n  function a() {}\n`,
      {},
    ],
    [
      "another line ending in our block",
      "x();\r\nfunction a() {}\r\n",
      `x();\r\n${B}\r\nfunction a() {}\r\n`,
      {},
    ],
  ] satisfies Damage[]) {
    test(title, () => {
      assert.throws(
        () => compareBlocks(source, output, options),
        assert.AssertionError
      );
    });
  }
});

describe("the safety check keeps blocks that type a function", () => {
  const NEW = block("a");

  for (const tag of ["@type {F}", "@satisfies {F}", "@overload"]) {
    const doc = `/** ${tag} */`;

    test(`rejects replacing ${tag}`, () => {
      assert.throws(
        () =>
          compareBlocks(`${doc}\nfunction a() {}\n`, `${NEW}\nfunction a() {}\n`, {
            overwrite: true,
            replaces: null,
          }),
        /types its function/
      );
    });

    test(`rejects moving ${tag}`, () => {
      assert.throws(
        () =>
          compareBlocks(
            `export ${doc} function a() {}\n`,
            `${NEW}\nexport function a() {}\n`,
            { overwrite: true, moves: [0], replaces: null }
          ),
        /types its function/
      );
    });
  }
});

describe("types TypeScript can't read", () => {
  test("are rejected", () => {
    const source = "function a(x: { d: T }) {}\n";
    const output = `${block("a", [["x", "{ d: T"]])}\n${source}`;

    assert.throws(
      () => compareBlocks(source, output, { filename: "a.ts" }),
      /can't read the type/
    );
  });
});

describe("a block sits above the statement holding its function", () => {
  const B = block("f");
  const all = { allFunctions: true };

  test("accepts it there", () => {
    compareBlocks(
      "export const f = () => {};\n",
      `${B}\nexport const f = () => {};\n`,
      all
    );
  });

  for (const [title, source, output, options = all] of [
    [
      "between const and the name",
      "const f = () => {};\n",
      `const ${B}\nf = () => {};\n`,
    ],
    [
      "between static and the method",
      "class A { static f() {} }\n",
      `class A { static ${B}\nf() {} }\n`,
    ],
    [
      "between a decorator and the method",
      "class A { @d f() {} }\n",
      `class A { @d ${B}\nf() {} }\n`,
    ],
    ["above a callback", "f(function f() {});\n", `f(${B}\nfunction f() {});\n`],
    [
      "above an arrow without the flag",
      "const f = () => {};\n",
      `${B}\nconst f = () => {};\n`,
      {},
    ],
    [
      "above a nested function without the flag",
      "function g() {\nfunction f() {}\n}\n",
      `function g() {\n${B}\nfunction f() {}\n}\n`,
      {},
    ],
  ] satisfies Damage[]) {
    test(`rejects one ${title}`, () => {
      assert.throws(
        () => compareBlocks(source, output, options),
        assert.AssertionError
      );
    });
  }
});

describe("the safety check's allowed types", () => {
  const allows = (source: string, lines: [type: string, name: string][]) => {
    const { program } = parse(source, { plugins: ["typescript"] });
    const fn = program.body[0] as t.FunctionDeclaration;
    const params = lines.map(
      ([type, name]) => ` * @param {${type}} ${name} - ${name} of the f function.\n`
    );
    assertWellFormed(
      `/**\n * f - Automatically generated function description.\n${params.join("")} * @returns {void} - The result of f.\n */`,
      { fn, name: "f" },
      { code: source, program }
    );
  };

  for (const [title, source, lines] of [
    ["a name", "function f(a: Date, b) {}", [["Date", "a"], ["Date", "b"]]],
    ["a pattern", "function f(a: Date, { b }) {}", [["Date", "a"], ["Object", "param1"], ["Date", "param1.b"]]],
    ["a default's own annotation", "function f(a = (x: Date) => x, b: Date) {}", [["Date", "a"]]],
  ] satisfies [string, string, [string, string][]][]) {
    test(`an annotation doesn't cover another parameter: ${title}`, () => {
      assert.throws(() => allows(source, lines), /a line a new block may not have/);
    });
  }

  test("an annotation covers its own parameter, whatever its form", () => {
    allows("function f(this: X, { a }: T, b: Date = now, ...c: Date[]) {}", [
      ["T", "param0"],
      ["Date", "param0.a"],
      ["Date", "b"],
      ["...Date", "c"],
    ]);
  });
});
