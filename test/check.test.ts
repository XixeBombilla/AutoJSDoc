// `--check` reports the functions a run would document, and writes nothing.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { fixtures, flagFixtures } from "./fixtures.ts";
import { BANNER, CLI_PATH, spawnCli, withTempDir } from "./helpers.ts";
import transform from "../src/transform.ts";

const MISSING = "function add(a, b) {\n  return a + b;\n}\n";
const CLEAN = "/** Adds. */\n" + MISSING;
const BROKEN = "function (\n";

/** Run `--check` on the named sources from inside a folder holding them. */
function check(files: Record<string, string | Buffer>, args: string[] = []) {
  return withTempDir((dir) => {
    for (const [name, source] of Object.entries(files)) {
      fs.writeFileSync(path.join(dir, name), source);
    }
    return spawnCli(["--check", ...args, ...Object.keys(files)], { cwd: dir });
  });
}

const total = (functions: string, files: string) =>
  `${functions} without JSDoc in ${files}\n`;

describe("--check", () => {
  test("exits 0 for a documented file, with only the total", () => {
    assert.deepEqual(check({ "a.js": CLEAN }), {
      status: 0,
      stdout: "",
      stderr: total("0 functions", "1 file"),
    });
  });

  test("exits 1 and lists what is missing, without the banner", () => {
    const result = check({ "a.js": MISSING });

    assert.deepEqual(result, {
      status: 1,
      stdout: "a.js:1 add\n",
      stderr: total("1 function", "1 file"),
    });
    assert.ok(!result.stderr.includes(BANNER));
  });

  for (const [title, file, source] of [
    ["a file that doesn't parse", "b.js", BROKEN],
    ["a file that isn't UTF-8", "b.js", Buffer.from([0xff, 0xfe, 0x00])],
  ] as const) {
    test(`exits 2 for ${title}`, () => {
      const result = check({ [file]: source });

      assert.equal(result.status, 2);
      assert.equal(result.stdout, "");
      assert.match(result.stderr, /^Error: .*b\.js/);
      assert.ok(result.stderr.endsWith(total("0 functions", "0 files; 1 file failed")));
    });
  }

  test("exits 2 for a missing file and for a folder", () => {
    for (const name of ["nope.js", "."]) {
      assert.equal(spawnCli(["--check", name]).status, 2, name);
    }
  });

  test("reports several files in order, and 2 wins over 1", () => {
    const result = check({ "a.js": MISSING, "b.js": BROKEN, "c.js": CLEAN, "d.js": MISSING });

    assert.equal(result.status, 2);
    assert.equal(result.stdout, "a.js:1 add\nd.js:1 add\n");
    assert.ok(result.stderr.endsWith(total("2 functions", "3 files; 1 file failed")));
  });

  test("names the file as typed, and one given twice once", () => {
    withTempDir((dir) => {
      fs.writeFileSync(path.join(dir, "a.js"), MISSING);
      const full = path.join(dir, "a.js");

      assert.equal(spawnCli(["--check", "./a.js", full], { cwd: dir }).stdout, "./a.js:1 add\n");
    });
  });

  test("covers more with --all-functions", () => {
    const source = "const f = () => 1;\nclass A {\n  m() {}\n}\n";

    assert.equal(check({ "a.js": source }).status, 0);
    const result = check({ "a.js": source }, ["--all-functions"]);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "a.js:1 f\na.js:3 m\n");
  });

  test("leaves out what a run skips on purpose", () => {
    const source =
      "/** Takes text. */\nfunction a(x: string): void;\nfunction a(x: any) {}\n" +
      "// @ts-ignore\nx(); function b() {}\n";

    assert.equal(check({ "a.ts": source }).status, 0);
  });

  for (const [title, source] of [
    ["LF", "// one\n\nfunction add() {}\n"],
    ["CRLF", "// one\r\n\r\nfunction add() {}\r\n"],
    ["a BOM", "\uFEFF// one\n\nfunction add() {}\n"],
    ["a shebang", "#!/usr/bin/env node\n\nfunction add() {}\n"],
    ["CR", "// one\r\rfunction add() {}\r"],
  ]) {
    test(`counts lines with ${title}`, () => {
      assert.equal(check({ "a.js": source }).stdout, "a.js:3 add\n");
    });
  }

  test("gives the line of the name, not of what stands above it", () => {
    const source = [
      "export",
      "function a() {}",
      "const b =",
      "  () => 1;",
      "class C {",
      "  @dec",
      "  d() {}",
      "}",
    ].join("\n");

    assert.equal(
      check({ "a.ts": source }, ["--all-functions"]).stdout,
      "a.ts:2 a\na.ts:3 b\na.ts:7 d\n"
    );
  });

  for (const [title, source, name] of [
    ["a default export", "export default function () {}", "default"],
    ["a default arrow", "export default () => 1;", "default"],
    ["module.exports", "module.exports = () => 1;", "module.exports"],
    ["a quoted key", "const o = { 'a-b'() {} };", "'a-b'"],
    ["a computed key", "const o = { [Symbol.iterator]() {} };", "[Symbol.iterator]"],
  ]) {
    test(`names ${title}`, () => {
      const result = check({ "a.js": source }, ["--all-functions"]);

      assert.equal(result.stdout, `a.js:1 ${name}\n`);
    });
  }

  test("escapes names that could forge lines or CI commands", () => {
    // Windows can't have a line break in a file name.
    const [name, shown] =
      process.platform === "win32" ? ["a##[x].js", "a##\\[x].js"] : ["a\n##[x].js", "a\\n##\\[x].js"];
    const result = check({ [name]: "const o = { ['\u202e']() {} };" }, ["--all-functions"]);

    assert.equal(result.stdout, `${shown}:1 ['\\u202e']\n`);
  });

  test("says nothing about what the parser recovered from", () => {
    const result = check({ "a.js": "/** A. */\nfunction f() { let x; let x; }\n" });

    assert.deepEqual([result.status, result.stderr], [0, total("0 functions", "1 file")]);
  });

  test("changes no file, its times or its folder, even a read-only one", () => {
    withTempDir((dir) => {
      const file = path.join(dir, "a.js");
      fs.writeFileSync(file, MISSING);
      fs.utimesSync(file, new Date(0), new Date(0));
      fs.chmodSync(file, 0o444);
      // A temp file would need a writable folder, and change its time.
      fs.utimesSync(dir, new Date(0), new Date(0));
      const before = fs.statSync(file).ctimeMs;

      const result = spawnCli(["--check", file]);

      assert.equal(result.status, 1);
      assert.equal(fs.readFileSync(file, "utf8"), MISSING);
      assert.equal(fs.statSync(file).mtimeMs, 0);
      assert.equal(fs.statSync(file).ctimeMs, before);
      assert.equal(fs.statSync(dir).mtimeMs, 0);
      assert.deepEqual(fs.readdirSync(dir), ["a.js"]);
    });
  });

  test("passes after a normal run", () => {
    withTempDir((dir) => {
      const file = path.join(dir, "a.ts");
      fs.writeFileSync(file, MISSING + "const f = () => 1;\n");

      assert.equal(spawnCli(["--check", "--all-functions", file]).status, 1);
      assert.equal(spawnCli(["--all-functions", file]).status, 0);
      assert.equal(spawnCli(["--check", "--all-functions", file]).status, 0);
    });
  });

  test("lists as many functions as a run adds blocks, on every fixture", () => {
    for (const [title, filename, source] of [...fixtures, ...flagFixtures]) {
      for (const allFunctions of [false, true]) {
        const { added, missing } = transform(source, { filename, allFunctions });
        assert.equal(missing.length, added, title);
      }
    }
  });

  for (const [title, args] of [
    ["-o", ["--check", "-o", "a.js"]],
    ["--overwrite", ["--overwrite", "--check", "a.js"]],
    ["--dry-run", ["--check", "--dry-run", "a.js"]],
    ["an unknown option", ["--check", "--nope", "a.js"]],
    ["no files", ["--check"]],
    ["a value for --check", ["--check=yes", "a.js"]],
  ] as const) {
    test(`is refused with exit 2: ${title}`, () => {
      withTempDir((dir) => {
        fs.writeFileSync(path.join(dir, "a.js"), MISSING);

        const result = spawnCli([...args], { cwd: dir });

        assert.equal(result.status, 2);
        assert.equal(result.stdout, "");
        assert.match(result.stderr, /^error: /);
        assert.equal(fs.readFileSync(path.join(dir, "a.js"), "utf8"), MISSING);
      });
    });
  }

  test("without --check, usage errors still exit 1", () => {
    for (const args of [[], ["--nope", "a.js"], ["--", "--check"], ["--dry-run"]]) {
      assert.equal(spawnCli(args).status, 1, args.join(" "));
    }
  });

  test("--help lists it, and exits 0 beside it", () => {
    const result = spawnCli(["--check", "--help"]);

    assert.equal(result.status, 0);
    assert.match(result.stdout, /--check +List functions without JSDoc/);
  });

  test("a closed pipe is no error, and the exit code stays", () => {
    withTempDir((dir) => {
      const file = path.join(dir, "a.js");
      const many = Array.from({ length: 20_000 }, (_, i) => `function f${i}() {}`);
      fs.writeFileSync(file, many.join("\n"));

      // `true` closes the pipe without reading it.
      const result = spawnSync(
        "/bin/sh",
        ["-c", '{ "$0" "$1" --check "$2"; echo "status $?" >&2; } | true', process.execPath, CLI_PATH, file],
        { encoding: "utf8", timeout: 30_000 }
      );

      if (process.platform === "win32") return;
      assert.equal(result.stderr, total("20000 functions", "1 file") + "status 1\n");
    });
  });
});
