// "Which comment is a function's JSDoc" (PLAN.md), one case per rule.
import type { CompareOptions } from "./safety.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { block, documentedNames } from "./helpers.ts";
import transform from "../src/transform.ts";
import { assertSafe } from "./safety.ts";

const FN = "function a() {}\n";
const NEW = block("a");
const run = (source: string, options?: CompareOptions) =>
  assertSafe(source, { filename: "a.js", ...options });

describe("what is not JSDoc", () => {
  for (const comment of [
    "/* n */",
    "/*! n */",
    "/*** n */",
    "/**/",
    "// n",
    "/** @license MIT */",
    "/** @preserve */",
    "/** @copyright me */",
    "/** @file x */",
    "/**\n * @fileoverview x\n */",
    "/** @overview x */",
    "/** @module x */",
    "/** @typedef {object} T */",
    "/** @callback C */",
    "/** @jsx h */",
    "/** @jsxImportSource preact */",
    "/** @jest-environment jsdom */",
    '/** @import {T} from "t" */',
    "/** SPDX-License-Identifier: MIT */",
    "/** Licensed under the MIT License. */",
    "/** Copyright 2020 Me */",
    "/** Copyright (c) Me */",
    "/** Copyright \u00A9 Me */",
    "/**! keep */",
    "/** @refresh reset */",
    "/* eslint-disable */\n/** Copyright 2020 Me */",
    "// @ts-check\n/** SPDX-License-Identifier: MIT */\n",
    "/** Copyright 2020 A */\n/** Copyright 2021 B */",
    "/** @file x */\n/** Licensed under MIT */",
    "/** This file is licensed under MIT. */",
    "/** This code is licensed under MIT. */",
    "/** This source code is licensed under MIT. */",
    "/** This software is licensed under MIT. */",
    "/**\n * Acme.\n * Copyright (c) 2020 Acme\n */",
  ]) {
    test(`${JSON.stringify(comment)} is kept and a block is added`, () => {
      for (const overwrite of [false, true]) {
        const result = run(`${comment}\n${FN}`, { overwrite });

        assert.equal(result.code, `${comment}\n${NEW}\n${FN}`);
        assert.equal(result.added, 1);
      }
    });
  }
});

describe("a license header, wherever it sits", () => {
  for (const [before, header, after] of [
    ["'use strict';\n\n", "/**\n * Copyright (c) 2020 Acme\n */", "\n\n"],
    ["import y from 'y';\n\n", "/** SPDX-License-Identifier: MIT */", "\n"],
    ["// x\nfoo();\n", "/** Copyright 2020 */", "\n"],
  ]) {
    test(JSON.stringify(before + header), () => {
      for (const overwrite of [false, true]) {
        const source = `${before}${header}${after}${FN}`;

        const result = run(source, { overwrite, filename: "a.mjs" });

        assert.equal(result.code, `${before}${header}${after}${NEW}\n${FN}`);
        assert.equal(result.added, 1);
      }
    });
  }

  test("documentation above a header is still the function's", () => {
    const header = "/** Copyright 2020 */";
    const source = `/** Mine. */\n${header}\n${FN}`;

    assert.equal(run(source).code, source);
    const replaces = ["/** Mine. */"];
    assert.equal(
      run(source, { overwrite: true, replaces }).code,
      `${NEW}\n${header}\n${FN}`
    );
  });
});

describe("what is JSDoc", () => {
  const MINE = "/** Mine. */";
  for (const [source, comment = MINE] of [
    [`${MINE}\n${FN}`],
    // Without a tag, a blank line would make it a section header.
    [`/** @returns {void} */\n\n\n${FN}`, "/** @returns {void} */"],
    [`${MINE}\n// more\n/* and more */\n${FN}`],
    [`${MINE}\n// @ts-ignore\n${FN}`],
    [
      `/** Validates a license key. */\n${FN}`,
      "/** Validates a license key. */",
    ],
    [`/** See {@link module:x}. */\n${FN}`, "/** See {@link module:x}. */"],
    [`const x = 1;\n${MINE}\n${FN}`],
    [`x(); ${MINE} ${FN}`],
    [`{ ${MINE} ${FN}}\n`],
    [`"use strict";\n${MINE}\n${FN}`],
    [`x(); /**\n * a - my docs\n */\n${FN}`, "/**\n * a - my docs\n */"],
    // It documents its parameters, so it is not a header.
    [
      `/** Copyright 2020 @returns {void} */\n${FN}`,
      "/** Copyright 2020 @returns {void} */",
    ],
    [
      `/** Copyright 2020 @param a */\n${FN}`,
      "/** Copyright 2020 @param a */",
    ],
    [
      `/** Copyright 2020 @arg a */\n${FN}`,
      "/** Copyright 2020 @arg a */",
    ],
    [
      `/** Copyright 2020 @argument a */\n${FN}`,
      "/** Copyright 2020 @argument a */",
    ],
    [
      `/** Copyright 2020 @return {void} */\n${FN}`,
      "/** Copyright 2020 @return {void} */",
    ],
    [
      `/** Tells whether an image is licensed under CC. */\n${FN}`,
      "/** Tells whether an image is licensed under CC. */",
    ],
    [
      `/**\n * Footer text, e.g. Copyright 2020.\n * @return {string}\n */\n${FN}`,
      "/**\n * Footer text, e.g. Copyright 2020.\n * @return {string}\n */",
    ],
    [
      `/**\n * Footer text, e.g. Copyright 2020.\n */\n${FN}`,
      "/**\n * Footer text, e.g. Copyright 2020.\n */",
    ],
  ]) {
    test(JSON.stringify(source), () => {
      assert.equal(run(source).code, source);

      const replaces = [comment];
      const overwritten = run(source, { overwrite: true, replaces });
      assert.equal(overwritten.replaced, 1);
      assert.equal(
        overwritten.code,
        // Code on the comment's line moves to its own.
        source.replace(`${comment} function`, `${comment}\nfunction`)
          .replace(comment, () => NEW)
      );
    });
  }

  test("the nearest of several blocks is the function's", () => {
    const result = run(`/** One. */\n/** Two. */\n${FN}`, {
      overwrite: true,
      replaces: ["/** Two. */"],
    });

    assert.equal(result.code, `/** One. */\n${NEW}\n${FN}`);
  });

  for (const comment of ["/** Mine. */", "/** Mine. */ /* x */"]) {
    test(`${JSON.stringify(comment)} trailing a statement stays with it`, () => {
      const source = `const x = 1; ${comment}\n${FN}`;

      for (const overwrite of [false, true]) {
        const result = run(source, { overwrite });

        assert.equal(result.code, `const x = 1; ${comment}\n${NEW}\n${FN}`);
      }
    });
  }
});

describe("placement", () => {
  for (const directive of [
    "// @ts-ignore",
    "// @ts-expect-error",
    "/* eslint-disable-next-line no-undef */",
    "// prettier-ignore",
    "// biome-ignore lint: x",
    "/* istanbul ignore next */",
    "// c8 ignore next",
    "/* v8 ignore next */",
    "/** istanbul ignore next */",
    "/* @__NO_SIDE_EFFECTS__ */",
    "/* why\n   @ts-ignore */",
    "// $FlowFixMe",
    "// deno-lint-ignore no-explicit-any",
    "// oxlint-disable-next-line",
  ]) {
    test(`a new block goes above ${directive}`, () => {
      for (const overwrite of [false, true]) {
        assert.equal(
          run(`${directive}\n${FN}`, { overwrite }).code,
          `${NEW}\n${directive}\n${FN}`
        );
      }
    });
  }

  test("above several directives, below other comments", () => {
    const source = `// n\n// prettier-ignore\n// @ts-ignore\n${FN}`;

    assert.equal(
      run(source).code,
      `// n\n${NEW}\n// prettier-ignore\n// @ts-ignore\n${FN}`
    );
  });

  test("above a directive that trails the previous statement", () => {
    const source = `x(); // eslint-disable-next-line\n${FN}`;

    assert.equal(
      run(source).code,
      `x(); ${NEW}\n// eslint-disable-next-line\n${FN}`
    );
  });

  test("-o leaves a same-line block under a directive alone", () => {
    // A multi-line block there would move the directive off the function.
    const source = `// @ts-ignore\n/** Mine. */ ${FN}`;
    const result = run(source, { overwrite: true });

    assert.equal(result.code, source);
    assert.equal(result.replaced, 0);
  });

  for (const source of [
    "if (y) { /** about y */\n  function a() {}\n}\n",
    "switch (x) { case y: /** about y */\n  function a() {}\n}\n",
    "switch (x) { default: /** about y */\n  function a() {}\n}\n",
  ]) {
    test(`-o keeps the comment in ${JSON.stringify(source)}`, () => {
      const result = run(source, { overwrite: true });

      assert.equal(result.added, 1);
      assert.match(result.code, /\/\*\* about y \*\//);
    });
  }

  test("a @ts-ignore on a middle line is part of the documentation", () => {
    const source = `/**\n * Docs.\n * @ts-ignore\n */\n${FN}`;

    assert.equal(run(source).code, source);
  });

  test("the function's indentation is copied to every line", () => {
    const source = "if (x) {\n\tfunction a(b) {}\n}\n";

    const lines = run(source).code.split("\n");

    assert.equal(lines[1], "\t/**");
    for (const line of lines.slice(2, 5)) assert.match(line, /^\t \* /);
    assert.equal(lines[5], "\t */");
    assert.equal(lines[6], "\tfunction a(b) {}");
  });

  test("a nested block without parameters has no empty line", () => {
    const code = run("if (x) {\n  function a() {}\n}\n").code;

    assert.equal(
      code,
      `if (x) {\n  ${NEW.replaceAll("\n", "\n  ")}\n  function a() {}\n}\n`
    );
    assert.match(code, /description\.\n {3}\* @returns.*\.\n {3}\*\/\n/);
  });

  test("the file's line ending is used inside the block", () => {
    const code = run("function a() {}\r\n").code;

    assert.equal(code, `${NEW.replaceAll("\n", "\r\n")}\r\nfunction a() {}\r\n`);
  });

  test("a second run sees a block inserted in the middle of a line", () => {
    const code = run("function a() {} function b() {}\n").code;

    assert.deepEqual(documentedNames(code), ["a", "b"]);
    assert.equal(run(code).code, code);
    const replaces = code.match(/\/\*\*[\s\S]*?\*\//g);
    assert.equal(run(code, { overwrite: true, replaces }).code, code);
  });
});

describe("a tag in the prose does not make a block file-level", () => {
  for (const comment of [
    "/** Inlines every `@import` rule. */",
    "/** Adds the @format pragma. */",
    "/**\n * Formats.\n * @example\n * // uses the @format pragma\n */",
  ]) {
    test(JSON.stringify(comment), () => {
      const source = `${comment}\n${FN}`;

      assert.equal(run(source).code, source);
      assert.equal(
        run(source, { overwrite: true, replaces: [comment] }).code,
        `${NEW}\n${FN}`
      );
    });
  }

  for (const comment of [
    "/** @flow strict */",
    "/**@license MIT */",
    "/**\n * Acme.\n * @copyright me\n * @license MIT\n */",
    "/**\n@module x\n*/",
  ]) {
    test(`a tag starting a line still counts: ${JSON.stringify(comment)}`, () => {
      const source = `${comment}\n${FN}`;

      assert.equal(run(source).code, `${comment}\n${NEW}\n${FN}`);
    });
  }
});

describe("code on the line of a replaced block", () => {
  const MINE = "/** Mine. */";
  const overwrite = (source: string, replaces = [MINE]) =>
    run(source, { overwrite: true, replaces }).code;

  for (const [title, source, expected] of [
    ["the function", `${MINE} ${FN}`, `${NEW}\n${FN}`],
    ["the function, unspaced", `${MINE}${FN}`, `${NEW}\n${FN}`],
    ["an export", `${MINE} export ${FN}`, `${NEW}\nexport ${FN}`],
    ["a comment, then it", `${MINE} /* x */ ${FN}`, `${NEW}\n/* x */ ${FN}`],
    [
      "an indented function with CRLF",
      `if (x) {\r\n\t${MINE} function a() {}\r\n}\r\n`,
      `if (x) {\r\n\t${NEW.replaceAll("\n", "\r\n\t")}\r\n\tfunction a() {}\r\n}\r\n`,
    ],
  ]) {
    test(`${title} starts its own line`, () => {
      assert.equal(overwrite(source), expected);
    });
  }

  test("an identical block glued to its function is split off too", () => {
    assert.equal(overwrite(`${NEW} ${FN}`, [NEW]), `${NEW}\n${FN}`);
  });

  test("a // comment after the block stays on its line", () => {
    assert.equal(overwrite(`${MINE} // why\n${FN}`), `${NEW} // why\n${FN}`);
  });

  test("a directive above keeps the block and its function together", () => {
    const source = `// @ts-ignore\n${MINE} ${FN}`;

    assert.equal(overwrite(source, []), source);
  });
});

describe("large files", () => {
  test("many functions on one line take roughly linear time", () => {
    const source = "function a(){}".repeat(20_000);
    const started = performance.now();

    const { added } = transform(source, { filename: "a.js" });

    assert.equal(added, 20_000);
    // Well under a second when linear; over half a minute when quadratic.
    assert.ok(performance.now() - started < 15_000);
  });
});
