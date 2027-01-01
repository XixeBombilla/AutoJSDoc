// What 1.x left in files, as it wrote it: the first block of a run with
// ` * ` lines, later ones inside the signature with `* ` lines, and `*/` glued.

/**
 * The block 1.x wrote for `name`. `params` are names, all typed `any`; `lead` is
 * what stands before each `*`.
 */
export function v1Block(
  name: string,
  params: string[] = [],
  returns = "void",
  lead = " "
) {
  const lines = params.map(
    (param) =>
      `${lead}* @param {any} ${param} - ${param} of the ${name} function.`
  );
  return [
    "/**",
    `${lead}* ${name} - Automatically generated function description.`,
    ...(lines.length > 0 ? lines : [""]),
    `${lead}* @returns {${returns}} - The result of ${name}.*/`,
  ].join("\n");
}

const ANON = "anonymousFunction";

// `[title, filename, v1 output, the source it was made from]`, for two default
// runs and three -o runs on an export. Of its blocks, `moves` lists those after
// `export`, which -o rewrites above it, and `removes` the leftovers.
export const v1Output = (() => {
  const a = v1Block("a", ["x"]);
  const inA = v1Block("a", ["x"], "void", "");
  const anon = v1Block(ANON);
  const inAnon = v1Block(ANON, [], "void", "");
  const withX = v1Block(ANON, ["x"]);
  const inWithX = v1Block(ANON, ["x"], "void", "");
  const f = v1Block("f", [], "number");
  const inF = v1Block("f", [], "number", "");
  const g = v1Block("g");
  const inG = v1Block("g", [], "void", "");

  return [
    [
      "one run",
      "a.js",
      `export ${a}\nfunction a(x) {}\n`,
      "export function a(x) {}\n",
    ],
    [
      "two default runs",
      "a.js",
      `export ${a}\nfunction ${inA}\na(x) {}\n`,
      "export function a(x) {}\n",
    ],
    [
      "three -o runs",
      "a.ts",
      `export ${a}\nfunction ${inA}\n${inA}\na(x: string) {}\n`,
      "export function a(x: string) {}\n",
    ],
    [
      "export async, three -o runs",
      "a.js",
      `export ${f}\nasync function ${inF}\n${inF}\nf() {\n  return 1;\n}\n`,
      "export async function f() {\n  return 1;\n}\n",
    ],
    [
      "export default async, two default runs",
      "a.js",
      `export default ${f}\nasync function ${inF}\nf() {\n  return 1;\n}\n`,
      "export default async function f() {\n  return 1;\n}\n",
    ],
    [
      "a generator",
      "a.js",
      `export ${g}\nfunction* ${inG}\n${inG}\ng() {}\n`,
      "export function* g() {}\n",
    ],
    [
      "an unnamed default export, three -o runs",
      "a.js",
      `export default ${anon}\nfunction() ${inAnon}\n${inAnon}\n{}\n`,
      "export default function() {}\n",
    ],
    [
      "an unnamed default export with a parameter",
      "a.ts",
      `export default ${withX}\nfunction(\n ${inWithX}\n ${inWithX}\n x: string\n): void {}\n`,
      "export default function(\n x: string\n): void {}\n",
    ],
    [
      "an unnamed default export with a return type",
      "a.ts",
      `export default ${anon}\nfunction()${inAnon}\n: void {}\n`,
      "export default function(): void {}\n",
    ],
    [
      "an unnamed default export with a type parameter",
      "a.ts",
      `export default ${withX}\nfunction${inWithX}\n<T>(x: T) {}\n`,
      "export default function<T>(x: T) {}\n",
    ],
    [
      "in a namespace",
      "a.ts",
      `namespace N {\n  export ${a.replace(/\n(?=.)/g, "\n  ")}\n  function ${inA}\n  a(x) {}\n}\n`,
      "namespace N {\n  export function a(x) {}\n}\n",
    ],
    [
      "two exports on one line",
      "a.js",
      `export ${a}\nfunction ${inA}\na(x) {} export ${g}\nfunction ${inG}\ng() {}\n`,
      "export function a(x) {} export function g() {}\n",
    ],
  ].map(([title, filename, output, original]) => {
    const moves: number[] = [];
    const removes: number[] = [];
    output.split("/**").slice(0, -1).forEach((before, index) => {
      (/(export|default) $/.test(before) ? moves : removes).push(index);
    });
    return { title, filename, output, original, moves, removes };
  });
})();
