// Fixed findings about what stays in the file.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import {
  block,
  document,
  documentedNames,
  returnType,
  runCli,
  spawnCli,
  withTempDir,
} from "./helpers.ts";

const count = (text: string, part: string) => text.split(part).length - 1;
const EMPTY = "function a() {}\n";
const EMPTY_BLOCK = block("a");

describe("existing comments", () => {
  for (const name of ["input.js", "input.ts"]) {
    test(`A1: JSDoc in ${name} is kept without -o`, () => {
      const source = `/** Mine. */\n${EMPTY}`;

      assert.equal(document(source, { name }), source);
    });
  }

  for (const [title, comment] of [
    ["a license header", "// Copyright 2020\n\n"],
    ["a /* note */", "/* note */\n"],
  ]) {
    test(`A2: ${title} is kept`, () => {
      for (const args of [[], ["-o"]]) {
        assert.equal(
          document(`${comment}${EMPTY}`, { args }),
          `${comment}${EMPTY_BLOCK}\n${EMPTY}`
        );
      }
    });
  }

  for (const [title, name, directive] of [
    ["an eslint-disable line", "input.js", "// eslint-disable-next-line\n"],
    ["@ts-ignore", "input.ts", "// @ts-ignore\n"],
  ]) {
    test(`A2: ${title} stays next to the function`, () => {
      assert.equal(
        document(`${directive}${EMPTY}`, { name }),
        `${EMPTY_BLOCK}\n${directive}${EMPTY}`
      );
    });
  }

  test("A2: a trailing comment on the previous function survives", () => {
    const output = document("function a() {} // tail\nfunction b() {}\n");

    assert.ok(output.includes("function a() {} // tail\n/**\n * b - "));
  });

  test("A2: a plain /* note */ is not documentation in TypeScript", () => {
    const source = `/* note */\n${EMPTY}`;

    assert.equal(
      document(source, { name: "input.ts" }),
      `/* note */\n${EMPTY_BLOCK}\n${EMPTY}`
    );
  });

  test("-o keeps everything around the function, in order", () => {
    const top = "/** SPDX-License-Identifier: MIT */\n// note\n";
    const directives = "// eslint-disable-next-line\n// @ts-ignore\n";
    const fn = "function a() {} // tail\n";

    const output = document(`${top}/** Mine. */\n${directives}${fn}`, {
      name: "input.ts",
      args: ["-o"],
    });

    assert.equal(output, `${top}${EMPTY_BLOCK}\n${directives}${fn}`);
  });

  test("a /** license header survives with and without -o", () => {
    const header = "/**\n * Copyright 2020 Someone\n */\n";

    for (const args of [[], ["-o"]]) {
      const output = document(`${header}${EMPTY}`, { args });

      assert.equal(output, `${header}${EMPTY_BLOCK}\n${EMPTY}`);
    }
  });
});

describe("modern syntax", () => {
  for (const [title, name, source] of [
    ["optional chaining", "input.js", "const x = a?.b;\n"],
    ["nullish coalescing", "input.js", "const x = a ?? b;\n"],
    ["class fields", "input.js", "class A { x = 1; }\n"],
    ["a private field in JS", "input.js", "class A { #x = 1; }\n"],
    ["a shebang", "input.js", `#!/usr/bin/env node\n${EMPTY}`],
    ["types in .tsx", "input.tsx", "function a(x: string) {}\n"],
    ["types in .mts", "input.mts", "function a(x: string) {}\n"],
    ["a private field in TS", "input.ts", "class A { #x = 1; }\n"],
    ["a decorator in TS", "input.ts", "@dec class A {}\n"],
  ]) {
    test(`A4: ${title} is handled`, () => {
      const result = runCli(source, { name });

      assert.equal(result.status, 0, result.stderr);
      const functions = documentedNames(result.output);
      assert.equal(functions.length, source.includes("function") ? 1 : 0);
    });
  }
});

describe("literal return types in TypeScript", () => {
  for (const [literal, type] of [
    ["1", "number"],
    ["'s'", "string"],
    ["true", "boolean"],
  ]) {
    test(`A8: ${literal} gives ${type}`, () => {
      const output = document(`function f() { return ${literal}; }\n`, {
        name: "input.ts",
      });

      assert.equal(returnType(output), type);
    });
  }
});

describe("file preservation", () => {
  test("A13: CRLF stays CRLF", () => {
    const source = "function a() {\r\n  return 1;\r\n}\r\n";
    const added = block("a", [], "number").replaceAll("\n", "\r\n");

    assert.equal(document(source), `${added}\r\n${source}`);
  });

  test("A13: CRLF with nothing to document is untouched", () => {
    assert.equal(document("const x = 1;\r\n"), "const x = 1;\r\n");
  });

  test("A13: a BOM is kept when the first statement is documented", () => {
    assert.equal(
      document(`\uFEFF${EMPTY}`),
      `\uFEFF${EMPTY_BLOCK}\n${EMPTY}`
    );
  });

  test("A13: a documented function's signature is left as written", () => {
    const output = document("function a(b,   c) {}\n");

    assert.ok(output.endsWith("\nfunction a(b,   c) {}\n"));
  });
});

describe("exported functions", () => {
  for (const name of ["input.js", "input.ts"]) {
    test(`A5: a second run on an exported function in ${name} changes nothing`, () => {
      const once = document(`export ${EMPTY}`, { name });

      for (const args of [[], ["-o"]]) {
        const twice = document(once, { name, args });

        assert.equal(twice, once);
        assert.equal(count(twice, "/**"), 1);
      }
    });
  }
});

describe("encoding", () => {
  // Latin-1 bytes in a comment and a string, away from any block.
  const LATIN1 = Buffer.from(
    '// caf\xe9\nfunction a() {}\nvar s = "\xfc";\n',
    "latin1"
  );

  for (const args of [[], ["-o"], ["--dry-run"]]) {
    test(`a file that is not UTF-8 is refused ${args.join(" ")}`, () => {
      withTempDir((dir) => {
        const file = path.join(dir, "input.js");
        fs.writeFileSync(file, LATIN1);

        const result = spawnCli([file, ...args]);

        assert.equal(result.status, 1);
        assert.match(result.stderr, /^.*running\.\.\.\nError: .*input\.js.*UTF-8.*\n$/);
        assert.doesNotMatch(result.stdout, /function/);
        assert.deepEqual(fs.readFileSync(file), LATIN1);
      });
    });
  }

  test("non-ASCII UTF-8 text is kept", () => {
    const source = "// café 🚀\nfunction a() {}\n";

    assert.equal(document(source), `// café 🚀\n${EMPTY_BLOCK}\n${EMPTY}`);
  });
});

describe("block layout", () => {
  test("A19: */ has its own line, and no blank line without parameters", () => {
    const output = document(EMPTY);

    assert.ok(output.includes("description.\n * @returns"));
    assert.ok(output.includes("The result of a.\n */\n"));
  });
});
