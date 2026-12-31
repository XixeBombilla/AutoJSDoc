import assert from "node:assert/strict";
import { describe, test } from "node:test";
import transform from "../src/transform.js";
import { block } from "./helpers.js";

const ADD = "function add(a, b) {\n  return a + b;\n}\n";
const ADD_BLOCK = block(
  "add",
  [
    ["a", "any"],
    ["b", "any"],
  ],
  "number"
);

describe("transform", () => {
  test("documents a JavaScript file", () => {
    assert.deepEqual(transform(ADD, { filename: "input.js" }), {
      code: `${ADD_BLOCK}\n${ADD}`,
      added: 1,
      replaced: 0,
    });
  });

  test("parses a TypeScript file by its name", () => {
    const source = "function greet(name: string) {\n  return name;\n}\n";

    const result = transform(source, { filename: "input.ts" });

    assert.ok(result.code.endsWith(`*/\n${source}`));
    assert.equal(result.added, 1);
    assert.equal(result.replaced, 0);
    assert.throws(() => transform(source, { filename: "input.js" }));
  });

  test("counts added and replaced blocks with overwrite", () => {
    const source = `/** Mine. */\n${ADD}\nfunction b() {}\n`;

    const result = transform(source, { filename: "input.ts", overwrite: true });

    assert.equal(result.added, 1);
    assert.equal(result.replaced, 1);
    assert.ok(!result.code.includes("Mine."));
  });

  test("a block kept without overwrite is not counted", () => {
    const source = `/** Mine. */\n${ADD}`;

    assert.deepEqual(transform(source, { filename: "input.ts" }), {
      code: source,
      added: 0,
      replaced: 0,
    });
  });

  // Finding A1: JSDoc in a JavaScript file is replaced without overwrite.
  test("counts a JavaScript block lost without overwrite as replaced", () => {
    const result = transform(`/** Mine. */\n${ADD}`, { filename: "input.js" });

    assert.equal(result.added, 0);
    assert.equal(result.replaced, 1);
  });

  test("leaves a file with no functions as it was", () => {
    const source = "const x = 1;\n";

    assert.deepEqual(transform(source, { filename: "input.js" }), {
      code: source,
      added: 0,
      replaced: 0,
    });
  });
});
