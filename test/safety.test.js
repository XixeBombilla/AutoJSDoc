import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, test } from "node:test";
import { fixtures } from "./fixtures.js";
import { block } from "./helpers.js";
import { assertSafe, compareBlocks } from "./safety.js";

describe("safety check on every fixture", () => {
  for (const [title, filename, source, replaces = []] of fixtures) {
    test(title, () => {
      const crlf = source.replace(/(?<!\r)\n/g, "\r\n");

      for (const variant of [source, crlf, `\uFEFF${source}`]) {
        for (const overwrite of [false, true]) {
          const { code } = assertSafe(variant, {
            filename,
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
