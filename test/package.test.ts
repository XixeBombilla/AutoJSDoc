// What `npm publish` would ship: the tarball's contents, and the command unpacked from it.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { block, documentedNames } from "./helpers.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

interface Manifest {
  version: string;
  bin: { autojsdoc: string };
  dependencies?: Record<string, string>;
}

const manifestIn = (folder: string) =>
  JSON.parse(fs.readFileSync(path.join(folder, "package.json"), "utf8")) as Manifest;

/**
 * Pack a copy of the repository into `folder`, offline, and return the tarball's
 * name. A copy, because npm 10 (Node 22) runs `prepare` even with
 * `--ignore-scripts`, which would delete `dist/` under the other test files.
 */
function pack(folder: string) {
  const npm = process.env.npm_execpath;
  assert.ok(npm, "run through npm test");

  const copy = path.join(folder, "repository");
  const modules = path.join(ROOT, "node_modules");
  // Windows may hand the filter `\\?\` paths.
  const inRoot = (source: string) =>
    path.relative(path.toNamespacedPath(ROOT), path.toNamespacedPath(source));
  fs.cpSync(ROOT, copy, {
    recursive: true,
    filter: (source) => !["node_modules", ".git"].includes(inRoot(source)),
  });
  // For that `prepare`. A junction needs no rights on Windows.
  fs.symlinkSync(modules, path.join(copy, "node_modules"), "junction");

  execFileSync(
    process.execPath,
    [
      npm,
      "pack",
      "--ignore-scripts",
      "--offline",
      "--no-update-notifier",
      `--cache=${path.join(folder, "cache")}`,
      `--pack-destination=${folder}`,
    ],
    { cwd: copy, stdio: "pipe", timeout: 120_000 }
  );
  return `autojsdoc-${manifestIn(ROOT).version}.tgz`;
}

/** Copy the runtime dependencies, and theirs, from this repository's install. */
function addDependencies(root: string) {
  const wanted = Object.keys(manifestIn(root).dependencies ?? {});
  // The list grows while it is walked.
  for (const name of wanted) {
    const target = path.join(root, "node_modules", name);
    if (fs.existsSync(target)) continue;
    fs.cpSync(path.join(ROOT, "node_modules", name), target, { recursive: true });
    wanted.push(...Object.keys(manifestIn(target).dependencies ?? {}));
  }
}

describe("the packed package", () => {
  // Outside the repository, so nothing resolves from its node_modules.
  let folder: string;
  let files: string[];
  let installed: string;

  before(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), "autojsdoc-pack-"));
    const tarball = pack(folder);
    // Relative names: GNU tar reads `C:` as a host.
    const tar = (flags: string) =>
      execFileSync("tar", [flags, tarball], { cwd: folder, encoding: "utf8" });
    files = tar("-tzf").split(/\r?\n/).filter(Boolean).sort();
    tar("-xzf");
    installed = path.join(folder, "package");
    addDependencies(installed);
  });

  after(() => fs.rmSync(folder, { recursive: true, force: true }));

  /** Run the packed command on `sources`, written into a fresh project. */
  function run(sources: Record<string, string>, ...flags: string[]) {
    const project = fs.mkdtempSync(path.join(folder, "project-"));
    const names = Object.keys(sources);
    for (const name of names) fs.writeFileSync(path.join(project, name), sources[name]);

    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [path.join(installed, manifestIn(installed).bin.autojsdoc), ...flags, ...names],
      { cwd: project, encoding: "utf8", timeout: 30_000 }
    );
    const read = (name: string) => fs.readFileSync(path.join(project, name), "utf8");
    return { status, stdout, stderr, read };
  }

  const JS = "function add(a = 1, b = 2) {\n  return a + b;\n}\n";
  const JS_BLOCK = block("add", [["a", "number", "[a=1]"], ["b", "number", "[b=2]"]], "number");
  const TS = "function greet(name: string): string {\n  return name;\n}\n";
  const TS_BLOCK = block("greet", [["name", "string"]], "string");

  test("holds the built command and its papers, nothing else", () => {
    const built = fs
      .readdirSync(path.join(ROOT, "src"))
      .map((name) => `dist/${name.replace(/\.ts$/, ".js")}`);
    const expected = ["CHANGELOG.md", "LICENSE", "README.md", "package.json", ...built];

    assert.deepEqual(files, expected.map((name) => `package/${name}`).sort());
  });

  test("starts its command with a line a Unix shell can read", () => {
    const bin = path.join(installed, manifestIn(installed).bin.autojsdoc);

    assert.ok(fs.readFileSync(bin, "utf8").startsWith("#!/usr/bin/env node\n"));
  });

  test("--version prints the packed version", () => {
    const { status, stdout, stderr } = run({}, "--version");

    assert.equal(status, 0, stderr);
    assert.equal(stdout, `${manifestIn(ROOT).version}\n`);
  });

  for (const [name, source, expected] of [
    ["input.js", JS, JS_BLOCK],
    ["input.ts", TS, TS_BLOCK],
    ["input.tsx", `${TS}export const View = () => <p>hi</p>;\n`, TS_BLOCK],
  ]) {
    test(`documents ${name}`, () => {
      const result = run({ [name]: source });

      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.read(name), `${expected}\n${source}`);
    });
  }

  test("-o replaces a block", () => {
    const result = run({ "input.js": `/** Old. */\n${JS}` }, "-o");

    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.read("input.js"), `${JS_BLOCK}\n${JS}`);
  });

  test("--dry-run prints the result and writes nothing", () => {
    const result = run({ "input.js": JS }, "--dry-run");

    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, `${JS_BLOCK}\n${JS}`);
    assert.equal(result.read("input.js"), JS);
  });

  test("--all-functions documents an arrow", () => {
    const result = run({ "input.js": "const one = () => 1;\n" }, "--all-functions");

    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(documentedNames(result.read("input.js")), ["one"]);
  });

  test("--check lists what is missing and writes nothing", () => {
    const result = run({ "input.js": JS }, "--check");

    assert.equal(result.status, 1, result.stderr);
    assert.equal(result.stdout, "input.js:1 add\n");
    assert.equal(result.read("input.js"), JS);
  });

  test("documents two files", () => {
    const result = run({ "a.js": JS, "b.ts": TS });

    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.read("a.js"), `${JS_BLOCK}\n${JS}`);
    assert.equal(result.read("b.ts"), `${TS_BLOCK}\n${TS}`);
  });
});
