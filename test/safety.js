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

const matchAt = (pattern, text, index) => {
  pattern.lastIndex = index;
  return pattern.exec(text)?.[0];
};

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
function assertAboveItsFunction(output, position, block, { inserted }) {
  const name = block.match(/(\S+) - Automatically generated/)[1];
  const { comments, code } = commentsFrom(output, position);
  const gap = String.raw`(?:\s|${BLOCK_COMMENT})*`;
  const named =
    name === "anonymousFunction"
      ? ""
      : name.replace(/[$]/g, String.raw`\$&`) + String.raw`(?![\w$])`;
  const header = sticky(
    String.raw`(?:async${gap})?function(?![\w$])${gap}\*?${gap}(?:${named}|(?=[(<]))`
  );

  assert.ok(
    matchAt(header, output, code) !== undefined,
    `a block for ${name} is not above its function: ` +
      JSON.stringify(output.slice(position, position + 80))
  );
  if (inserted && comments.length > 0) {
    assert.ok(
      isDirective(comments[0]),
      `a new block for ${name} is separated from it by ${comments[0]}`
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

/** A directive right above a function in `source` must still be there. */
function assertDirectivesAdjacent(source, output) {
  const between = String.raw`(?:\s|\/\/${NOT_BREAK}*|\/\*(?!\*)(?:(?!\*\/)[\s\S])*\*\/)*`;
  const sameLine = String.raw`(?:\/\*(?:(?!\*\/)${NOT_BREAK})*\*\/${SPACES})*`;
  const rest = sticky(
    String.raw`${between}${sameLine}(?:async\s+)?function(?![\w$])[^(]*\(`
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
 * replaced, in order. `replaces: null` leaves the list to the caller.
 */
export function compareBlocks(
  source,
  output,
  { overwrite = false, replaces = [] } = {}
) {
  let inserted = 0;
  const replaced = [];
  let i = 0;
  let j = 0;

  while (j < output.length) {
    const block = matchAt(GENERATED, output, j);

    if (block && source.startsWith(block, i)) {
      // With -o, an identical block above its function counts as replaced.
      const { comments } = commentsFrom(output, j + block.length);
      if (overwrite && !comments.some((c) => c.startsWith("/**"))) {
        replaced.push(block);
      }
      i += block.length;
      j += block.length;
    } else if (block) {
      const after = j + block.length;
      const gap = matchAt(BREAK_AND_INDENT, output, after);
      const old = overwrite ? matchAt(JSDOC, source, i) : undefined;
      const isReplacement =
        old !== undefined &&
        !(gap && output.startsWith(old, after + gap.length));
      const { eol, indent } = assertLaidOut(source, output, j, block);
      assertAboveItsFunction(output, after, block, {
        inserted: !isReplacement,
      });

      if (isReplacement) {
        replaced.push(old);
        i += old.length;
        j = after;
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
        !output.startsWith("/**", j + step)
      ) {
        step += 1;
      }
      i += step;
      j += step;
    }
  }

  assert.equal(source.slice(i), "", "the end of the source is missing");
  if (replaces !== null) {
    assert.deepEqual(replaced, overwrite ? replaces : [], "replaced comments");
  }
  assertDirectivesAdjacent(source, output);
  return { inserted, replaced };
}

/** The code's structure without positions or comments, and its error count. */
function shape(code, filename) {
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

  const ignored = new Set(["start", "end", "loc", "comments", "extra", "errors"]);
  const json = JSON.stringify(best.program, (key, value) => {
    if (ignored.has(key)) return undefined;
    return typeof value === "bigint" ? `${value}n` : value;
  });
  return { json, errors: best.errors.length };
}

/**
 * Transform `source` and fail unless the result is safe to write. `replaces`
 * lists the comments `overwrite` may replace, as in `compareBlocks`.
 */
export function assertSafe(source, { filename, overwrite = false, replaces = [] }) {
  const result = transform(source, { filename, overwrite });
  const found = compareBlocks(source, result.code, { overwrite, replaces });

  assert.equal(found.inserted, result.added, "`added` count");
  assert.equal(found.replaced.length, result.replaced, "`replaced` count");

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
