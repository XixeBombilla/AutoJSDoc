// Sources that every safety property must hold for, as
// `[title, name, source, replaces]`; `replaces` lists the comments -o may
// replace, none by default.
// safety.test.js runs each with and without -o, and again with CRLF endings and
// a BOM. Inline strings, so that line endings survive any checkout. A fifth
// item names the comments -o may take out, as in `compareBlocks`.

import { v1Output } from "./v1.ts";

export type Fixture = [
  title: string,
  filename: string,
  source: string,
  replaces?: string[],
  taken?: { moves?: number[]; removes?: number[] },
];

const V1 = v1Output.map(
  ({ title, filename, output, moves, removes }): Fixture => [
  `1.x: ${title}`,
  filename,
  output,
  [],
  { moves, removes },
  ]
);

const LICENSE = "/**\n * Copyright (c) 2020 Someone\n */\n";

export const fixtures: Fixture[] = [
  ["an empty file", "a.js", ""],
  ["a comment-only file", "a.js", "// nothing here\n/** nor here */\n"],
  ["no functions", "a.js", "const  x=1;;\n"],
  ["a missing final newline", "a.js", "function a() {\n\treturn  1\n}"],
  ["tabs", "a.js", "if (x) {\n\tfunction a(b,   c) {}\n}\n"],
  ["two functions on one line", "a.js", "function a() {} function b() {}\n"],
  ["an if without braces", "a.js", "if (x) function f() {}\n"],
  ["after a statement", "a.js", "const x = 1; function a() {}\n"],
  ["a label", "a.js", "label: function a() {}\n"],
  ["a switch case", "a.js", "switch (x) { case 1: function a() {} }\n"],
  ["JSDoc", "a.js", "/** Mine. */\nfunction a() {}\n", ["/** Mine. */"]],
  [
    "JSDoc on the same line",
    "a.js",
    "/** Mine. */ function a() {}\n",
    ["/** Mine. */"],
  ],
  [
    "two JSDoc blocks",
    "a.js",
    "/** One. */\n/** Two. */\nfunction a() {}\n",
    ["/** Two. */"],
  ],
  ["a license header", "a.js", `${LICENSE}function a() {}\n`],
  [
    "a license header above JSDoc",
    "a.js",
    `${LICENSE}\n/** Mine. */\nfunction a() {}\n`,
    ["/** Mine. */"],
  ],
  ["a // header", "a.js", "// Copyright 2020\n\nfunction a() {}\n"],
  ["a /* note */", "a.js", "/* note */\nfunction a() {}\n"],
  [
    "directives and a trailing comment",
    "a.ts",
    "// note\n// eslint-disable-next-line\n// @ts-ignore\nfunction a() {} // tail\nfunction b() {}\n",
  ],
  [
    "JSDoc above a directive",
    "a.ts",
    "/** Mine. */\n// @ts-ignore\nfunction a() {}\n",
    ["/** Mine. */"],
  ],
  [
    "a directive trailing the previous statement",
    "a.js",
    "x(); // eslint-disable-next-line\nfunction a() {}\n",
  ],
  [
    "a directive written as JSDoc",
    "a.js",
    "/** istanbul ignore next */\nfunction a() {}\n",
  ],
  [
    "a JSX pragma",
    "a.jsx",
    "/** @jsxImportSource @emotion/react */\nfunction A() { return <b/>; }\n",
  ],
  ["export", "a.js", "export function a() {}\n"],
  [
    "every parameter shape",
    "a.js",
    "function f({ a = 1, b: { c } }, [x], n = 5, ...rest) {}\n",
  ],
  [
    "defaults that look like comment text",
    "a.js",
    "function f(a = '*/', b = '/**', c = '@license', d = 'Copyright 2020') {}\n",
  ],
  ["export default", "a.js", "export default function () {}\n"],
  ["export async", "a.js", "export default async function a() {}\n"],
  [
    "docs above export",
    "a.ts",
    "/** Mine. */\nexport function a() {}\n",
    ["/** Mine. */"],
  ],
  [
    "docs after export",
    "a.ts",
    "export /** Mine. */ function a() {}\n",
    [],
    { moves: [0] },
  ],
  ...V1,
  ["a shebang", "a.js", "#!/usr/bin/env node\nfunction a() {}\n"],
  ["optional chaining", "a.js", "function a(x) { return x?.b ?? x; }\n"],
  ["private fields", "a.js", "class A { #x = 1; m() { function a() {} } }\n"],
  ["private fields in TS", "a.ts", "class A { #x = 1; }\nfunction a() {}\n"],
  ["a top-level return", "a.cjs", "function a() {}\nreturn a;\n"],
  ["a top-level await", "a.js", "await a();\nfunction a() {}\n"],
  ["await as a name", "a.js", "var await = 1; await;\nfunction a() {}\n"],
  ["octals", "a.js", "var x = 010;\nfunction a() { return 010; }\n"],
  ["with", "a.js", "with (a) { b }\nfunction c() {}\n"],
  ["types in .tsx", "a.tsx", "function A(x: string) { return <b>{x}</b>; }\n"],
  ["types in .mts", "a.mts", "function a(x: string) {}\n"],
  ["types in .cts", "a.cts", "function a(x: string) {}\n"],
  ["a cast", "a.ts", "function a(y: any) { return <string>y; }\n"],
  [
    "overloads",
    "a.ts",
    "declare function d(): void;\nfunction a(x: string): void;\nfunction a(x: any) {}\n",
  ],
  ["decorators before export", "a.ts", "@dec export class A {}\nfunction a() {}\n"],
  ["decorators after export", "a.ts", "export @dec class A {}\nfunction a() {}\n"],
  [
    "parameter decorators",
    "a.ts",
    "class A { constructor(@p() private x: string) {} }\nfunction a() {}\n",
  ],
  [
    "a template containing a comment",
    "a.js",
    "const s = `\n/** not a comment */\n`;\nfunction a() {}\n",
  ],
  [
    "a template that opens a comment",
    "a.js",
    "const s = `\n/**\n * `;\nfunction a() {}\n",
  ],
  [
    "a license header under a plain block",
    "a.js",
    `/* eslint-disable */\n${LICENSE}function a() {}\n`,
  ],
  [
    "a license header under a // pragma",
    "a.js",
    "// @ts-check\n/** SPDX-License-Identifier: MIT */\n\nfunction a() {}\n",
  ],
  [
    "two license headers",
    "a.js",
    "#!/usr/bin/env node\n/** Copyright 2020 A */\n/** Copyright 2021 B */\nfunction a() {}\n",
  ],
  ["a /**! comment", "a.js", "/**! keep */\nfunction a() {}\n"],
  ["a refresh pragma", "a.jsx", "/** @refresh reset */\nfunction A() {}\n"],
  [
    "a comment trailing a brace",
    "a.js",
    "if (y) { /** about y */\n  function a() {}\n}\n",
  ],
  [
    "a comment trailing a case",
    "a.js",
    "switch (x) {\n  case 1: /** about 1 */\n    function a() {}\n    break;\n  default: /** other */\n    function b() {}\n}\n",
  ],
  [
    "a multi-line block starting on a statement's line",
    "a.js",
    "x(); /**\n * a - my docs\n */\nfunction a() {}\n",
    ["/**\n * a - my docs\n */"],
  ],
  [
    "a directive on a block comment's last line",
    "a.ts",
    "/* why\n   @ts-ignore */\nfunction a() {}\n",
  ],
  [
    "directives of other tools",
    "a.js",
    "// $FlowFixMe\nfunction a() {}\n// deno-lint-ignore no-x\nfunction b() {}\n// oxlint-disable-next-line\nfunction c() {}\n",
  ],
  ["mixed line endings", "a.js", "const x = 1;\r\nfunction a() {}\nfoo();\r\n"],
  ["lone CR", "a.js", "const x = 1;\rfunction a() {}\r"],
  ["U+2028 endings", "a.js", "const x = 1;\u2028  function a() {}\u2028"],
  [
    "generics, overloads, unions, mapped and conditional types",
    "a.ts",
    `export type Getters<T> = { [K in keyof T]: () => T[K] };
export function pick(a: string): string;
export function pick(a: number): number;
export function pick<K extends keyof User>(a: User, key: K): User[K] {}
export async function load<T extends { id: string }>(
  ids: ReadonlyArray<T["id"]>,
  { retries = 3, onError }: {
    retries?: number // attempts
    onError?: (error: unknown) => void
  } = {},
): Promise<Map<T["id"], T>> {}
export default function merge<A, B>(
  left: A,
  ...rest: Array<Partial<B> | B>
): A extends string
  ? { [K in keyof B]?: B[K] }
  : \`\${number}px\` {}
function unwrap<T>(
  value:
    | T
    | Promise<T>,
): asserts value is T {}
`,
  ],
];

// The same for `--all-functions`; `replaces` is what -o may replace with it.
export const flagFixtures: Fixture[] = [
  [
    "arrows and function expressions",
    "a.js",
    "const f = (a) => a;\nexport const g = async function () {\n  return 1;\n};\nexports.h = () => {};\nexport default () => 1;\n",
  ],
  [
    "object members on one line",
    "a.js",
    "const o = { a() {}, b: () => 1, get c() { return 1; }, set c(v) {} };\n",
  ],
  [
    "class members",
    "a.ts",
    "@dec\nclass A {\n  constructor(@p() private a?: string) {}\n\n  /** Mine. */\n  @d()\n  static async b() {}\n  // @ts-ignore\n  c = (x: number) => x\n  #d() {}\n  get e(): string { return ''; }\n  static { const f = () => 1; }\n}\n",
    ["/** Mine. */"],
  ],
  [
    "functions nested in documented ones",
    "a.js",
    "function a() {\n\tfunction b() {}\n\tconst c = () => {\n\t\treturn { d() {} };\n\t};\n}\n",
  ],
  [
    "templates and directives around members",
    "a.js",
    "const s = `\n/** not a comment */\n`;\nx = {\n  a: 1, // eslint-disable-next-line\n  b() {},\n  /* note */\n  c: () => s,\n};\n",
  ],
];
