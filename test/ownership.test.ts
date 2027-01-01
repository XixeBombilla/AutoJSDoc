// Findings of the T10 review.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { block, documentedNames } from "./helpers.ts";
import { assertSafe, compareBlocks } from "./safety.ts";

/** Run in both modes, with the flag; return the output without -o. */
function same(source: string, name = "a.js") {
  const [plain] = [false, true].map((overwrite) => {
    const options = { filename: name, allFunctions: true, overwrite };
    return assertSafe(source, { ...options, replaces: null }).code;
  });
  return plain;
}

/** Neither mode changes anything. */
function untouched(
  source: string,
  { name = "a.js", allFunctions = true } = {}
) {
  for (const overwrite of [false, true]) {
    const options = { filename: name, allFunctions, overwrite };
    assert.equal(assertSafe(source, options).code, source);
  }
}

describe("a directive covers the line the function shares", () => {
  for (const [title, source] of [
    ["@ts-ignore", '// @ts-ignore\nexport const o = { a: () => need("x") };\n'],
    ["@ts-expect-error", "// @ts-expect-error\nx({ a: () => b });\n"],
    ["@ts-ignore past a note", "// @ts-ignore\n\n// why\nx({ a: () => b });\n"],
    ["a next-line directive", "// eslint-disable-next-line no-eval\nx({ a: () => eval(1) });\n"],
    ["another tool's", "// stylelint-disable-next-line\nx({ a: () => b });\n"],
    ["a block comment", "/* eslint-disable-next-line */\nx({ a: () => b });\n"],
    ["a trailing next-line", "x(); // eslint-disable-next-line\ny({ a: () => b });\n"],
    ["prettier-ignore", "// prettier-ignore\nx = [ 1,0 , { a: () => b } ];\n"],
    ["eslint-disable-line", 'const o = { a: () => eval("1") }; // eslint-disable-line no-eval\n'],
    ["oxlint-disable-line", "x({ a: () => b }); // oxlint-disable-line\n"],
    ["a disable-line before", "/* eslint-disable-line */ x({ a: () => b });\n"],
    ["$FlowFixMe on the line", "x({ a: () => b }); // $FlowFixMe\n"],
    ["a single-line doc", "// @ts-ignore\nx = { /** Mine. */ a: () => need() };\n"],
  ]) {
    test(title, () => untouched(source, { name: "a.ts" }));
  }

  test("a declaration after other code, without the flag", () => {
    untouched("foo(); function a() {} // eslint-disable-line\n", {
      allFunctions: false,
    });
  });

  test("a declaration with a doc after other code", () => {
    untouched("foo(); /** Mine. */ function a() {} // eslint-disable-line\n", {
      allFunctions: false,
    });
  });

  for (const [title, source] of [
    ["the statement starts its line", "// @ts-ignore\nconst f = () => b;\n"],
    ["it starts its line, with a disable-line", "const f = () => b; // eslint-disable-line\n"],
    ["the directive covers another line", "// @ts-ignore\nx({\n  a: () => b });\n"],
    ["a disable-line on another line", "x({ a: () => b,\n}); // eslint-disable-line\n"],
    ["no directive", "x({ a: () => b }); // fine\n"],
    ["a directive that isn't about lines", "/* eslint-disable no-eval */\nx({ a: () => b });\n"],
    ["a file's directive", "// deno-lint-ignore-file\nx({ a: () => b });\n"],
    ["a directive on the next line", "x({ a: () => b });\n// eslint-disable-next-line\ny();\n"],
  ]) {
    test(`documented when ${title}`, () => {
      assert.equal(documentedNames(same(source)).length, 1);
    });
  }

  test("any next-line directive keeps its place above the function", () => {
    const source = "// stylelint-disable-next-line\nfunction a() {}\n";

    assert.equal(same(source), `${block("a")}\n${source}`);
  });

  for (const [title, source, output] of [
    [
      "a same-line directive",
      "x({ a() {} }); // eslint-disable-line\n",
      `x({ ${block("a")}\na() {} }); // eslint-disable-line\n`,
    ],
    [
      "a next-line directive",
      "// @ts-ignore\nx({ a() {} });\n",
      `// @ts-ignore\nx({ ${block("a")}\na() {} });\n`,
    ],
  ]) {
    test(`the safety check rejects moving code off ${title}`, () => {
      assert.throws(
        () => compareBlocks(source, output, { allFunctions: true }),
        /off the line its directive covers/
      );
    });
  }
});

describe("semicolon-first style", () => {
  for (const [title, source, head = ""] of [
    ["at the start", ";window.foo = () => 1\n"],
    ["after a statement", ";window.foo = () => 1\n", "a()\n"],
    ["in parentheses", ";(window.foo = () => 1)\n", "a()\n"],
    ["a semicolon on its own line", ";\n;window.foo = () => 1\n", "a()\n"],
    ["after a directive", "// @ts-ignore\n;window.foo = () => 1\n", "a()\n"],
  ]) {
    test(`a new block goes above the ;, ${title}`, () => {
      assert.equal(
        same(head + source),
        `${head}${block("foo", [], "number")}\n${source}`
      );
    });

    test(`docs are recognised, ${title}`, () => {
      const documented = `${head}/** Mine. */\n${source}`;
      const options = { filename: "a.js", allFunctions: true };
      assert.equal(assertSafe(documented, options).code, documented);

      const result = assertSafe(documented, {
        ...options,
        overwrite: true,
        replaces: ["/** Mine. */"],
      });
      assert.equal(result.replaced, 1);
      assert.equal(result.added, 0);
    });
  }

  test("a comment trailing the previous line is not the docs", () => {
    const source = "a() /** about a */\n;window.foo = () => 1\n";

    assert.equal(documentedNames(same(source)).length, 1);
  });

  test("a ; ending the line before stays where it is", () => {
    assert.equal(
      same("a();\nwindow.foo = () => 1\n"),
      `a();\n${block("foo", [], "number")}\nwindow.foo = () => 1\n`
    );
  });
});

describe("a comment on the line of the header above", () => {
  for (const [title, source] of [
    ["if", "if (legacy) /** only for legacy */\n  x = () => 1;\n"],
    ["else", "if (a) b();\nelse /** otherwise */\n  x = () => 1;\n"],
    ["a closing brace and else", "if (a) {\n} else /** otherwise */\n  x = () => 1;\n"],
    ["a label", "here: /** the label */\n  x = () => 1;\n"],
    ["a loop", "while (a) /** again */\n  x = () => 1;\n"],
    ["a declaration", "label: /** the label */\nfunction x() {}\n"],
  ]) {
    test(`${title} is not the docs`, () => {
      for (const overwrite of [false, true]) {
        const options = { filename: "a.js", allFunctions: true, overwrite };
        const result = assertSafe(source, options);
        assert.equal(result.added, 1);
        assert.equal(result.replaced, 0);
      }
    });
  }
});

describe("-o keeps more blocks that type their function", () => {
  for (const [title, source] of [
    ["@this", "/** @this {HTMLElement} */\nel.onclick = function () {};\n"],
    ["@template", "/** @template T */\nfunction a(b) {}\n"],
    ["@type after another tag", "class A {\n  /** @private @type {(n: number) => void} */\n  b = (n) => {};\n}\n"],
    ["@type after a tag, on a later line", "/**\n * @private @type {F}\n */\nfunction a() {}\n"],
  ]) {
    test(title, () => untouched(source));
  }

  for (const doc of ["/** @returns the @type of a */", "/** Use @this with care. */"]) {
    test(`but replaces ${doc}`, () => {
      const result = assertSafe(`${doc}\nfunction f(a) {}\n`, {
        filename: "a.js",
        overwrite: true,
        replaces: [doc],
      });
      assert.equal(result.replaced, 1);
    });
  }

  for (const doc of [
    "/** @this {A} */",
    "/** @template T */",
    "/** @private @type {F} */",
    "/** ===== Users ===== */\n",
  ]) {
    test(`the safety check rejects replacing ${JSON.stringify(doc)}`, () => {
      assert.throws(
        () =>
          compareBlocks(
            `${doc}\nfunction a() {}\n`,
            `${block("a")}\nfunction a() {}\n`,
            { overwrite: true, replaces: null }
          ),
        assert.AssertionError
      );
    });
  }
});

describe("a section header is left alone", () => {
  const HEADER = "/** ===== Users ===== */";

  for (const [title, source] of [
    ["a property", `x = {\n  ${HEADER}\n\n  get: (id) => id,\n};\n`],
    ["a declaration", `${HEADER}\n\nfunction a() {}\n`],
    ["CRLF", `${HEADER}\r\n  \r\nfunction a() {}\r\n`],
    ["a note in between", `${HEADER}\n\n// note\nfunction a() {}\n`],
    ["a directive in between", `${HEADER}\n\n// @ts-ignore\nfunction a() {}\n`],
  ]) {
    test(title, () => untouched(source, { name: "a.ts" }));
  }

  for (const [title, doc, gap] of [
    ["a tag", "/** @returns {void} */", "\n\n"],
    ["no blank line", HEADER, "\n"],
  ]) {
    test(`but replaces a block with ${title}`, () => {
      const result = assertSafe(`${doc}${gap}function a() {}\n`, {
        filename: "a.js",
        overwrite: true,
        replaces: [doc],
      });
      assert.equal(result.replaced, 1);
    });
  }
});

describe("ESLint's settings in `/** */` are not docs", () => {
  const FUNCTION = "function a() {}\n";

  for (const text of [
    "eslint-disable no-alert",
    "eslint-disable",
    "eslint-enable",
    "eslint-env node",
    "eslint no-x: 0",
    'eslint quotes: ["error", "double"]',
    "eslint a/b: 'off', c: 2 -- why not",
    "global x",
    "globals x",
    "global x, y:writable",
    "global a:false b:readonly",
    "global\n *   a,\n *   b\n",
  ]) {
    for (const overwrite of [false, true]) {
      test(`${JSON.stringify(text)} stays, overwrite ${overwrite}`, () => {
        const directive = `/** ${text} */\n`;
        const result = assertSafe(`${directive}${FUNCTION}`, {
          filename: "a.js",
          overwrite,
          replaces: [],
        });
        assert.equal(result.code, `${directive}${block("a")}\n${FUNCTION}`);
        assert.equal(result.added, 1);
      });
    }
  }

  for (const text of [
    "Global state.",
    "global state.",
    "Global x",
    "global error handler",
    "globally unique",
    "eslint rule that checks names",
    "eslint plugin: error reporting",
    "eslint: runs the linter",
    "Reads eslint-disable comments.",
  ]) {
    test(`but ${JSON.stringify(text)} is a description`, () => {
      const source = `/** ${text} */\n${FUNCTION}`;

      assert.equal(assertSafe(source, { filename: "a.js" }).code, source);
    });
  }
});
