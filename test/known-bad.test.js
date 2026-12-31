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
  runCli,
  spawnCli,
  withTempDir,
} from "./helpers.js";

const EMPTY = "function a() {}\n";
const EMPTY_BLOCK = block("a");

describe("reach", () => {
  const SOURCE =
    "const f = () => 1;\nconst o = { m() {} };\nclass A { m() {} }\n";

  test("A9: arrows and methods are left alone by default", () => {
    const result = runCli(SOURCE);

    assert.equal(result.status, 0);
    assert.deepEqual(documentedNames(result.output), []);
    assert.match(result.stdout, /JSDoc comments added/);
  });

  test("A9: --all-functions documents them", () => {
    const result = runCli(SOURCE, { args: ["--all-functions"] });

    assert.equal(result.status, 0);
    assert.deepEqual(documentedNames(result.output), ["f", "m", "m"]);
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
});
