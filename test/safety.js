// The safety check of PLAN.md "Testing strategy": output minus our blocks equals
// the input, the output parses again, and a second run changes nothing. It
// deliberately shares no code with src/, so a bug there cannot hide itself.
// Later tasks: add fixtures to fixtures.js, or call `assertSafe` directly.
import assert from "node:assert/strict";
import { parse } from "@babel/parser";
import transform from "../src/transform.js";
import {
  assertWellFormed,
  BREAK,
  walk,
  WORD_NAME,
  writable,
} from "./safety-types.js";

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
  /^(@ts-ignore|@ts-expect-error|[\w-]+-next-line|prettier-ignore|biome-ignore|\$FlowFixMe|deno-lint-ignore|(istanbul|c8|v8)\s+ignore|[@#]__\w+__)/;

// Directives about the next line with code, and about their own line.
const NEXT_LINE =
  /^(@ts-ignore|@ts-expect-error|[\w-]+-next-line|prettier-ignore|biome-ignore|\$FlowFixMe|deno-lint-ignore)(?![\w-])/;
const SAME_LINE = /^([\w-]+-disable-line|\$FlowFixMe)(?![\w-])/;

// Tags that give the function below its type, so its block may not be lost.
const TYPING =
  /^[\s/*]*(@(type|satisfies|overload|this|template)(?![\w$/-])|@[\w$-]+[^\r\n\u2028\u2029]*\s@type\s*\{)/m;

const assertNotTyping = (comment) =>
  assert.ok(
    !TYPING.test(comment),
    `a block that types its function was taken: ${comment}`
  );

const bare = (node) =>
  /^TS(As|Satisfies)Expression$/.test(node?.type)
    ? bare(node.expression)
    : node;

const functionIn = (node) => {
  const value = bare(node);
  return /^(ArrowFunction|Function)Expression$/.test(value?.type)
    ? value
    : undefined;
};

/** The function `node` holds, as the flag table of PLAN.md has it. */
function held(node, parent) {
  switch (node.type) {
    case "FunctionDeclaration":
      return { fn: node };
    case "VariableDeclaration": {
      const [first, second] = node.declarations;
      if (parent?.type === "ForStatement" || second) return undefined;
      if (first.id.type !== "Identifier") return undefined;
      return { fn: functionIn(first.init), key: first.id };
    }
    case "ExpressionStatement": {
      const { type, operator, left, right } = node.expression;
      if (type !== "AssignmentExpression" || operator !== "=") return undefined;
      if (left.type === "Identifier") {
        return { fn: functionIn(right), key: left };
      }
      if (left.type !== "MemberExpression") return undefined;
      const whole =
        left.object.name === "module" && left.property.name === "exports";
      return {
        fn: functionIn(right),
        key: whole ? undefined : left.property,
        computed: left.computed,
      };
    }
    case "ObjectMethod":
    case "ClassMethod":
    case "ClassPrivateMethod":
      return { fn: node, key: node.key, computed: node.computed };
    case "ObjectProperty":
    case "ClassProperty":
    case "ClassPrivateProperty":
    case "ClassAccessorProperty":
      if (node.type === "ObjectProperty" && parent.type !== "ObjectExpression") {
        return undefined;
      }
      return {
        fn: functionIn(node.value),
        key: node.key,
        computed: node.computed,
      };
    case "ExportDefaultDeclaration":
      return { fn: functionIn(node.declaration) };
    default:
      return undefined;
  }
}

/**
 * The statements of `code` a block may go above, keyed by where they start, as
 * `{ fn, name, headEnd }`. Worked out from our own parse.
 */
function holdersOf(code, filename, allFunctions) {
  const holders = new Map();
  const taken = new Set();
  const nested = new Set();
  let program;
  try {
    program = read(code, filename).program;
  } catch (error) {
    assert.fail(`the code doesn't parse: ${error.message}`);
  }

  // Parents come before their children.
  for (const [node, parent] of walk(program)) {
    if (nested.has(parent) || parent?.type === "FunctionDeclaration") {
      nested.add(node);
    }
    if (taken.has(node)) continue;
    let inner = node;
    if (
      /^Export(Named|Default)Declaration$/.test(node.type) &&
      /^(Function|Variable)Declaration$/.test(node.declaration?.type)
    ) {
      inner = node.declaration;
      taken.add(inner);
    }
    const found = held(inner, parent);
    if (!found?.fn || !found.fn.body) continue;
    if (
      !allFunctions &&
      (inner.type !== "FunctionDeclaration" || nested.has(node))
    ) {
      continue;
    }
    const start = Math.min(node.start, node.decorators?.[0]?.start ?? Infinity);
    holders.set(start, {
      fn: found.fn,
      name:
        found.fn.id?.name ??
        writable(found.key, found.computed) ??
        "anonymousFunction",
      headEnd: found.fn === inner ? found.key?.start ?? inner.start : found.fn.start,
    });
  }
  return holders;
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
function removalRegions(source, removes, moves, holders) {
  const inHeader = (index) => {
    const bom = source.startsWith("\uFEFF") ? 1 : 0;
    return [...holders()].some(
      ([start, { headEnd }]) => start + bom < index && index < headEnd + bom
    );
  };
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
      assertNotTyping(match[0]);
      assert.ok(
        followsExport(source, match.index) || inHeader(match.index),
        `only a block inside a statement's header may move: ${match[0]}`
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

/** Whether only comments separate `position` from the function `block` names. */
function assertAboveItsFunction(output, position, block, holder, { inserted }) {
  const { comments } = commentsFrom(output, position);

  assert.ok(
    holder !== undefined && holder.name === nameIn(block),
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

const nameIn = (block) => block.match(/(\S+) - Automatically generated/)[1];

/** Our block takes the file's line ending and the indentation of its line. */
function assertLaidOut(source, output, start, block) {
  // Back to the line break before the block, not over the whole file.
  let from = start;
  while (from > 0 && !"\r\n\u2028\u2029".includes(output[from - 1])) from -= 1;
  const eol =
    from === 0
      ? source.match(new RegExp(BREAK))?.[0] ?? "\n"
      : output.slice(from - 2, from) === "\r\n"
        ? "\r\n"
        : output[from - 1];
  const lineStart = output.slice(from, start).replace("\uFEFF", "");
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
function assertDirectivesAdjacent(source, output, holders) {
  const between = String.raw`(?:\s|\/\/${NOT_BREAK}*|\/\*(?!\*)(?:(?!\*\/)[\s\S])*\*\/)*`;
  const sameLine = String.raw`(?:\/\*(?:(?!\*\/)${NOT_BREAK})*\*\/${SPACES})*`;
  const rest = sticky(between + sameLine);
  const bom = source.startsWith("\uFEFF") ? 1 : 0;
  const count = (text, part) => text.split(part).length - 1;

  for (const match of source.matchAll(new RegExp(COMMENT, "g"))) {
    if (!isDirective(match[0])) continue;
    const end = match.index + match[0].length;
    const code = end + matchAt(rest, source, end).length;
    if (!holders().has(code - bom)) continue;
    // The statement's first word is enough to say what follows.
    const word = matchAt(/[\p{ID_Continue}$]+|[\s\S]/uy, source, code);
    const together = source.slice(match.index, code) + word;
    assert.ok(
      count(output, together) >= count(source, together),
      `a directive was separated from its function: ${together}`
    );
  }
}

/** A block without a tag, with an empty line under it, heads a section. */
function assertNotHeader(source, comment, end) {
  if (/^[\s/*]*@[A-Za-z]/m.test(comment)) return;
  const { code } = commentsFrom(source, end);
  const between = source.slice(end, code).split(new RegExp(BREAK));
  assert.ok(
    !between.slice(1, -1).some((line) => line.trim() === ""),
    `a section header was taken: ${comment}`
  );
}

/**
 * Each line directive of `text`, with the code on the line it covers, without
 * comments or spacing.
 */
function coveredLines(text, filename) {
  const code = text.replace(/^\uFEFF/, "");
  const { comments } = read(code, filename);
  let bare = "";
  let done = 0;
  for (const { start, end } of comments) {
    const blank = code.slice(start, end).replace(/[^\r\n\u2028\u2029]/g, " ");
    bare += code.slice(done, start) + blank;
    done = end;
  }
  const lines = (bare + code.slice(done)).split(new RegExp(BREAK));
  const lineOf = (position) =>
    code.slice(0, position).split(new RegExp(BREAK)).length - 1;
  const squash = (line = "") => line.replace(/\s/g, "");

  const covered = [];
  for (const { start, end } of comments) {
    const comment = code.slice(start, end);
    const body = comment.replace(/\*\/$/, "").slice(2).split(new RegExp(BREAK));
    const says = (pattern) =>
      [body[0], body.at(-1)].some((line) =>
        pattern.test(line.replace(/^[\s*/]+/, ""))
      );
    if (says(SAME_LINE)) {
      covered.push({ comment, code: squash(lines[lineOf(start)]) });
    }
    if (says(NEXT_LINE)) {
      let next = lineOf(end) + 1;
      while (next < lines.length && squash(lines[next]) === "") next += 1;
      covered.push({ comment, code: squash(lines[next]) });
    }
  }
  return covered;
}

/** The code on each directive's line in `source` must still be on it. */
function assertCoveredLinesKept(source, output, filename) {
  if (!/-line|@ts-|-ignore|FlowFixMe/.test(source)) return;
  const after = coveredLines(output, filename);
  for (const { comment, code } of coveredLines(source, filename)) {
    const at = after.findIndex(
      (other) => other.comment === comment && other.code.includes(code)
    );
    assert.ok(
      at >= 0,
      `code moved off the line its directive covers: ${comment} ${code}`
    );
    after.splice(at, 1);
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
  {
    filename = "a.js",
    overwrite = false,
    allFunctions = false,
    replaces = [],
    removes = [],
    moves = [],
  } = {}
) {
  if (!overwrite) removes = moves = [];
  // Parsed only when needed, and once.
  let sourceHolders;
  let written;
  const holdersIn = () =>
    (sourceHolders ??= holdersOf(source, filename, true));
  const bom = output.startsWith("\uFEFF") ? 1 : 0;
  /** The holder that starts at `position` of the output, and what it is in. */
  const parsedOutput = () => {
    if (!written) {
      const code = output.slice(bom);
      const holders = holdersOf(code, filename, allFunctions);
      const { program, comments } = read(code, filename);
      written = { code, holders, program, comments };
    }
    return written;
  };
  // Semicolon-first style: the `;` that leads the statement is under the block.
  const holderAt = (position) => {
    let code = position;
    while (output[code] === ";") code = commentsFrom(output, code + 1).code;
    return parsedOutput().holders.get(code - bom);
  };
  const regions = removalRegions(source, removes, moves, holdersIn);
  let region = 0;
  // The source without what was taken out, spaced as the output has it.
  let remaining = "";
  let copied = 0;
  let inserted = 0;
  const replaced = [];
  // Blocks of those written again as they were.
  let identical = 0;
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
        holderAt(code)?.name === nameIn(block);
      const style = isReplaced && assertLaidOut(source, output, j, block);
      i += block.length;
      j += block.length;
      if (isReplaced) {
        replaced.push(block);
        const before = j;
        ({ i, j } = afterReplaced(source, output, i, j, style));
        if (j === before) identical += 1;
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
      assert.ok(!followsExport(output, j), "a block written after export");
      const holder = holderAt(commentsFrom(output, after).code);
      assertAboveItsFunction(output, after, block, holder, {
        inserted: !isReplacement,
      });
      assertWellFormed(block, holder, parsedOutput());

      if (isReplacement) {
        assertNotTyping(old);
        assertNotHeader(source, old, i + old.length);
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
  assertCoveredLinesKept(source, output, filename);
  const kept = remaining + source.slice(copied);
  let keptHolders;
  assertDirectivesAdjacent(
    kept,
    output,
    () => (keptHolders ??= holdersOf(kept, filename, true))
  );
  return { inserted, replaced, identical };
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
        if (best.errors.length === 0) return best;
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
  {
    filename,
    overwrite = false,
    allFunctions = false,
    replaces = [],
    removes = [],
    moves = [],
  }
) {
  const options = { filename, overwrite, allFunctions };
  const result = transform(source, options);
  const found = compareBlocks(source, result.code, {
    ...options,
    replaces,
    removes,
    moves,
  });
  // A moved block reads as a new one above export, but counts as replaced.
  const moved = overwrite ? moves.length : 0;

  assert.equal(found.inserted - moved, result.added, "`added` count");
  assert.equal(
    found.replaced.length - found.identical + moved,
    result.replaced,
    "`replaced` count"
  );

  if (result.code !== source) {
    const before = shape(source, filename);
    const after = shape(result.code, filename);
    assert.equal(after.errors, before.errors, "parse errors changed");
    assert.ok(after.json === before.json, "the code's structure changed");
  }

  const again = transform(result.code, options);
  assert.equal(again.code, result.code, "a second run changed the output");

  return { ...result, replacedComments: found.replaced };
}
