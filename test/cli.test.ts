// Behaviour of v1 that must be kept, and of the command line since.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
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
} from "./helpers.ts";
import { v1Block } from "./v1.ts";

const example = (name: string) =>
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
    assert.ok(result.stderr.includes(`JSDoc comments added to ${result.file}`));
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

describe("messages", () => {
  const report = (source: string, args: string[] = []) => {
    const result = runCli(source, { args });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, "");
    assert.ok(result.stderr.startsWith(BANNER));
    return { ...result, message: result.stderr.slice(BANNER.length) };
  };

  test("success counts what is new and what was replaced", () => {
    const { message, file } = report(`/** Mine. */\n${ADD}function b() {}\n`, [
      "-o",
    ]);

    assert.equal(
      message,
      `✅ JSDoc comments added to ${file}: 1 new, 1 replaced\n`
    );
  });

  test("a run that only replaces does not claim to have added", () => {
    const { message, file } = report(`/** Mine. */\n${ADD}`, ["-o"]);

    assert.equal(message, `✅ JSDoc comments replaced in ${file}: 1 replaced\n`);
  });

  test("a run that only removes 1.x leftovers says so", () => {
    const leftover = v1Block("add", ["a", "b"], "number");
    const source = `${ADD_BLOCK}\n${ADD.replace("function ", `function ${leftover}\n`)}`;

    const { message, file, output } = report(source, ["-o"]);

    assert.equal(output, `${ADD_BLOCK}\n${ADD}`);
    assert.equal(
      message,
      `✅ Old generated comments removed from ${file}: 1 old removed\n`
    );
  });

  test("-o that writes back the same code reports no changes", () => {
    const { message, file } = report(`${ADD_BLOCK}\n${ADD}`, ["-o"]);

    assert.equal(message, `No changes to ${file}\n`);
  });

  test("new.target at the top level gives no warning", () => {
    const { message, file } = report("const t = new.target;\n");

    assert.equal(message, `No changes to ${file}\n`);
  });

  test("a dry run says the file was not written", () => {
    const changed = runCli(ADD, { args: ["--dry-run"] });
    const same = runCli("const x = 1;\n", { args: ["--dry-run"] });

    assert.equal(
      changed.stderr,
      `${BANNER}Dry run: ${changed.file} not written (1 new)\n`
    );
    assert.equal(same.stderr, `${BANNER}Dry run: no changes to ${same.file}\n`);
    assert.equal(same.stdout, "const x = 1;\n");
  });

  for (const name of ["input.js", "input.ts"]) {
    test(`a syntax error in ${name} is one line with its position`, () => {
      const result = runCli("function (\n", { name });

      assert.equal(result.status, 1);
      assert.equal(result.stdout, "");
      assert.equal(result.stderr, `${BANNER}Error: ${result.file}:1:10 Unexpected token\n`);
    });
  }

  test("a folder is a one-line error", () => {
    withTempDir((dir) => {
      const result = spawnCli([dir]);

      assert.equal(result.status, 1);
      assert.equal(result.stderr, `${BANNER}Error: ${dir} is a folder, not a file.\n`);
    });
  });

  test("errors the parser recovered from are warned about", () => {
    const source = "let a = 1;\nlet a = 2;\nlet a = 3;\nfunction f() {}\n";

    const result = runCli(source);

    assert.equal(result.status, 0);
    assert.ok(
      result.stderr.includes(
        `Warning: ${result.file}:2:5 Identifier 'a' has already been declared. (and 1 more)\n`
      ),
      result.stderr
    );
  });

  // Valid TypeScript that Babel 8 reports as declaring a name twice.
  for (const [title, name, source] of [
    [
      "a class also declared global",
      "a.ts",
      "export {};\nclass X {}\ndeclare global {\n  var X: number;\n}\n",
    ],
    [
      "a variable also exported as a namespace",
      "a.d.ts",
      "declare var debug: any;\nexport = debug;\nexport as namespace debug;\n",
    ],
  ]) {
    test(`${title} is not warned about`, () => {
      const result = runCli(`${source}function f() {}\n`, { name });

      assert.equal(result.status, 0);
      assert.doesNotMatch(result.stderr, /Warning/);
      assert.match(result.output, /f - Automatically generated/);
    });
  }

  test("other errors in TypeScript are still warned about", () => {
    const source = "let a = 1;\nlet a = 2;\nvar x = 010;\n";

    const result = runCli(source, { name: "A.TS" });

    assert.equal(result.status, 0);
    assert.match(result.stderr, /Warning: .*A\.TS:3:9 [^(\n]*\n/);
  });
});

describe("package", () => {
  const manifest = JSON.parse(
    fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")
  ) as {
    version: string;
    main?: string;
    exports?: unknown;
    repository: { url: string };
    bugs: { url: string };
    homepage: string;
    files: string[];
  };

  test("A17: --version matches package.json", () => {
    const result = spawnCli(["--version"]);

    assert.equal(result.stdout, `${manifest.version}\n`);
    assert.equal(result.stderr, "");
  });

  test("A17: there is no main module to import", () => {
    assert.equal(manifest.main, undefined);
    assert.equal(manifest.exports, undefined);
  });

  test("A17: metadata points at the repository and lists the files", () => {
    const url = "https://github.com/XixeBombilla/AutoJSDoc";

    assert.equal(manifest.repository.url, `git+${url}.git`);
    assert.equal(manifest.bugs.url, `${url}/issues`);
    assert.equal(manifest.homepage, `${url}#readme`);
    assert.deepEqual(manifest.files, ["dist", "CHANGELOG.md"]);
  });
});

describe("output and failures", () => {
  test("--dry-run prints exactly the bytes a normal run writes", () => {
    for (const source of [ADD, `\uFEFF${ADD.replaceAll("\n", "\r\n")}`, "x()"]) {
      const written = document(source);

      const dry = runCli(source, { args: ["--dry-run"] });

      assert.equal(dry.stdout, written);
    }
  });

  test("a dry run of more than 1 MB through a pipe is complete", () => {
    const source = `// ${"x".repeat(2_000_000)}\n${ADD}`;

    withTempDir((dir) => {
      const file = path.join(dir, "big.js");
      fs.writeFileSync(file, source);

      const result = spawnCli([file, "--dry-run"], { maxBuffer: 2 ** 24 });

      assert.equal(result.status, 0);
      assert.equal(result.stdout.length, source.length + ADD_BLOCK.length + 1);
      assert.ok(result.stdout.endsWith(ADD));
    });
  });

  test("a reader that stops early causes no stack trace", () => {
    withTempDir((dir) => {
      const file = path.join(dir, "big.js");
      fs.writeFileSync(file, `// ${"x".repeat(2_000_000)}\n${ADD}`);
      const script = '"$0" "$1" "$2" --dry-run | head -c 1';

      const result = spawnSync(
        "sh",
        ["-c", script, process.execPath, CLI_PATH, file],
        { encoding: "utf8", timeout: 30_000 }
      );

      assert.doesNotMatch(result.stderr, /EPIPE|^\s+at /m);
    });
  });

  const noPermissions =
    process.platform === "win32" || process.getuid?.() === 0;

  for (const [title, mode, args] of [
    ["an unreadable file", 0o000, []],
    ["a read-only file", 0o444, []],
  ] satisfies [string, number, string[]][]) {
    test(`${title} is a one-line error`, { skip: noPermissions }, () => {
      withTempDir((dir) => {
        const file = path.join(dir, "input.js");
        fs.writeFileSync(file, ADD, { mode });

        const result = spawnCli([file, ...args]);

        assert.equal(result.status, 1);
        assert.ok(
          result.stderr.endsWith(`Error: Permission denied - ${file}\n`),
          result.stderr
        );
        assert.doesNotMatch(result.stderr, /^\s+at /m);
      });
    });
  }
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
  ] satisfies [string, string, string[]][];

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
  // Kinds v1 gets right, or deliberately leaves as `any`.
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
