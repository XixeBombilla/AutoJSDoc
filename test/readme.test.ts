// What the README copies from elsewhere must stay equal to it.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { spawnCli } from "./helpers.ts";

const read = (file: string) =>
  fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");
const readme = read("README.md");

test("the README's workflows are the files in examples/workflows/", () => {
  const blocks = [...readme.matchAll(/^```yaml\n(.*?)^```$/gms)].map(([, block]) => block);
  const files = fs.readdirSync(new URL("../examples/workflows/", import.meta.url)).sort();
  assert.deepEqual(blocks, files.map((file) => read(`examples/workflows/${file}`)));
});

test("the README's options table lists every option in --help", () => {
  const { stdout } = spawnCli(["--help"]);
  const inHelp = [...stdout.matchAll(/^ {2}(-.+?)(?: {2}|$)/gm)].map(([, option]) => option);
  const table = readme.split("\n## Options\n")[1].split("\n## ")[0];
  const inTable = [...table.matchAll(/^\| `(-[^`]+)` \|/gm)].map(([, option]) => option);
  assert.ok(inHelp.length > 0);
  assert.deepEqual(inTable.sort(), inHelp.sort());
});
