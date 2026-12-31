// What v1 does wrong today, asserted as it is. Each title names the finding in
// docs/AUDIT.md; only the task that fixes a finding may flip its tests.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import {
  BANNER,
  CLI_PATH,
  block,
  document,
  documentedNames,
  paramTypes,
  returnType,
  runCli,
  spawnCli,
  withTempDir,
} from "./helpers.js";

const EMPTY = "function a() {}\n";
const EMPTY_BLOCK = block("a");
const count = (text, part) => text.split(part).length - 1;

describe("existing comments", () => {
  test("KNOWN-BAD A1: JSDoc in a JS file is replaced without -o", () => {
    const output = document(`/** Mine. */\n${EMPTY}`);

    assert.equal(output, `${EMPTY_BLOCK}\n${EMPTY}`);
  });

  for (const [title, comment] of [
    ["a license header", "// Copyright 2020\n\n"],
    ["an eslint-disable line", "// eslint-disable-next-line\n"],
    ["a /* note */", "/* note */\n"],
  ]) {
    test(`KNOWN-BAD A2: ${title} is deleted in JS`, () => {
      assert.equal(document(`${comment}${EMPTY}`), `${EMPTY_BLOCK}\n${EMPTY}`);
    });
  }

  test("KNOWN-BAD A2: @ts-ignore is deleted in TypeScript", () => {
    const output = document(`// @ts-ignore\n${EMPTY}`, { name: "input.ts" });

    assert.equal(output, `${EMPTY_BLOCK}\n${EMPTY}`);
  });

  test("KNOWN-BAD A2: a trailing comment on the previous function is deleted", () => {
    const output = document("function a() {} // tail\nfunction b() {}\n");

    assert.ok(!output.includes("// tail"));
  });

  test("KNOWN-BAD A2: a plain /* note */ counts as documentation in TypeScript", () => {
    const source = `/* note */\n${EMPTY}`;

    assert.equal(document(source, { name: "input.ts" }), source);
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
    test(`KNOWN-BAD A4: ${title} crashes`, () => {
      const result = runCli(source, { name });

      assert.equal(result.status, 1);
      assert.match(result.stderr, /Error/);
      assert.equal(result.output, source);
    });
  }
});

describe("exported functions", () => {
  for (const [title, before, after, name] of [
    ["export", "export ", EMPTY, "a"],
    ["export async", "export ", "async function a() {}\n", "a"],
    ["export default", "export default ", "function() {}\n", "anonymousFunction"],
  ]) {
    test(`KNOWN-BAD A5: the block lands after ${title}`, () => {
      const source = `${before}${after.replace("function()", "function ()")}`;

      assert.equal(document(source), `${before}${block(name)}\n${after}`);
    });
  }

  test("KNOWN-BAD A5: docs above export are missed, giving two blocks", () => {
    const output = document(`/** Mine. */\nexport ${EMPTY}`, {
      name: "input.ts",
    });

    assert.equal(output, `/** Mine. */\nexport ${EMPTY_BLOCK}\n${EMPTY}`);
  });

  for (const name of ["input.js", "input.ts"]) {
    test(`KNOWN-BAD A5: a second default run on ${name} adds a block inside the signature`, () => {
      const once = document(`export ${EMPTY}`, { name });

      const twice = document(once, { name });

      assert.equal(count(once, "/**"), 1);
      assert.equal(count(twice, "/**"), 2);
      assert.match(twice, /function \/\*\*[\s\S]*\*\/\na\(\) \{\}/);
    });
  }

  test("KNOWN-BAD A5: -o piles up another block on every run", () => {
    let output = document(`export ${EMPTY}`);
    const counts = [];

    for (let run = 0; run < 3; run += 1) {
      output = document(output, { args: ["-o"] });
      counts.push(count(output, "/**"));
    }

    assert.deepEqual(counts, [2, 3, 4]);
  });
});

describe("parameter shapes", () => {
  for (const [title, param] of [
    ["a default", "x = 1"],
    ["a destructured object", "{ y }"],
    ["a destructured array", "[z]"],
    ["a rest", "...r"],
  ]) {
    test(`KNOWN-BAD A6: ${title} parameter is named undefined`, () => {
      const output = document(`function a(${param}) {}\n`);

      assert.deepEqual(paramTypes(output), { undefined: "any" });
    });
  }
});

describe("types", () => {
  test("KNOWN-BAD A7: declared TypeScript types are ignored", () => {
    const output = document(
      "function a(x: string, y: number): boolean { return y > 0; }\n",
      { name: "input.ts" }
    );

    assert.deepEqual(paramTypes(output), { x: "any", y: "any" });
    assert.equal(returnType(output), "number");
  });

  for (const [title, source, type] of [
    ["a call", "function f() { return g(); }", "number"],
    ["a comparison", "function f(x) { return x === 1; }", "number"],
    ["a string join", "function f() { return 'a' + 'b'; }", "number"],
    ["a return inside an if", "function f(x) { if (x) { return 1; } }", "void"],
    ["a value after a bare return", "function f(x) { if (x) return; return 1; }", "number"],
    ["an async function", "async function f() { return 1; }", "number"],
    ["a generator", "function* f() { yield 1; }", "void"],
    ["null", "function f() { return null; }", "object"],
    ["a regular expression", "function f() { return /r/; }", "object"],
    ["a negation", "function f(x) { return !x; }", "any"],
    ["a negative number", "function f() { return -1; }", "any"],
    ["a template", "function f() { return `t`; }", "any"],
    ["typeof", "function f(x) { return typeof x; }", "any"],
    ["new", "function f() { return new Date(); }", "any"],
    ["a conditional", "function f(x) { return x ? 1 : 2; }", "any"],
  ]) {
    test(`KNOWN-BAD A8: ${title} gives ${type}`, () => {
      assert.equal(returnType(document(`${source}\n`)), type);
    });
  }

  for (const literal of ["1", "'s'", "true"]) {
    test(`KNOWN-BAD A8: the TypeScript literal ${literal} gives any`, () => {
      const output = document(`function f() { return ${literal}; }\n`, {
        name: "input.ts",
      });

      assert.equal(returnType(output), "any");
    });
  }

  for (const [name, type] of [
    ["issue", "boolean"],
    ["hash", "boolean"],
    ["candidate", "boolean"],
    ["island", "boolean"],
    ["cancel", "boolean"],
    ["names", "string"],
    ["textual", "string"],
    ["listen", "Array"],
    ["summary", "number"],
  ]) {
    test(`KNOWN-BAD A16: ${name} is guessed as ${type}`, () => {
      const output = document(`function f(${name}) {}\n`);

      assert.deepEqual(paramTypes(output), { [name]: type });
    });
  }
});

describe("reach", () => {
  test("KNOWN-BAD A9: arrows and methods are skipped silently", () => {
    const source = "const f = () => 1;\nconst o = { m() {} };\nclass A { m() {} }\n";

    const result = runCli(source);

    assert.equal(result.status, 0);
    assert.deepEqual(documentedNames(result.output), []);
    assert.match(result.stdout, /JSDoc comments added/);
  });
});

describe("output and errors", () => {
  test("KNOWN-BAD A10: --dry-run puts the banner and an extra newline on stdout", () => {
    const result = runCli(EMPTY, { args: ["--dry-run"] });

    assert.equal(result.stdout, `${BANNER}${EMPTY_BLOCK}\n${EMPTY}\n`);
    assert.equal(result.stderr, "");
  });

  for (const name of ["input.js", "input.ts"]) {
    test(`KNOWN-BAD A11: a syntax error in ${name} prints a stack trace`, () => {
      const result = runCli("function (\n", { name });

      assert.equal(result.status, 1);
      assert.match(result.stderr, /^\s+at /m);
    });
  }

  test("KNOWN-BAD A11: success is reported when nothing was added", () => {
    const result = runCli("const x = 1;\n");

    assert.match(result.stdout, /JSDoc comments added/);
  });

  test("KNOWN-BAD A11: a folder prints a stack trace", () => {
    withTempDir((dir) => {
      const result = spawnCli([dir]);

      assert.equal(result.status, 1);
      assert.match(result.stderr, /EISDIR[\s\S]*^\s+at /m);
    });
  });

  test("KNOWN-BAD A12: only the first of several files is processed", () => {
    withTempDir((dir) => {
      const first = path.join(dir, "first.js");
      const second = path.join(dir, "second.js");
      fs.writeFileSync(first, EMPTY);
      fs.writeFileSync(second, EMPTY);

      const result = spawnCli([first, second]);

      assert.equal(result.status, 0);
      assert.equal(fs.readFileSync(first, "utf8"), `${EMPTY_BLOCK}\n${EMPTY}`);
      assert.equal(fs.readFileSync(second, "utf8"), EMPTY);
    });
  });
});

describe("file preservation", () => {
  test("KNOWN-BAD A13: CRLF becomes LF", () => {
    const output = document("function a() {\r\n  return 1;\r\n}\r\n");

    assert.equal(
      output,
      `${block("a", [], "number")}\nfunction a() {\n  return 1;\n}\n`
    );
  });

  test("KNOWN-BAD A13: CRLF becomes LF even with nothing to document", () => {
    assert.equal(document("const x = 1;\r\n"), "const x = 1;\n");
  });

  test("KNOWN-BAD A13: a BOM is dropped when the first statement is documented", () => {
    assert.equal(document(`\uFEFF${EMPTY}`), `${EMPTY_BLOCK}\n${EMPTY}`);
  });

  test("KNOWN-BAD A13: a documented function's signature is reformatted", () => {
    const output = document("function a(b,   c) {}\n");

    assert.ok(output.endsWith("\nfunction a(b, c) {}\n"));
  });

  test("KNOWN-BAD A13: an unchanged file is rewritten", () => {
    withTempDir((dir) => {
      const file = path.join(dir, "input.js");
      fs.writeFileSync(file, "const x = 1;\n");
      const past = new Date("2000-01-01T00:00:00Z");
      fs.utimesSync(file, past, past);

      spawnCli([file]);

      assert.ok(fs.statSync(file).mtimeMs > past.getTime());
    });
  });
});

describe("package", () => {
  const manifest = JSON.parse(
    fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")
  );

  test("KNOWN-BAD A17: --version is behind package.json", () => {
    const result = spawnCli(["--version"]);

    assert.equal(result.stdout, `${BANNER}1.0.0\n`);
    assert.notEqual(manifest.version, "1.0.0");
  });

  test("KNOWN-BAD A17: importing the main module runs the CLI", () => {
    const main = fileURLToPath(new URL(`../${manifest.main}`, import.meta.url));
    assert.equal(main, CLI_PATH);
    const script = `await import(${JSON.stringify(pathToFileURL(main).href)})`;

    const result = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", script],
      { encoding: "utf8" }
    );

    assert.equal(result.status, 1);
    assert.ok(result.stdout.startsWith(BANNER));
    assert.match(result.stderr, /missing required argument/);
  });

  test("KNOWN-BAD A17: metadata fields are missing", () => {
    for (const field of ["files", "repository", "bugs", "homepage"]) {
      assert.equal(manifest[field], undefined, field);
    }
  });

  test("KNOWN-BAD A19: */ is glued to the last line, with a blank line when there are no parameters", () => {
    const output = document(EMPTY);

    assert.ok(output.includes("description.\n\n * @returns"));
    assert.ok(output.includes("The result of a.*/\n"));
  });
});
