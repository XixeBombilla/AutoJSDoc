import assert from "node:assert/strict";
import type { Param } from "./helpers.ts";
import { describe, test } from "node:test";
import { block, document } from "./helpers.ts";
import transform from "../src/transform.ts";
import { assertSafe } from "./safety.ts";

/** Document the TS `source` in both modes; return the output. */
function documented(source: string) {
  const [plain, overwritten] = [false, true].map(
    (overwrite) => assertSafe(source, { filename: "a.ts", overwrite }).code
  );
  assert.equal(overwritten, plain);
  return plain;
}

/** Check the whole block of the one function `f` in `source`. */
function documents(source: string, params: Param[], returns = "void") {
  const expected = block("f", params, returns);
  assert.equal(documented(source), `${expected}\n${source}`);
}

/** `[title, declared type, printed type]` for one parameter `a`. */
function prints(cases: [string, string, string?][]) {
  for (const [title, declared, printed = declared] of cases) {
    test(title, () => {
      documents(`function f(a: ${declared}) {}\n`, [["a", printed]]);
    });
  }
}

describe("A7: declared parameter types are used", () => {
  prints([
    ["a primitive", "string"],
    ["a union", "string | number | null"],
    ["generics", "Map<string, Array<T>>"],
    ["an object type", "{ x: number; y?: string }"],
    ["a function type", "(value: T, index?: number) => void"],
    ["a tuple", "[string, number?, ...boolean[]]"],
    ["a mapped type", "{ readonly [K in keyof T]?: T[K] }"],
    ["a conditional type", "T extends (infer U)[] ? U : never"],
    ["a template literal type", "`${number}px`"],
    ["string types with balanced braces", "'{}' | \"a b\""],
    ["a string type that opens a comment", "'/*'"],
    ["a string type with two slashes", "'//x'"],
    ["an import type", "import('./a.js').B"],
    [
      "a multi-line union",
      "\n  | 'a'\n  | 'b'\n",
      "'a' | 'b'",
    ],
    [
      "a multi-line object type without separators",
      "{\n  x: number\n  y: {\n    z(): void\n    w: string,\n  }\n}",
      "{ x: number; y: { z(): void; w: string } }",
    ],
    [
      "multi-line generics with a trailing comma",
      "Record<\n  string,\n  number,\n>",
      "Record<string, number>",
    ],
    [
      "a multi-line conditional",
      "T extends string\n  ? A\n  : B",
      "T extends string ? A : B",
    ],
    ["a comment", "{ x /* the x */: number }", "{ x : number }"],
    ["comments at the edges", "Array<\n  // one\n  string /* two */\n>", "Array<string>"],
    ["a comment holding the end of one", "string /* { */ | number // */ }\n", "string | number"],
    ["a comment as the only space", "keyof/* c */T", "keyof T"],
  ]);

  describe("falls back to any", () => {
    prints([
      ["on a string closing the comment", "'*/'", "any"],
      ["on a template closing the comment", "`a*/${string}`", "any"],
      ["on a closing brace alone", "'}'", "any"],
      ["on an opening brace alone", "{ a: '{' }", "any"],
      ["on braces in the wrong order", "'}' | '{'", "any"],
      ["on an escaped brace", "'\\\\{}'", "any"],
      ["on a template over two lines", "`a\nb`", "any"],
      ["on a template with a type over two lines", "`a\n${string}`", "any"],
      ["on a comment in a template", "`${/* c */ string}`", "any"],
      ["on a string with a line continuation", "'a\\\nb'", "any"],
    ]);

    // After a first line, so U+2028 isn't taken for the file's line ending.
    test("on a string with a line separator", () => {
      const source = "x();\nfunction f(a: 'a\u2028b') {}\n";

      assert.match(documented(source), /@param \{any\} a /);
    });
  });

  test("an optional parameter is bracketed", () => {
    documents("function f(a?: string, count?) {}\n", [
      ["a", "string", "[a]"],
      ["count", "number", "[count]"],
    ]);
  });

  test("the declared type beats the default and the name", () => {
    documents("function f(count: string = 'x', isOn: Flag = 1) {}\n", [
      ["count", "string", "[count='x']"],
      ["isOn", "Flag", "[isOn=1]"],
    ]);
  });

  test("without a type, the default and the name still count", () => {
    documents("function f(a = 1, name, b) {}\n", [
      ["a", "number", "[a=1]"],
      ["name", "string"],
      ["b", "any"],
    ]);
  });

  test("a parameter property keeps its type", () => {
    documents("function f(private readonly a?: Date) {}\n", [
      ["a", "Date", "[a]"],
    ]);
  });

  for (const [declared, printed] of [
    ["string[]", "...string"],
    ["readonly string[]", "...string"],
    ["(string | number)[]", "...(string | number)"],
    ["Array<string>", "...string"],
    ["ReadonlyArray<string | number>", "...(string | number)"],
    ["Array<() => void>", "...(() => void)"],
    ["{ x: number }[]", "...{ x: number }"],
    ["string[][]", "...string[]"],
    ["any[]", "...any"],
    ["T", "...any"],
    ["[string, number]", "...any"],
    ["'*/'[]", "...any"],
  ]) {
    test(`a rest of ${declared} is ${printed}`, () => {
      documents(`function f(...a: ${declared}) {}\n`, [["a", printed]]);
    });
  }

  test("destructuring uses the type and its member types", () => {
    documents(
      "function f({ a, b = 1, c, name, d: { e }, g }: { a: Date; b?: string; c?: boolean; d?: { e: T[] }; g(): void }) {}\n",
      [
        [
          "param0",
          "{ a: Date; b?: string; c?: boolean; d?: { e: T[] }; g(): void }",
        ],
        ["param0.a", "Date"],
        ["param0.b", "string", "[param0.b=1]"],
        ["param0.c", "boolean", "[param0.c]"],
        ["param0.name", "any"],
        ["param0.d", "{ e: T[] }", "[param0.d]"],
        ["param0.d.e", "T[]"],
        ["param0.g", "Function"],
      ]
    );
  });

  test("members of a named type are any, whatever the name or default", () => {
    documents(
      "function f({ count, b = 'x', c: { isOn }, d: [e], g: { h } = {} }: Options = {}) {}\n",
      [
        ["param0", "Options", "[param0={}]"],
        ["param0.count", "any"],
        ["param0.b", "any", "[param0.b='x']"],
        ["param0.c", "any"],
        ["param0.c.isOn", "any"],
        ["param0.d", "any"],
        ["param0.g", "any", "[param0.g={}]"],
        ["param0.g.h", "any"],
      ]
    );
  });

  test("members a written-out type doesn't show are any too", () => {
    documents(
      "function f({ count, name, b: { isOn } }: { name; b: B }) {}\n",
      [
        ["param0", "{ name; b: B }"],
        ["param0.count", "any"],
        ["param0.name", "any"],
        ["param0.b", "B"],
        ["param0.b.isOn", "any"],
      ]
    );
  });

  test("a member whose type can't be copied is any, beside one that can", () => {
    documents("function f({ 'a': x, b }: { 'a': Date; b: '}' }) {}\n", [
      ["param0", "any"],
      ["param0.a", "Date"],
      ["param0.b", "any"],
    ]);
  });

  test("a typed array pattern and an optional pattern", () => {
    documents("function f([a]: [string], { b }?: any) {}\n", [
      ["param0", "[string]"],
      ["param1", "any", "[param1]"],
      ["param1.b", "any"],
    ]);
  });
});

describe("A7: a declared return type wins", () => {
  for (const [title, source, type] of [
    ["over the body", "function f(): string { return 1; }", "string"],
    ["as written", "async function f(): Promise<void> {}", "Promise<void>"],
    ["on a generator", "function* f(): Generator<number> {}", "Generator<number>"],
    ["on one line", "function f(): {\n  a: 1\n  b: 2\n} {}", "{ a: 1; b: 2 }"],
    ["but not one closing the comment", "function f(): '*/' { return 1; }", "any"],
  ]) {
    test(title, () => documents(`${source}\n`, [], type));
  }

  for (const [predicate, type] of [
    ["x is string", "boolean"],
    ["asserts x", "void"],
    ["asserts x is string", "void"],
  ]) {
    test(`${predicate} gives ${type}`, () => {
      documents(
        `function f(x: unknown): ${predicate} {}\n`,
        [["x", "unknown"]],
        type
      );
    });
  }
});

test("a generic overload is documented from its implementation", () => {
  const head = "function f<T>(a: T): T;\nfunction f<T>(a: T[]): T;\n";
  const rest = "function f<T>(a: T | T[]): T {\n  return a as T;\n}\n";

  assert.equal(
    documented(head + rest),
    `${head}${block("f", [["a", "T | T[]"]], "T")}\n${rest}`
  );
});

describe("declared types the T8 review found untested", () => {
  prints([
    ["a type query", "typeof import('./a.js')"],
    ["an indexed access", "User['name']"],
    ["a key operator", "keyof typeof map"],
    ["a unique symbol", "unique symbol"],
    ["a constructor type", "new (x: string) => T"],
    ["an abstract constructor type", "abstract new () => T"],
    ["an intersection", "A & { b: 1 }"],
    ["an array of a union", "(A | B)[]"],
    ["a readonly array", "readonly string[]"],
    ["a named tuple", "[a: string, b?: number]"],
    ["literal types", "-1 | 1n | true | null"],
    ["a qualified generic", "a.b.C<D<E>>"],
    ["a generic function type", "<T>(a: T) => T"],
    ["mapped modifiers", "{ -readonly [K in keyof T]-?: T[K] }"],
    ["a mapped key remap", "{ [K in keyof T as `get${K & string}`]: T[K] }"],
    ["an index signature", "{ [key: string]: T }"],
    ["call and construct signatures", "{ (a: T): void; new (): T }"],
    ["a multi-line intersection", "\n  & A\n  & B\n", "A & B"],
    ["multi-line parameters", "(\n  a: A,\n  b: B,\n) => void", "(a: A, b: B) => void"],
    ["a multi-line tuple", "[\n  A,\n  B,\n]", "[A, B]"],
    ["a line comment between members", "{\n  a: A // why\n  b: B\n}", "{ a: A; b: B }"],
  ]);

  for (const [declared, printed] of [
    ["Array<A & B>", "...(A & B)"],
    ["Array<keyof T>", "...(keyof T)"],
    ["Array<T extends U ? A : B>", "...(T extends U ? A : B)"],
    ["Array<new () => T>", "...(new () => T)"],
  ]) {
    test(`a rest of ${declared} is ${printed}`, () => {
      documents(`function f(...a: ${declared}) {}\n`, [["a", printed]]);
    });
  }

  test("a destructured member declared as a getter has its return type", () => {
    documents("function f({ a, b }: { get a(): Date; set b(v) }) {}\n", [
      ["param0", "{ get a(): Date; set b(v) }"],
      ["param0.a", "Date"],
      ["param0.b", "any"],
    ]);
  });

  test("a getter member that returns a type predicate is any", () => {
    documents("function f({ ok }: { get ok(): this is Foo }) {}\n", [
      ["param0", "{ get ok(): this is Foo }"],
      ["param0.ok", "any"],
    ]);
  });

  test("a getter and setter pair gives the getter's type", () => {
    documents("function f({ a }: { get a(): A; set a(v: B) }) {}\n", [
      ["param0", "{ get a(): A; set a(v: B) }"],
      ["param0.a", "A"],
    ]);
  });
});

test("a very long multi-line type is copied quickly", () => {
  const members = Array.from({ length: 20000 }, (_, i) => `  m${i}: A,`);
  const source = `function f(a: {\n${members.join("\n")}\n}) {}\n`;
  const started = performance.now();
  transform(source, { filename: "a.ts" });

  assert.ok(performance.now() - started < 3000);
});

test("CRLF types go on one line", () => {
  const source = "function f(a: {\r\n  b: 1\r\n  c: 2\r\n}) {}\r\n";

  assert.match(documented(source), /@param \{\{ b: 1; c: 2 \}\} a /);
});

test("JS files are unchanged by types", () => {
  assert.match(
    document("function f(a, count) {}\n"),
    /\{any\} a[\s\S]*\{number\} count/
  );
});
