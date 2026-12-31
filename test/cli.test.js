// Behaviour of v1 that must be kept. Current bugs live in known-bad.test.js.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  block,
  document,
  documentedNames,
  paramTypes,
  returnType,
  runCli,
  spawnCli,
  withTempDir,
} from "./helpers.js";

const example = (name) =>
  fileURLToPath(new URL(`../examples/${name}`, import.meta.url));

const ADD = "function add(a, b) {\n  return a + b;\n}\n";
const ADD_BLOCK = block(
  "add",
  [
    ["a", "any"],
    ["b", "any"],
  ],
  "number"
);

describe("command line", () => {
  test("writes the file in place and reports it", () => {
    const result = runCli(ADD);

    assert.equal(result.status, 0);
    assert.equal(result.output, `${ADD_BLOCK}\n${ADD}`);
    // Either stream: which one carries status messages is finding A10.
    const messages = result.stdout + result.stderr;
    assert.ok(messages.includes(`JSDoc comments added to ${result.file}`));
  });

  test("resolves a relative path against the working directory", () => {
    withTempDir((dir) => {
      fs.writeFileSync(path.join(dir, "input.js"), ADD);

      const result = spawnCli(["input.js"], { cwd: dir });

      assert.equal(result.status, 0);
      assert.equal(
        fs.readFileSync(path.join(dir, "input.js"), "utf8"),
        `${ADD_BLOCK}\n${ADD}`
      );
    });
  });

  test("--dry-run prints the result and leaves the file untouched", () => {
    const result = runCli(ADD, { args: ["--dry-run"] });

    assert.equal(result.status, 0);
    assert.equal(result.output, ADD);
    assert.ok(result.stdout.includes(`${ADD_BLOCK}\n${ADD}`));
  });

  for (const flag of ["-o", "--overwrite"]) {
    test(`${flag} replaces an existing block`, () => {
      const output = document(`/** Mine. */\n${ADD}`, {
        name: "input.ts",
        args: [flag],
      });

      assert.equal(output, `${ADD_BLOCK}\n${ADD}`);
    });
  }

  test("without -o an existing block in TypeScript is kept", () => {
    const source = `/** Mine. */\n${ADD}`;

    assert.equal(document(source, { name: "input.ts" }), source);
  });

  test("a second default run changes nothing", () => {
    const once = document(ADD, { name: "input.ts" });

    assert.equal(document(once, { name: "input.ts" }), once);
  });

  for (const flag of ["--version", "-V"]) {
    test(`${flag} prints a version and exits 0`, () => {
      const result = spawnCli([flag]);

      assert.equal(result.status, 0);
      assert.match(result.stdout, /^\d+\.\d+\.\d+$/m);
    });
  }

  test("a missing file exits 1 and names it", () => {
    withTempDir((dir) => {
      const file = path.join(dir, "nope.js");

      const result = spawnCli([file]);

      assert.equal(result.status, 1);
      assert.ok(result.stderr.includes(`Error: File not found - ${file}`));
      assert.equal(fs.existsSync(file), false);
    });
  });

  test("a missing argument exits 1", () => {
    const result = spawnCli([]);

    assert.equal(result.status, 1);
    assert.match(result.stderr, /missing required argument/);
  });

  test("a syntax error exits 1 and leaves the file untouched", () => {
    for (const name of ["input.js", "input.ts"]) {
      const result = runCli("function (\n", { name });

      assert.equal(result.status, 1);
      assert.equal(result.output, "function (\n");
    }
  });
});

describe("languages", () => {
  test("TypeScript files are parsed, annotations left alone", () => {
    const source = "function greet(name: string) {\n  return name;\n}\n";

    const output = document(source, { name: "input.ts" });

    assert.ok(output.endsWith(`*/\n${source}`));
    assert.deepEqual(documentedNames(output), ["greet"]);
  });

  for (const name of ["input.js", "input.jsx"]) {
    test(`JSX in ${name}`, () => {
      const source =
        "function Title(props) {\n  return <h1 {...props}>{props.text}</h1>;\n}\n";

      const output = document(source, { name });

      assert.equal(
        output,
        `${block("Title", [["props", "any"]], "any")}\n${source}`
      );
    });
  }
});

describe("formatting that survives", () => {
  test("tabs, spacing and a missing final newline", () => {
    const source = "const  x=1\n\nfunction a() {\n\treturn  x\n}";

    const output = document(source);

    assert.equal(
      output,
      `const  x=1\n\n${block("a", [], "any")}\nfunction a() {\n\treturn  x\n}`
    );
  });

  test("a file with no functions, with a BOM and LF endings", () => {
    const source = "\uFEFFconst x = 1;\n";

    assert.equal(document(source), source);
  });

  test("an empty file", () => {
    assert.equal(document(""), "");
  });
});

describe("golden output", () => {
  for (const name of ["example.js", "example.ts"]) {
    test(`examples/${name} with -o is byte-identical`, () => {
      const expected = fs.readFileSync(example(name));

      withTempDir((dir) => {
        const file = path.join(dir, name);
        fs.writeFileSync(file, expected);

        const result = spawnCli([file, "-o"]);

        assert.equal(result.status, 0);
        assert.deepEqual(fs.readFileSync(file), expected);
      });
    });
  }
});

describe("which functions are documented", () => {
  const cases = [
    ["a top-level declaration", "function top() {}\n", ["top"]],
    ["nested in an arrow", "const f = () => { function inArrow() {} };\n", ["inArrow"]],
    ["nested in an if", "if (x) { function inIf() {} }\n", ["inIf"]],
    ["nested in a class method", "class A { m() { function inMethod() {} } }\n", ["inMethod"]],
    ["nested in a function declaration", "function outer() { function inner() {} }\n", ["outer"]],
    [
      "nested deeper in a function declaration",
      "function outer() { const g = () => { function a() {} }; class B { m() { function b() {} } } }\n",
      ["outer"],
    ],
    ["an arrow", "const arrow = () => 1;\n", []],
    ["a function expression", "const f = function named() {};\n", []],
    ["an object method", "const o = { m() {} };\n", []],
    ["a class method", "class A { m() {} }\n", []],
  ];

  for (const [title, source, names] of cases) {
    test(title, () => {
      assert.deepEqual(documentedNames(document(source)), names);
    });
  }
});

describe("parameter types guessed from names", () => {
  const guesses = {
    number: ["num", "count", "total", "sum", "amount", "Num"],
    string: ["str", "text", "message", "name"],
    boolean: ["is", "has", "can", "should", "IS_OK"],
    Array: ["arr", "list", "items", "values"],
    Function: ["cb", "callback", "fn", "handler"],
    any: ["value", "x", "_count"],
  };

  for (const [type, names] of Object.entries(guesses)) {
    test(type, () => {
      const output = document(`function f(${names.join(", ")}) {}\n`);

      assert.deepEqual(
        paramTypes(output),
        Object.fromEntries(names.map((name) => [name, type]))
      );
    });
  }
});

describe("return types", () => {
  // Kinds v1 gets right, or deliberately leaves as `any`. Wrong ones are in
  // known-bad.test.js.
  const cases = [
    ["no return", "{}", "void"],
    ["a bare return", "{ return; }", "void"],
    ["a number literal", "{ return 1; }", "number"],
    ["a string literal", "{ return 's'; }", "string"],
    ["a boolean literal", "{ return true; }", "boolean"],
    ["arithmetic", "{ return x * 2; }", "number"],
    ["an array", "{ return [1]; }", "Array"],
    ["an object", "{ return {}; }", "Object"],
    ["an arrow function", "{ return () => 1; }", "Function"],
    ["a function expression", "{ return function () {}; }", "Function"],
    ["an identifier", "{ return x; }", "any"],
    ["a logical expression", "{ return x || 1; }", "any"],
  ];

  for (const [title, body, type] of cases) {
    test(`${title} gives ${type}`, () => {
      assert.equal(returnType(document(`function f(x) ${body}\n`)), type);
    });
  }
});
