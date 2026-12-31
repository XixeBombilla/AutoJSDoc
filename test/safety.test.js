import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, test } from "node:test";
import { fixtures, flagFixtures } from "./fixtures.js";
import { block } from "./helpers.js";
import { assertSafe, compareBlocks } from "./safety.js";

describe("safety check on every fixture", () => {
  /** Run `source` as written, with CRLF endings and with a BOM, in both modes. */
  function inEveryForm(source, replaces, options) {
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
  ]) {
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
  ]) {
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

describe("declared types in the safety check", () => {
  const source = "function a(x: 'b c' | { d: keyof T }) {}\n";
  const output = (type) => `${block("a", [["x", type]])}\n${source}`;
  const check = (type, filename = "a.ts") =>
    compareBlocks(source, output(type), { filename });

  test("accepts a type the source declares", () => {
    check("'b c' | { d: keyof T }");
  });

  for (const [title, type, filename] of [
    ["a type the source doesn't have", "Foo"],
    ["a type declared for something else", "keyof T"],
    ["an altered string", "'bc' | { d: keyof T }"],
    ["joined words", "'b c' | { d: keyofT }"],
    ["unbalanced braces", "{ d: keyof T"],
    ["a declared type in a JS file", "keyof T", "a.js"],
  ]) {
    test(`rejects ${title}`, () => {
      assert.throws(() => check(type, filename), assert.AssertionError);
    });
  }
});

describe("each documented type is checked against its own declaration", () => {
  const source =
    "function a(x: { b: 1; c: 2 }, ...y: (A | B)[]): D {}\n";
  const output = (x, y, returns) =>
    `${block(
      "a",
      [
        ["x", x],
        ["y", y],
      ],
      returns
    )}\n${source}`;
  const check = (...types) =>
    compareBlocks(source, output(...types), { filename: "a.ts" });
  const X = "{ b: 1; c: 2 }";

  test("accepts the declared types", () => {
    check(X, "...(A | B)", "D");
  });

  for (const [title, ...types] of [
    ["a type on the wrong line", X, "...(A | B)", X],
    ["a lost semicolon", "{ b: 1 c: 2 }", "...(A | B)", "D"],
    ["lost parentheses", X, "...A | B", "D"],
    ["any where the type could be copied", "any", "...(A | B)", "D"],
  ]) {
    test(`rejects ${title}`, () => {
      assert.throws(() => check(...types), assert.AssertionError);
    });
  }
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
  ]) {
    test(`rejects one ${title}`, () => {
      assert.throws(
        () => compareBlocks(source, output, options),
        assert.AssertionError
      );
    });
  }
});
