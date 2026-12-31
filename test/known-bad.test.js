// What v1 does wrong today, asserted as it is. Each title names the finding in
// docs/AUDIT.md; only the task that fixes a finding may flip its tests.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import {
  BANNER,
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
    assert.match(result.stderr, /^No changes to /m);
  });

  test("A9: --all-functions documents them", () => {
    const result = runCli(SOURCE, { args: ["--all-functions"] });

    assert.equal(result.status, 0);
    assert.deepEqual(documentedNames(result.output), ["f", "m", "m"]);
  });
});

describe("output and errors", () => {
  test("A10: --dry-run puts only the code on stdout, status on stderr", () => {
    const result = runCli(EMPTY, { args: ["--dry-run"] });

    assert.equal(result.stdout, `${EMPTY_BLOCK}\n${EMPTY}`);
    assert.ok(result.stderr.startsWith(BANNER));
  });

  for (const name of ["input.js", "input.ts"]) {
    test(`A11: a syntax error in ${name} is one line with its position`, () => {
      const result = runCli("function (\n", { name });

      assert.equal(result.status, 1);
      assert.equal(result.stdout, "");
      assert.equal(result.stderr, `Error: ${result.file}:1:10 Unexpected token\n`);
      assert.equal(result.output, "function (\n");
    });
  }

  test("A11: nothing to add says so and exits 0", () => {
    const result = runCli("const x = 1;\n");

    assert.equal(result.status, 0);
    assert.equal(result.stdout, "");
    assert.equal(result.stderr, `${BANNER}No changes to ${result.file}\n`);
  });

  test("A11: a folder is a one-line error", () => {
    withTempDir((dir) => {
      const result = spawnCli([dir]);

      assert.equal(result.status, 1);
      assert.equal(result.stderr, `Error: ${dir} is a folder, not a file.\n`);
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
    assert.deepEqual(manifest.files, ["bin", "src"]);
  });
});
