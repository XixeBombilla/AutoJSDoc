// The safety check of PLAN.md "Testing strategy": output minus our blocks equals
// the input, the output parses again, and a second run changes nothing. It
// deliberately shares no code with src/, so a bug there cannot hide itself.
// Later tasks: add fixtures to fixtures.js, or call `assertSafe` directly.
import assert from "node:assert/strict";
import { parse } from "@babel/parser";
import transform from "../src/transform.js";

const BREAK = String.raw`(?:\r\n|[\r\n\u2028\u2029])`;
const NOT_BREAK = String.raw`[^\r\n\u2028\u2029]`;
const SPACES = String.raw`[^\S\r\n\u2028\u2029\uFEFF]*`;
const BLOCK_COMMENT = String.raw`\/\*(?:(?!\*\/)[\s\S])*\*\/`;
const COMMENT = String.raw`(?:\/\/${NOT_BREAK}*|${BLOCK_COMMENT})`;
const sticky = (pattern) => new RegExp(pattern, "y");

// A generated block is recognised by its first two lines, so a `/**` inside a
// string can't start a match.
const GENERATED = sticky(
  String.raw`\/\*\*${BREAK}${NOT_BREAK}*? - Automatically generated function description\.(?:(?!\*\/)[\s\S])*?\*\/`
);
const JSDOC = sticky(String.raw`\/\*\*(?![*/])[\s\S]*?\*\/`);
const BREAK_AND_INDENT = sticky(BREAK + SPACES);
const NEXT_COMMENT = sticky(String.raw`\s*(${COMMENT})`);

const DIRECTIVE =
  /^(@ts-ignore|@ts-expect-error|eslint-disable-next-line|prettier-ignore|biome-ignore|\$FlowFixMe|deno-lint-ignore|oxlint-disable-next-line|(istanbul|c8|v8)\s+ignore|[@#]__\w+__)/;

// What may stand between the first and last line of a new block.
const WORD_NAME = String.raw`[\p{ID_Start}$_][\p{ID_Continue}$\u200C\u200D]*`;
const DEFAULT = String.raw`(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|-?(?:\d|\.\d)[\w.+-]*|${WORD_NAME}|\{\}|\[\])`;
const PATH = String.raw`${WORD_NAME}(?:\.(?:${WORD_NAME}|\d+))*`;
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

const QUOTED = /(["'`])(?:\\.|(?!\1)[^\\])*\1/g;

/** Type text without comments, leading `|`, or spacing that means nothing. */
function squash(text) {
  return text
    .replace(/;/g, " ")
    .replace(/\s+/g, " ")
    .replace(/ (?![\w$])|(?<![\w$]) /g, "")
    .replace(/,(?=[>)\]}]|$)/g, "")
    .replace(/(^|[<([{:,=>?])[|&]/g, "$1");
}

/** The dotted name of every class the source calls `new` on. */
function constructedNames(source, filename) {
  const names = new Set();
  const text = source.replace(/^\uFEFF/, "");
  const nodes = [read(text, filename).program];
  for (const node of nodes) {
    if (node.type === "NewExpression") {
      const { start, end } = node.callee;
      const name = text.slice(start, end).replace(/\s+/g, "");
      if (new RegExp(`^${PATH}$`, "u").test(name)) names.add(name);
    }
    for (const value of Object.values(node)) {
      for (const child of [value].flat()) {
        if (typeof child?.type === "string") nodes.push(child);
      }
    }
  }
  return names;
}

/**
 * Whether `type` is `any`, or a union of known names without repeats, either of
 * them possibly in one `Promise<…>`.
 */
function isInferred(type, { source, filename }) {
  const inner = type.match(/^Promise<(.+)>$/)?.[1] ?? type;
  if (inner === "any") return true;
  const parts = inner.split(" | ");
  const unknown = parts.filter((part) => !RETURN_TYPES.has(part));
  if (new Set(parts).size !== parts.length) return false;
  if (unknown.length === 0) return true;
  const constructed = constructedNames(source, filename);
  return unknown.every((part) => constructed.has(part));
}

/** The text of every type a TS source declares, from a parse of our own. */
function declaredTypes(source, filename) {
  const types = new Set();
  if (!/\.([mc]?ts|tsx)$/i.test(filename ?? "")) return types;

  const text = source.replace(/^\uFEFF/, "");
  const ast = read(text, filename);
  // Comments blanked out, so positions stay the same.
  let code = text;
  for (const { start, end } of ast.comments) {
    code = code.slice(0, start) + " ".repeat(end - start) + code.slice(end);
  }

  const nodes = [ast.program];
  for (const node of nodes) {
    if (node.type.startsWith("TS")) {
      types.add(squash(code.slice(node.start, node.end).trim()));
    }
    for (const value of Object.values(node)) {
      for (const child of [value].flat()) {
        if (typeof child?.type === "string") nodes.push(child);
      }
    }
  }
  return types;
}

/**
 * Whether `type` is a copy of a declared one that can't end or break the
 * comment: braces balance, and strings are exactly as in the source.
 */
function isDeclared(type, { source, types }) {
  let depth = 0;
  for (const [brace] of type.matchAll(/[{}]/g)) {
    depth += brace === "{" ? 1 : -1;
    if (depth < 0) return false;
  }
  if (depth !== 0 || type.includes("*/") || /\\[{}]/.test(type)) return false;
  if ((type.match(QUOTED) ?? []).some((quoted) => !source.includes(quoted))) {
    return false;
  }
  const rest = type.startsWith("...") ? type.slice(3) : undefined;
  if (rest === undefined) return types.has(squash(type));
  // `Array<A | B>` gives `...(A | B)`.
  return [rest, rest.replace(/^\((.*)\)$/, "$1")].some((element) =>
    types.has(squash(element))
  );
}

/** Fail unless every line of a new block is one the tool may write. */
function assertWellFormed(block, declared) {
  const [open, description, ...rest] = block
    .split(new RegExp(BREAK))
    .map((line, index) => (index === 0 ? line : line.replace(/^\s*/, " ")));
  const close = rest.pop();
  const returns = rest.pop();
  const name = description?.match(
    /^ \* (\S+) - Automatically generated function description\.$/
  )?.[1];
  const result = returns?.match(
    /^ \* @returns \{(?<type>.+)\} - The result of (?<owner>\S+)\.$/
  )?.groups;
  const owner =
    result &&
    (isInferred(result.type, declared) ||
      isDeclared(result.type, declared))
      ? result.owner
      : undefined;

  assert.ok(
    open === "/**" && close === " */" && name !== undefined && owner === name,
    `a new block of another shape: ${block}`
  );
  for (const line of rest) {
    const found = line.match(PARAM_LINE)?.groups;
    assert.ok(
      found &&
        (PARAM_TYPE.test(found.type) || isDeclared(found.type, declared)) &&
        (found.plain ?? found.optional) === found.name &&
        found.name !== "undefined" &&
        found.owner === name,
      `a line a new block may not have: ${line}`
    );
  }
}

const matchAt = (pattern, text, index) => {
  pattern.lastIndex = index;
  return pattern.exec(text)?.[0];
};

const WORD = /[\p{ID_Continue}$]/u;

/** Whether every line of `comment` is text v1 generated, about one function. */
function isWhollyGenerated(comment) {
  if (!comment.startsWith("/**")) return false;
  const [first, ...rest] = comment
    .slice(3, -2)
    .split(new RegExp(BREAK))
    .map((line) => line.replace(/^\s*(?:\*\s*)?/, "").trimEnd())
    .filter(Boolean);
  const name = first?.match(
    /^(\S+) - Automatically generated function description\.$/
  )?.[1];
  if (name === undefined || rest.length === 0) return false;
  const last = rest.pop().match(/^@returns \{\w+\} - The result of (\S+)\.$/);
  return (
    last?.[1] === name &&
    rest.every((line) => {
      const param = line.match(
        /^@param \{\w+\} (\S+) - (\S+) of the (\S+) function\.$/
      );
      return param !== null && param[1] === param[2] && param[3] === name;
    })
  );
}

/**
 * Whether the code before `position`, comments aside, ends in `export`, `default`
 * or `async`: a place inside a statement, where no new block belongs.
 */
function followsExport(text, position) {
  // The tail is enough, and keeps large files quick to check.
  const before = text
    .slice(Math.max(0, position - 2000), position)
    .replace(new RegExp(BLOCK_COMMENT, "g"), " ")
    .replace(new RegExp(String.raw`\/\/${NOT_BREAK}*`, "g"), " ");
  return /(?<![\w$.])(export|default|async)\s*$/.test(before);
}

/**
 * Where `-o` may take comments out of `source`: `removes` and `moves` are
 * indices among its `/**` comments. A leftover in `removes` must be wholly
 * generated. A comment in `moves` is the function's own block, replaced by a new
 * one above `export`. Each region is such comments plus the whitespace around.
 */
function removalRegions(source, removes, moves) {
  const docs = [...source.matchAll(new RegExp(COMMENT, "g"))].filter((match) =>
    match[0].startsWith("/**")
  );
  const regions = [];

  for (const index of [...removes, ...moves].sort((a, b) => a - b)) {
    const match = docs[index];
    assert.ok(match, `there is no /** comment number ${index}`);
    if (removes.includes(index)) {
      assert.ok(
        isWhollyGenerated(match[0]),
        `a hand-written comment may not be removed: ${match[0]}`
      );
    } else {
      assert.ok(
        followsExport(source, match.index),
        `only a block after export or async may move: ${match[0]}`
      );
    }

    const end = match.index + match[0].length;
    const previous = regions.at(-1);
    if (previous && source.slice(previous.end, match.index).trim() === "") {
      previous.end = end;
    } else {
      regions.push({ start: match.index, end });
    }
  }

  return regions.map(({ start, end }) => {
    const lead = source.slice(0, start).match(/[^\S\uFEFF]*$/)[0];
    const trail = matchAt(/\s*/y, source, end);
    return { from: start - lead.length, to: end + trail.length, lead, trail };
  });
}

/**
 * What may stand where a region was: only whitespace that was around it. A line
 * break before a following comment must stay, as it may be a directive.
 */
function assertGap(source, { from, to, lead, trail }, gap) {
  const lineBreak = new RegExp(BREAK);
  if (lineBreak.test(trail) && /^\/[/*]/.test(source.slice(to, to + 2))) {
    assert.match(gap, lineBreak, "a comment was joined to the line above");
  }
  const kept = Array.from({ length: lead.length + 1 }, (_, size) => size).some(
    (size) =>
      gap.startsWith(lead.slice(0, size)) && trail.endsWith(gap.slice(size))
  );
  const separator =
    gap === " " && WORD.test(source[from - 1]) && WORD.test(source[to]);
  assert.ok(
    kept || separator,
    `unexpected text where a comment was: ${JSON.stringify(gap)}`
  );
}

function isDirective(comment) {
  const body = comment.replace(/\*\/$/, "").slice(2);
  const lines = [body, body.split(new RegExp(BREAK)).at(-1)];
  return lines.some((line) => DIRECTIVE.test(line.replace(/^[\s*/]+/, "")));
}

/** The comments after `position`, and where the code after them starts. */
function commentsFrom(text, position) {
  const comments = [];
  let end = position;
  for (;;) {
    NEXT_COMMENT.lastIndex = end;
    const match = NEXT_COMMENT.exec(text);
    if (!match) break;
    comments.push(match[1]);
    end = NEXT_COMMENT.lastIndex;
  }
  const code = end + matchAt(/\s*/y, text, end).length;
  return { comments, code };
}

/** Whether the code at `position` starts the function `block` names. */
function startsItsFunction(text, position, block) {
  const name = block.match(/(\S+) - Automatically generated/)[1];
  // Comments may sit inside the export statement and the function's header.
  const gap = String.raw`(?:\s|${COMMENT})*`;
  const named =
    name === "anonymousFunction"
      ? ""
      : name.replace(/[$]/g, String.raw`\$&`) + String.raw`(?![\w$])`;
  const header = sticky(
    String.raw`(?:export${gap}(?:default${gap})?)?(?:async${gap})?function(?![\w$])${gap}\*?${gap}(?:${named}|(?=[(<]))`
  );
  return matchAt(header, text, position) !== undefined;
}

/** Whether only comments separate `position` from the function `block` names. */
function assertAboveItsFunction(output, position, block, { inserted }) {
  const { comments, code } = commentsFrom(output, position);

  assert.ok(
    startsItsFunction(output, code, block),
    `the block ${block} is not above its function: ` +
      JSON.stringify(output.slice(position, position + 80))
  );
  if (inserted && comments.length > 0) {
    assert.ok(
      isDirective(comments[0]),
      `a new block is separated from its function by ${comments[0]}`
    );
  }
}

/** Our block takes the file's line ending and the indentation of its line. */
function assertLaidOut(source, output, start, block) {
  const before = output.slice(0, start);
  const breaks = before.match(new RegExp(BREAK, "g"));
  const eol = breaks?.at(-1) ?? source.match(new RegExp(BREAK))?.[0] ?? "\n";
  const lineStart = before.split(new RegExp(BREAK)).at(-1).replace("\uFEFF", "");
  const indent = lineStart.match(new RegExp(SPACES))[0];

  const parts = block.split(new RegExp(`(${BREAK})`));
  for (let k = 1; k < parts.length; k += 2) {
    assert.equal(parts[k], eol, "a line ending of another kind");
    const line = parts[k + 1];
    assert.ok(
      line === "" || line.startsWith(`${indent} *`),
      `wrong indentation: ${JSON.stringify(line)}`
    );
  }
  return { eol, indent };
}

// Spaces and one-line block comments, then code: not a line break, a `//`
// comment or the end of the file.
const CODE_ON_LINE = sticky(
  String.raw`${SPACES}(?:\/\*(?:(?!\*\/)${NOT_BREAK})*\*\/${SPACES})*(?!\/[/*])\S`
);

/**
 * After the block replacing the comment that ends at `i`: code that was on that
 * line must now start its own, with the block's line ending and indentation.
 * Returns where to go on in `source` and in `output`.
 */
function afterReplaced(source, output, i, j, { eol, indent }) {
  if (matchAt(CODE_ON_LINE, source, i) === undefined) return { i, j };
  assert.equal(
    output.slice(j, j + eol.length + indent.length),
    eol + indent,
    "code on the line of a replaced block"
  );
  return {
    i: i + matchAt(sticky(SPACES), source, i).length,
    j: j + eol.length + indent.length,
  };
}

/** A directive right above a function in `source` must still be there. */
function assertDirectivesAdjacent(source, output) {
  const between = String.raw`(?:\s|\/\/${NOT_BREAK}*|\/\*(?!\*)(?:(?!\*\/)[\s\S])*\*\/)*`;
  const sameLine = String.raw`(?:\/\*(?:(?!\*\/)${NOT_BREAK})*\*\/${SPACES})*`;
  const rest = sticky(
    String.raw`${between}${sameLine}(?:export\s+(?:default\s+)?)?(?:async\s+)?function(?![\w$])[^(]*\(`
  );
  const count = (text, part) => text.split(part).length - 1;

  for (const match of source.matchAll(new RegExp(COMMENT, "g"))) {
    if (!isDirective(match[0])) continue;
    const tail = matchAt(rest, source, match.index + match[0].length);
    if (tail === undefined) continue;
    const together = match[0] + tail;
    assert.ok(
      count(output, together) >= count(source, together),
      `a directive was separated from its function: ${together}`
    );
  }
}

/**
 * Walk `output` against `source`, allowing only two differences: a generated
 * block inserted above its function, and, with `overwrite`, a generated block in
 * place of one of the comments in `replaces`, which must be exactly those
 * replaced, in order. `replaces: null` leaves the list to the caller. With
 * `overwrite` the comments named by `removes` and `moves` must also be gone, as
 * in `removalRegions`.
 */
export function compareBlocks(
  source,
  output,
  { filename, overwrite = false, replaces = [], removes = [], moves = [] } = {}
) {
  const types = declaredTypes(source, filename);
  const declared = { source, filename: filename ?? "a.js", types };
  if (!overwrite) removes = moves = [];
  const regions = removalRegions(source, removes, moves);
  let region = 0;
  // The source without what was taken out, spaced as the output has it.
  let remaining = "";
  let copied = 0;
  let inserted = 0;
  const replaced = [];
  let i = 0;
  let j = 0;

  while (j < output.length) {
    const next = regions[region];
    if (next && i === next.from) {
      const gap = matchAt(/\s*/y, output, j);
      assertGap(source, next, gap);
      remaining += source.slice(copied, next.from) + gap;
      copied = next.to;
      i = next.to;
      j += gap.length;
      region += 1;
      continue;
    }

    const block = matchAt(GENERATED, output, j);

    if (block && source.startsWith(block, i)) {
      // With -o, an identical block above its function counts as replaced.
      const { comments, code } = commentsFrom(output, j + block.length);
      const isReplaced =
        overwrite &&
        !comments.some((c) => c.startsWith("/**")) &&
        startsItsFunction(output, code, block);
      const style = isReplaced && assertLaidOut(source, output, j, block);
      i += block.length;
      j += block.length;
      if (isReplaced) {
        replaced.push(block);
        ({ i, j } = afterReplaced(source, output, i, j, style));
      }
    } else if (block) {
      const after = j + block.length;
      const gap = matchAt(BREAK_AND_INDENT, output, after);
      const old = overwrite ? matchAt(JSDOC, source, i) : undefined;
      const isReplacement =
        old !== undefined &&
        !(gap && output.startsWith(old, after + gap.length));
      const style = assertLaidOut(source, output, j, block);
      const { eol, indent } = style;
      assertWellFormed(block, declared);
      assert.ok(!followsExport(output, j), "a block written after export");
      assertAboveItsFunction(output, after, block, {
        inserted: !isReplacement,
      });

      if (isReplacement) {
        replaced.push(old);
        ({ i, j } = afterReplaced(source, output, i + old.length, after, style));
      } else {
        assert.equal(gap, eol + indent, "the line after a new block");
        inserted += 1;
        j = after + gap.length;
      }
    } else {
      assert.equal(
        output[j],
        source[i],
        `output differs from the source outside our blocks, at ${i}: ` +
          JSON.stringify(output.slice(j, j + 60))
      );
      // Advance to the next possible block in one step.
      let step = 1;
      while (
        j + step < output.length &&
        output[j + step] === source[i + step] &&
        !output.startsWith("/**", j + step) &&
        i + step !== regions[region]?.from
      ) {
        step += 1;
      }
      i += step;
      j += step;
    }
  }

  assert.equal(source.slice(i), "", "the end of the source is missing");
  assert.equal(region, regions.length, "a comment was not taken out");
  if (replaces !== null) {
    assert.deepEqual(replaced, overwrite ? replaces : [], "replaced comments");
  }
  assertDirectivesAdjacent(remaining + source.slice(copied), output);
  return { inserted, replaced };
}

/** The reading of `code` with the fewest errors. */
function read(code, filename) {
  const typescript = /\.[mc]?tsx?$/i.test(filename);
  const jsx = !/\.[mc]?ts$/i.test(filename);
  let best;
  let failure;

  for (const decorators of ["decorators", "decorators-legacy"]) {
    for (const allowAwaitOutsideFunction of [true, false]) {
      try {
        const ast = parse(code.replace(/^\uFEFF/, ""), {
          sourceType: /\.m[jt]s$/i.test(filename) ? "module" : "unambiguous",
          plugins: [
            decorators,
            "decoratorAutoAccessors",
            "explicitResourceManagement",
            ...(typescript ? ["typescript"] : []),
            ...(jsx ? ["jsx"] : []),
          ],
          errorRecovery: true,
          allowReturnOutsideFunction: true,
          allowAwaitOutsideFunction,
          allowSuperOutsideMethod: true,
          allowUndeclaredExports: true,
          allowNewDotTargetOutsideFunction: true,
          attachComment: false,
        });
        if (!best || ast.errors.length < best.errors.length) best = ast;
      } catch (error) {
        failure ??= error;
      }
    }
  }
  if (!best) throw failure;
  return best;
}

/** The code's structure without positions or comments, and its error count. */
function shape(code, filename) {
  const best = read(code, filename);

  const ignored = new Set(["start", "end", "loc", "comments", "extra", "errors"]);
  const json = JSON.stringify(best.program, (key, value) => {
    if (ignored.has(key)) return undefined;
    return typeof value === "bigint" ? `${value}n` : value;
  });
  return { json, errors: best.errors.length };
}

/**
 * Transform `source` and fail unless the result is safe to write. `replaces`
 * lists the comments `overwrite` may replace, and `removes` and `moves` those it
 * may take out, as in `compareBlocks`.
 */
export function assertSafe(
  source,
  { filename, overwrite = false, replaces = [], removes = [], moves = [] }
) {
  const result = transform(source, { filename, overwrite });
  const found = compareBlocks(source, result.code, {
    filename,
    overwrite,
    replaces,
    removes,
    moves,
  });
  // A moved block reads as a new one above export, but counts as replaced.
  const moved = overwrite ? moves.length : 0;

  assert.equal(found.inserted - moved, result.added, "`added` count");
  assert.equal(
    found.replaced.length + moved,
    result.replaced,
    "`replaced` count"
  );

  if (result.code !== source) {
    const before = shape(source, filename);
    const after = shape(result.code, filename);
    assert.equal(after.errors, before.errors, "parse errors changed");
    assert.ok(after.json === before.json, "the code's structure changed");
  }

  const again = transform(result.code, { filename, overwrite });
  assert.equal(again.code, result.code, "a second run changed the output");

  return { ...result, replacedComments: found.replaced };
}
