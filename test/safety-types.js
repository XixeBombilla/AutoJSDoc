// The part of the safety check about what a new block says: its shape, and each
// type against the source's own declaration. It shares no code with src/.
import assert from "node:assert/strict";
import ts from "typescript";

export const BREAK = String.raw`(?:\r\n|[\r\n\u2028\u2029])`;
export const WORD_NAME = String.raw`[\p{ID_Start}$_][\p{ID_Continue}$\u200C\u200D]*`;

// What may stand between the first and last line of a new block.
const DEFAULT = String.raw`(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|-?(?:\d|\.\d)[\w.+-]*|${WORD_NAME}|\{\}|\[\])`;
const PATH = String.raw`${WORD_NAME}(?:\.${WORD_NAME})*`;
// The types a block may name without the source declaring them.
const PARAM_TYPE = /^(?:\.\.\.any|any|number|string|boolean|bigint|RegExp|Object|Array|Function)$/;
// What an inferred `@returns` may name, besides classes the source constructs.
const RETURN_TYPES = new Set(
  "void undefined null number string boolean bigint RegExp Object Array Function Generator AsyncGenerator".split(" ")
);
const PARAM_LINE = new RegExp(
  String.raw`^ \* @param \{(?<type>.+)\} (?:(?<plain>${PATH})|\[(?<optional>${PATH})(?:=${DEFAULT})?\]) - (?<name>${PATH}) of the (?<owner>\S+) function\.$`,
  "u"
);

/** Every node of the tree under `root`, with its parent. */
export function* walk(root) {
  const stack = [[root, undefined]];
  while (stack.length > 0) {
    const [node, parent] = stack.pop();
    yield [node, parent];
    for (const value of Object.values(node)) {
      for (const child of [value].flat()) {
        if (typeof child?.type === "string") stack.push([child, node]);
      }
    }
  }
}

/** A name that can be written in a comment, from a key or a member. */
export function writable(key, computed) {
  if (!key || computed) return undefined;
  if (key.type === "PrivateName") return `#${key.id.name}`;
  const name = key.type === "Identifier" ? key.name : key.value;
  return typeof name === "string" &&
    new RegExp(`^${WORD_NAME}$`, "u").test(name)
    ? name
    : undefined;
}

const unwrapType = (node) =>
  node?.type === "TSParenthesizedType" ||
  (node?.type === "TSTypeOperator" && node.operator === "readonly")
    ? unwrapType(node.typeAnnotation)
    : node;

/** The element type of a rest parameter of type `node`, if it shows one. */
function elementOf(node) {
  const list = unwrapType(node);
  if (list.type === "TSArrayType") return list.elementType;
  if (
    list.type === "TSTypeReference" &&
    ["Array", "ReadonlyArray"].includes(list.typeName.name)
  ) {
    return (list.typeArguments ?? list.typeParameters)?.params[0];
  }
  return undefined;
}

/** What the object type `node` says about each member it writes out. */
function membersIn(node) {
  const members = new Map();
  const literal = unwrapType(node);
  if (literal?.type !== "TSTypeLiteral") return members;
  for (const member of literal.members) {
    const name = writable(member.key, member.computed) ?? member.key?.value;
    if (name === undefined) continue;
    const key = String(name);
    const annotation = (member.returnType ?? member.typeAnnotation)
      ?.typeAnnotation;
    if (member.type === "TSPropertySignature") {
      members.set(key, { type: annotation });
    } else if (member.type === "TSMethodSignature") {
      if (member.kind === "get") {
        members.set(key, { type: annotation });
      } else if (member.kind !== "set") {
        members.set(key, { type: undefined, method: true });
      }
    }
  }
  return members;
}

/**
 * What the source declares about each `@param` line of `fn`, by name:
 * `{ type }`, `{ rest }` or, below a declared type that says nothing,
 * `{ only }` for the one text the line may have.
 */
function declaredLines(fn) {
  const lines = new Map();
  const visit = (path, pattern, type, silent) => {
    if (type) lines.set(path, { type });
    else if (silent) lines.set(path, { only: silent });
    if (pattern.type !== "ObjectPattern") return;
    const members = membersIn(type);
    for (const property of pattern.properties) {
      if (property.type !== "ObjectProperty" || property.computed) continue;
      const key = String(property.key.name ?? property.key.value);
      const value =
        property.value.type === "AssignmentPattern"
          ? property.value.left
          : property.value;
      const member = members.get(key);
      const unsaid = member?.method ? "Function" : "any";
      visit(
        `${path}.${key}`,
        value,
        member?.type,
        type || silent ? unsaid : undefined
      );
    }
  };

  fn.params
    .map((param) =>
      param.type === "TSParameterProperty" ? param.parameter : param
    )
    .filter((param) => param.name !== "this")
    .forEach((param, position) => {
      const rest = param.type === "RestElement";
      let binding = rest ? param.argument : param;
      if (binding.type === "AssignmentPattern") binding = binding.left;
      const name =
        binding.type === "Identifier" ? binding.name : `param${position}`;
      if (!rest) {
        visit(name, binding, binding.typeAnnotation?.typeAnnotation);
        return;
      }
      const type = param.typeAnnotation?.typeAnnotation;
      if (type) lines.set(name, { rest: elementOf(type) ?? null });
    });
  return lines;
}

/** A tree of TypeScript's, as text: the same for any layout of the source. */
function canonical(node, file) {
  if (
    (ts.isUnionTypeNode(node) || ts.isIntersectionTypeNode(node)) &&
    node.types.length === 1
  ) {
    return canonical(node.types[0], file);
  }
  const children = [];
  node.forEachChild((child) => void children.push(canonical(child, file)));
  const kind = `${node.kind} ${node.operator ?? ""} ${node.isTypeOf ?? ""}`;
  return children.length > 0
    ? `${kind}(${children.join(",")})`
    : `${kind}:${node.getText(file)}`;
}

/** The type written as `text`, parsed as TypeScript. */
function typeTree(text) {
  const file = ts.createSourceFile(
    "type.ts",
    `type T = ${text}\n;`,
    ts.ScriptTarget.Latest,
    true
  );
  assert.equal(file.parseDiagnostics.length, 0, `not a type: ${text}`);
  return { file, node: file.statements[0].type };
}

/** Fail unless TypeScript's JSDoc parser reads `type` whole, without complaint. */
function assertReadable(tag, type) {
  const file = ts.createSourceFile(
    "doc.js",
    `/** ${tag} {${type}} a */\nfunction f(a) {}`,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS
  );
  const [found] = ts.getJSDocTags(file.statements[0]);
  assert.ok(
    file.parseDiagnostics.length === 0 &&
      (file.jsDocDiagnostics?.length ?? 0) === 0 &&
      found?.typeExpression?.type.getText(file) === type,
    `TypeScript can't read the type {${type}}`
  );
}

// Types that need parentheses to follow `...`.
const COMPOUND = /^TS(Conditional|Constructor|Function|Infer|Intersection|TypeOperator|Union)/;

/**
 * Whether the declared type `node` of `code` can't be copied into a comment: a
 * string in it spans lines, holds a comment, or would end or break ours.
 */
function isUncopiable(node, { code, comments }) {
  let texts = "";
  const literals = [...walk(node)]
    .map(([child]) => child)
    .filter(({ type }) =>
      /^((String|Template)Literal|TSTemplateLiteralType)$/.test(type)
    )
    .sort((a, b) => a.start - b.start);
  for (const child of literals) {
    const text = code.slice(child.start, child.end);
    const commented = comments.some(
      ({ start, end }) => start >= child.start && end <= child.end
    );
    if (commented || new RegExp(BREAK).test(text)) return true;
    texts += text;
  }
  let depth = 0;
  for (const [brace] of texts.matchAll(/[{}]/g)) {
    depth += brace === "{" ? 1 : -1;
    if (depth < 0) return true;
  }
  return depth !== 0 || texts.includes("*/") || /\\[{}]/.test(texts);
}

/** Fail unless `type` is the declared type `node`, or `any` where it can't be. */
function assertSameType(type, node, parsed) {
  if (isUncopiable(node, parsed)) {
    assert.equal(type, "any", "a type that can't be copied");
    return;
  }
  const written = typeTree(type);
  const source = typeTree(parsed.code.slice(node.start, node.end));
  assert.equal(
    canonical(written.node, written.file),
    canonical(source.node, source.file),
    `{${type}} is not the declared type`
  );
}

function assertRestType(type, element, parsed) {
  assert.ok(type.startsWith("..."), `a rest parameter typed {${type}}`);
  let rest = type.slice(3);
  if (!element || isUncopiable(element, parsed)) {
    assert.equal(rest, "any");
    return;
  }
  if (COMPOUND.test(element.type)) {
    assert.ok(/^\(.*\)$/.test(rest), `parentheses lost in {${type}}`);
    rest = rest.slice(1, -1);
  }
  assertSameType(rest, element, parsed);
}

/** Fail unless every line of a new block is one the tool may write for `fn`. */
export function assertWellFormed(block, { fn, name }, parsed) {
  const [open, description, ...rest] = block
    .split(new RegExp(BREAK))
    .map((line, index) => (index === 0 ? line : line.replace(/^\s*/, " ")));
  const shape = `a new block of another shape: ${block}`;
  assert.equal(open, "/**", shape);
  assert.equal(rest.pop(), " */", shape);
  assert.equal(
    description,
    ` * ${name} - Automatically generated function description.`,
    shape
  );

  if (fn.kind !== "constructor" && fn.kind !== "set") {
    const result = rest
      .pop()
      ?.match(
        /^ \* @returns \{(?<type>.+)\} - The result of (?<owner>\S+)\.$/
      )?.groups;
    assert.equal(result?.owner, name, shape);
    const declared = fn.returnType?.typeAnnotation;
    if (declared?.type === "TSTypePredicate") {
      assert.equal(result.type, declared.asserts ? "void" : "boolean", shape);
    } else if (declared) {
      assertSameType(result.type, declared, parsed);
    } else {
      assert.ok(isInferred(result.type, parsed), shape);
    }
    assertReadable("@returns", result.type);
  }

  assert.ok(fn.kind !== "get" || rest.length === 0, shape);
  const lines = declaredLines(fn);
  for (const line of rest) {
    const found = line.match(PARAM_LINE)?.groups;
    const bad = `a line a new block may not have: ${line}`;
    assert.ok(
      found &&
        (found.plain ?? found.optional) === found.name &&
        found.name !== "undefined" &&
        found.owner === name,
      bad
    );
    assertReadable("@param", found.type);
    const expected = lines.get(found.name);
    if (!expected) assert.match(found.type, PARAM_TYPE, bad);
    else if (expected.type) assertSameType(found.type, expected.type, parsed);
    else if (expected.only) assert.equal(found.type, expected.only, bad);
    else assertRestType(found.type, expected.rest, parsed);
  }
}

const constructedIn = new WeakMap();

/** The dotted name of every class `program` calls `new` on. */
function constructedNames({ code, program }) {
  if (constructedIn.has(program)) return constructedIn.get(program);
  const names = new Set();
  constructedIn.set(program, names);
  for (const [node] of walk(program)) {
    if (node.type !== "NewExpression") continue;
    const { start, end } = node.callee;
    const name = code.slice(start, end).replace(/\s+/g, "");
    if (new RegExp(`^${PATH}$`, "u").test(name)) names.add(name);
  }
  return names;
}

/**
 * Whether `type` is `any`, or a union of known names without repeats, either of
 * them possibly in one `Promise<…>`.
 */
function isInferred(type, parsed) {
  const inner = type.match(/^Promise<(.+)>$/)?.[1] ?? type;
  if (inner === "any") return true;
  const parts = inner.split(" | ");
  const unknown = parts.filter((part) => !RETURN_TYPES.has(part));
  if (new Set(parts).size !== parts.length) return false;
  if (unknown.length === 0) return true;
  const constructed = constructedNames(parsed);
  return unknown.every((part) => constructed.has(part));
}
