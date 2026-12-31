// Exported functions, and the blocks 1.x left behind (audit finding A5).
import type { CompareOptions } from "./safety.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { block, documentedNames } from "./helpers.ts";
import { assertSafe } from "./safety.ts";
import { v1Block, v1Output } from "./v1.ts";

const run = (source: string, options?: CompareOptions) =>
  assertSafe(source, { filename: "a.js", ...options });
const NEW = block("a");
const ASYNC = block("a", [], "Promise<void>");

/** What an empty function gives back, by its header. */
const gives = (source: string) => {
  if (source.includes("function*")) return "Generator";
  return /\basync\b/.test(source) ? "Promise<void>" : "void";
};
const HAND = "/** Mine. */";
const OLD = v1Block("a");
const IN = v1Block("a", [], "void", "");

/** -o on `source`, which must give `expected`, and nothing without -o. */
function overwrites(
  source: string,
  expected: string,
  options?: CompareOptions
) {
  const plain = run(source, options);
  assert.equal(plain.code, source, "changed without -o");

  const result = run(source, { ...options, overwrite: true });
  assert.equal(result.code, expected);
  return result;
}

describe("a new block goes above the export", () => {
  for (const [source, name = "a"] of [
    ["export function a() {}\n"],
    ["export async function a() {}\n"],
    ["export default function a() {}\n"],
    ["export default async function a() {}\n"],
    ["export default function () {}\n", "anonymousFunction"],
    ["export default async function () {}\n", "anonymousFunction"],
    ["export default function* () {}\n", "anonymousFunction"],
    ["export\ndefault\nfunction a() {}\n"],
    ["export /* note */ function a() {}\n"],
    ["export // note\nfunction a() {}\n"],
  ]) {
    test(JSON.stringify(source), () => {
      for (const overwrite of [false, true]) {
        const result = run(source, { overwrite });

        const expected = block(name, [], gives(source));
        assert.equal(result.code, `${expected}\n${source}`);
        assert.equal(result.added, 1);
      }
    });
  }

  test("and above a directive there", () => {
    const source = "// @ts-ignore\nexport function a() {}\n";

    const { code } = run(source, { filename: "a.ts" });

    assert.equal(code, `${NEW}\n${source}`);
  });

  test("in CRLF and indented", () => {
    const source =
      "namespace N {\r\n  export function a() {}\r\n}\r\n";
    const indented = NEW.replace(/\n(?=.)/g, "\n  ").replaceAll("\n", "\r\n");

    const { code } = run(source, { filename: "a.ts" });

    assert.equal(
      code,
      `namespace N {\r\n  ${indented}\r\n  export function a() {}\r\n}\r\n`
    );
  });

  test("for each of two exports on one line", () => {
    const source = "export function a() {} export function b() {}\n";

    const { code } = run(source);

    assert.deepEqual(documentedNames(code), ["a", "b"]);
    assert.equal(
      code,
      `${NEW}\nexport function a() {} ${block("b")}\nexport function b() {}\n`
    );
  });

  test("not below documented TypeScript overload signatures", () => {
    const overloads = `${HAND}\nexport function a(x: string): void;\nexport function a(x: number): void;\n`;
    const source = `${overloads}export function a(x: any) {}\n`;

    for (const overwrite of [false, true]) {
      assert.equal(run(source, { filename: "a.ts", overwrite }).code, source);
    }
  });

  test("near decorated classes", () => {
    const source = "@dec\nexport class A {}\nexport function a() {}\n";

    const { code } = run(source, { filename: "a.ts" });

    assert.equal(
      code,
      `@dec\nexport class A {}\n${NEW}\nexport function a() {}\n`
    );
  });
});

describe("docs above export are the function's", () => {
  for (const after of ["function a() {}\n", "default async function a() {}\n"]) {
    test(JSON.stringify(after), () => {
      const source = `${HAND}\nexport ${after}`;

      const docs = after.includes("async") ? ASYNC : NEW;
      const result = overwrites(source, `${docs}\nexport ${after}`, {
        replaces: [HAND],
      });

      assert.equal(result.replaced, 1);
      assert.equal(result.added, 0);
    });
  }

  test("above a directive too", () => {
    const rest = "// @ts-ignore\nexport function a() {}\n";

    overwrites(`${HAND}\n${rest}`, `${NEW}\n${rest}`, { replaces: [HAND] });
  });
});

describe("docs between export and function", () => {
  test("count, and -o moves them above export", () => {
    const result = overwrites(
      `export ${HAND} function a() {}\n`,
      `${NEW}\nexport function a() {}\n`,
      { moves: [0] }
    );

    assert.equal(result.replaced, 1);
  });

  test("move above a directive, leaving other comments", () => {
    overwrites(
      `// @ts-ignore\nexport default /* k */ ${HAND}\n// why\nfunction a() {}\n`,
      `${NEW}\n// @ts-ignore\nexport default /* k */\n// why\nfunction a() {}\n`,
      { moves: [0] }
    );
  });

  test("only the nearest hand-written one is replaced", () => {
    overwrites(
      `export /** One. */ ${HAND} function a() {}\n`,
      `${NEW}\nexport /** One. */ function a() {}\n`,
      { moves: [1] }
    );
  });

  test("an old block before the hand-written one is taken out too", () => {
    overwrites(
      `export ${OLD}\nfunction ${IN}\na() {}\n`.replace(
        "\nfunction ",
        `\n${HAND}\nfunction `
      ),
      `${NEW}\nexport function a() {}\n`,
      { removes: [0, 2], moves: [1] }
    );
  });

  test("stay when other docs sit above export", () => {
    const rest = "export /** Also. */ function a() {}\n";

    overwrites(`${HAND}\n${rest}`, `${NEW}\n${rest}`, { replaces: [HAND] });
  });

  test("a file-level block there is not documentation", () => {
    const source = "export /** @license MIT */ function a() {}\n";

    assert.equal(run(source).code, `${NEW}\n${source}`);
  });
});

describe("docs between async and function", () => {
  for (const before of ["export async ", "export default async ", "async "]) {
    test(JSON.stringify(before), () => {
      const result = overwrites(
        `${before}${HAND} function a() {}\n`,
        `${ASYNC}\n${before}function a() {}\n`,
        { moves: [0] }
      );

      assert.equal(result.replaced, 1);
      assert.equal(result.added, 0);
    });
  }

  test("after another comment", () => {
    overwrites(
      `export async /* k */ ${HAND} function a() {}\n`,
      `${ASYNC}\nexport async /* k */ function a() {}\n`,
      { moves: [0] }
    );
  });

  test("comments after function are not docs", () => {
    const source = `async function ${HAND} a() {}\n`;

    for (const overwrite of [false, true]) {
      assert.equal(run(source, { overwrite }).code, `${ASYNC}\n${source}`);
    }
  });
});

describe("leftover parameter types", () => {
  const NAMES = [
    ["numA", "number"],
    ["COUNT", "number"],
    ["total", "number"],
    ["summary", "number"],
    ["amount", "number"],
    ["str", "string"],
    ["textual", "string"],
    ["message", "string"],
    ["names", "string"],
    ["isOpen", "boolean"],
    ["hash", "boolean"],
    ["cancel", "boolean"],
    ["should", "boolean"],
    ["arr", "Array"],
    ["listen", "Array"],
    ["items", "Array"],
    ["values", "Array"],
    ["cb", "Function"],
    ["callback", "Function"],
    ["fn", "Function"],
    ["handler", "Function"],
    ["undefined", "any"],
    ["id", "any"],
  ];
  const leftover = (name: string, type: string) =>
    v1Block("a", [name]).replace("{any}", `{${type}}`);

  for (const [name, type] of NAMES) {
    test(`1.x typed ${name} as ${type}; another type was written by hand`, () => {
      const taken = `function ${leftover(name, type)} a() {}\n`;
      const other = type === "string" ? "any" : "string";
      const kept = `function ${leftover(name, other)} a() {}\n`;

      assert.equal(
        run(taken, { overwrite: true, removes: [0] }).code,
        `${NEW}\nfunction a() {}\n`
      );
      assert.equal(run(kept, { overwrite: true }).code, `${NEW}\n${kept}`);
    });
  }
});

describe("what 1.x left behind", () => {
  for (const { title, filename, output, original, ...taken } of v1Output) {
    test(`${title}: left alone, or one block above each export`, () => {
      for (const crlf of [false, true]) {
        const convert = (text: string) =>
          crlf ? text.replaceAll("\n", "\r\n") : text;
        const source = convert(output);

        assert.equal(run(source, { filename }).code, source);
        const result = run(source, { ...taken, filename, overwrite: true });
        const fresh = run(convert(original), { filename });
        assert.equal(result.code, fresh.code);
      }
    });
  }

  test("a block above export and one after it", () => {
    for (const above of [HAND, OLD]) {
      const result = overwrites(
        `${above}\nexport ${OLD}\nfunction a() {}\n`,
        `${NEW}\nexport function a() {}\n`,
        { replaces: [above], removes: [1] }
      );

      assert.equal(result.replaced, 1);
      assert.equal(result.added, 0);
    }
  });

  test("hand-written docs above export and leftovers in the signature", () => {
    overwrites(
      `${HAND}\nexport ${OLD}\nfunction ${IN}\na() {}\n`,
      `${NEW}\nexport function a() {}\n`,
      { replaces: [HAND], removes: [1, 2] }
    );
  });

  test("an old block above export, hand-written docs after it", () => {
    const result = overwrites(
      `${OLD}\nexport ${HAND} function a() {}\n`,
      `${NEW}\nexport ${HAND} function a() {}\n`,
      { replaces: [OLD] }
    );

    assert.equal(result.replaced, 1);
  });

  test("leftovers in a function that is no longer exported", () => {
    overwrites(
      `${HAND}\nfunction ${IN}\na() {}\n`,
      `${NEW}\nfunction a() {}\n`,
      { replaces: [HAND], removes: [1] }
    );
  });

  test("a directive above export stays next to it", () => {
    overwrites(
      `// @ts-ignore\nexport ${OLD}\nfunction a() {}\n`,
      `${NEW}\n// @ts-ignore\nexport function a() {}\n`,
      { filename: "a.ts", moves: [0] }
    );
  });

  test("a // comment on the line after a leftover keeps its line", () => {
    const { code } = run(`export ${OLD}\n// @ts-ignore\nfunction a() {}\n`, {
      overwrite: true,
      moves: [0],
    });

    assert.equal(code, `${NEW}\nexport\n// @ts-ignore\nfunction a() {}\n`);
  });

  test("a /* */ comment on the line after a leftover keeps its line", () => {
    const rest = "/* eslint-disable-next-line */\nfunction a() {}\n";

    const { code } = run(`export ${OLD}\n${rest}`, {
      overwrite: true,
      moves: [0],
    });

    assert.equal(code, `${NEW}\nexport\n${rest}`);
  });

  test("a leftover with no space around it", () => {
    const { code } = run(`function${IN}a() {}\n`, {
      overwrite: true,
      removes: [0],
    });

    assert.equal(code, `${NEW}\nfunction a() {}\n`);
  });

  test("inline parameter comments survive", () => {
    const params = "(/** @type {X} */ x, y /* why */) /* r */ {}\n";
    const old = v1Block("a", ["x", "y"]);
    const inner = v1Block("a", ["x", "y"], "void", "");

    overwrites(
      `export ${old}\nfunction ${inner}\n/* keep */ a${params}`,
      `${block("a", [
        ["x", "any"],
        ["y", "any"],
      ])}\nexport function\n/* keep */ a${params}`,
      { filename: "a.ts", moves: [0], removes: [1] }
    );
  });
});

describe("the 1.x block format", () => {
  for (const [title, old] of [
    ["without parameters", v1Block("a")],
    ["with a parameter", v1Block("a", ["x"])],
  ]) {
    test(`a block ${title} above its function is replaced by -o`, () => {
      const params = old.includes("@param") ? "x" : "";
      const source = `${old}\nfunction a(${params}) {}\n`;
      const added = block("a", params ? [["x", "any"]] : []);

      overwrites(source, `${added}\nfunction a(${params}) {}\n`, {
        replaces: [old],
      });
    });
  }

  test("a leftover in the current format is taken out too", () => {
    const source = `export ${NEW}\nfunction a() {}\n`;

    const { code } = run(source, { overwrite: true, moves: [0] });

    assert.equal(code, `${NEW}\nexport function a() {}\n`);
  });

  test("a leftover in the current format inside a signature is taken out", () => {
    const inner = NEW.replaceAll("\n *", "\n*");
    const source = `function ${inner}\na() {}\n`;

    const { code } = run(source, { overwrite: true, removes: [0] });

    assert.equal(code, `${NEW}\nfunction a() {}\n`);
  });
});

describe("generated-looking text that stays in a signature", () => {
  for (const [title, comment] of [
    ["an edited description", IN.replace("description.", "description. Mine")],
    ["a rewritten description", IN.replace(/Automatically.*\./, "Sums.")],
    ["an added line", IN.replace("* @returns", "* Note.\n* @returns")],
    ["an edited parameter line", v1Block("a", ["x"]).replace("x of", "The x of")],
    ["an edited type", IN.replace("{void}", "{Promise<void>}")],
    ["another function's name", v1Block("other")],
  ]) {
    test(title, () => {
      const source = `function ${comment}\na() {}\n`;

      const { code } = run(source, { overwrite: true });

      assert.equal(code, `${NEW}\n${source}`);
    });
  }

  test("a block inside a default value", () => {
    const source = `function a(f = () => {\n${v1Block("inner")}\nconst x = 1;\n}) {}\n`;

    const { code } = run(source, { overwrite: true });

    assert.ok(code.endsWith(source));
  });

  test("a generated block in the body", () => {
    const source = `function a() {\n${OLD}\n}\n`;

    const { code } = run(source, { overwrite: true });

    assert.equal(code, `${NEW}\n${source}`);
  });
});
