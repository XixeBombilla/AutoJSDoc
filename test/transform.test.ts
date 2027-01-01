import assert from "node:assert/strict";
import { describe, test } from "node:test";
import transform from "../src/transform.ts";
import { block } from "./helpers.ts";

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
      removed: 0,
      errors: [],
      missing: [{ name: "add", line: 1 }],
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
      removed: 0,
      errors: [],
      missing: [],
    });
  });

  test("keeps a JavaScript block without overwrite", () => {
    const source = `/** Mine. */\n${ADD}`;

    assert.deepEqual(transform(source, { filename: "input.js" }), {
      code: source,
      added: 0,
      replaced: 0,
      removed: 0,
      errors: [],
      missing: [],
    });
  });

  test("a block rewritten as it was is not counted as replaced", () => {
    const source = `${ADD_BLOCK}\n${ADD}`;

    assert.deepEqual(
      transform(source, { filename: "input.js", overwrite: true }),
      { code: source, added: 0, replaced: 0, removed: 0, errors: [], missing: [] }
    );
  });

  test("leaves a file with no functions as it was", () => {
    const source = "const x = 1;\n";

    assert.deepEqual(transform(source, { filename: "input.js" }), {
      code: source,
      added: 0,
      replaced: 0,
      removed: 0,
      errors: [],
      missing: [],
    });
  });
});
