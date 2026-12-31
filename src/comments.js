// Finds a function's JSDoc among the comments, and edits the source string
// around it. Everything outside the edits stays byte for byte.

const LINE_BREAK = /\r\n|[\n\r\u2028\u2029]/;

// Comments that act on the line after them, so must stay next to the code.
const DIRECTIVE =
  /^(@ts-ignore|@ts-expect-error|eslint-disable-next-line|prettier-ignore|biome-ignore|\$FlowFixMe|deno-lint-ignore|oxlint-disable-next-line|(istanbul|c8|v8)\s+ignore|[@#]__\w+__)/;

// Tags of blocks that describe the file or a type, not the function below.
const FILE_TAG =
  /(?<![\w{@])@(license|preserve|copyright|file|fileoverview|overview|module|typedef|callback|import|jsx|jsxImportSource|jsxRuntime|jsxFrag|flow|format|refresh|jest-environment|vitest-environment)(?![\w$/-])/;

// A comment line that starts like a license notice; a mention further along a
// sentence is documentation.
const LICENSE =
  /^[\s*]*(SPDX-License-Identifier|Copyright\s*:?\s*(\d{4}|\(c\)|©)|(This (file|code|source code|software) is )?Licensed under)/im;

// TypeScript reads a directive from the last line of a block comment.
function isDirective(comment) {
  const lines = [comment.value];
  if (comment.type === "CommentBlock") {
    lines.push(comment.value.split(LINE_BREAK).at(-1));
  }
  return lines.some((line) => DIRECTIVE.test(line.replace(/^[\s*/]+/, "")));
}

// Exactly `/**`: not `/*`, `/*!`, `/***`, `/**/` or `/**!`.
const isDocShaped = (source, comment) =>
  comment.type === "CommentBlock" &&
  /^\/\*\*(?![*/!])/.test(source.slice(comment.start, comment.start + 4));

// Blocks that describe the file or a type: those with a file-level tag, and
// untagged license headers.
const isFileLevel = (comment) =>
  FILE_TAG.test(comment.value) ||
  (LICENSE.test(comment.value) &&
    !/@(param|arg|argument|returns?)(?![\w-])/.test(comment.value));

/** Where each line of `source` starts, and the file's line ending. */
function indexLines(source) {
  const starts = [0];
  for (const match of source.matchAll(new RegExp(LINE_BREAK, "g"))) {
    starts.push(match.index + match[0].length);
  }
  return { starts, eol: source.match(LINE_BREAK)?.[0] ?? "\n" };
}

/** How many of the sorted `items` have a key of at most `limit`. */
function countUpTo(items, limit, key = (item) => item) {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (key(items[middle]) <= limit) low = middle + 1;
    else high = middle;
  }
  return low;
}

/**
 * What the functions of one file share, worked out once: scanning the source for
 * each of them would be quadratic.
 */
export function readFile(source, comments) {
  return { source, comments, lines: indexLines(source) };
}

/**
 * Look at the comments above a function. Returns its JSDoc block as `doc`, if it
 * has one; otherwise `insertAt`, where a new block goes. `locked` marks a `doc`
 * that can't grow to several lines without moving a directive off its target.
 */
export function inspectFunction(file, { node, previousEnd }) {
  const { source, comments } = file;
  const between = (from, to) => source.slice(from, to);
  const onSameLine = (from, to) => !LINE_BREAK.test(between(from, to));
  let insertAt = node.start;
  let pastFileBlock = false;
  let cursor = node.start;

  const last = countUpTo(comments, node.start, (comment) => comment.end) - 1;
  for (let i = last; i >= 0; i -= 1) {
    const comment = comments[i];
    if (between(comment.end, cursor).trim() !== "") break;
    cursor = comment.start;

    const directive = isDirective(comment);
    // A comment that starts and ends on the line where the previous statement
    // (or the opening `{` or `case x:`) ends belongs to that line.
    const trailing =
      previousEnd !== undefined &&
      onSameLine(previousEnd, comment.end) &&
      !onSameLine(comment.end, node.start);

    if (!directive && !trailing && isDocShaped(source, comment)) {
      if (!isFileLevel(comment)) {
        const above = comments[i - 1];
        const locked =
          above !== undefined &&
          isDirective(above) &&
          between(above.end, comment.start).trim() === "" &&
          !onSameLine(above.end, comment.start) &&
          onSameLine(comment.end, node.start);
        return { doc: comment, locked };
      }
      pastFileBlock = true;
    }

    if (directive && !pastFileBlock) insertAt = comment.start;
    if (trailing) break;
  }

  return { insertAt };
}

/** The line ending in use at `position`, and the indentation of its line. */
function lineStyle({ source, lines }, position) {
  const start = lines.starts[countUpTo(lines.starts, position) - 1];
  const before = source.slice(Math.max(0, start - 2), start);
  const eol = before === "\r\n" ? before : before.at(-1) ?? lines.eol;

  const spaces = /[^\S\r\n\u2028\u2029]*/y;
  spaces.lastIndex = start;
  return { eol, indent: spaces.exec(source)[0] };
}

function layOut(block, { eol, indent }) {
  return block
    .split("\n")
    .map((line, index) => (index > 0 && line ? indent + line : line))
    .join(eol);
}

/** An edit putting `block` on its own line(s) just before `position`. */
export function insertion(file, position, block) {
  const style = lineStyle(file, position);
  const text = layOut(block, style) + style.eol + style.indent;
  return { start: position, end: position, text };
}

/** An edit putting `block` where `comment` is. */
export function replacement(file, comment, block) {
  const text = layOut(block, lineStyle(file, comment.start));
  return { start: comment.start, end: comment.end, text };
}

/** Apply edits that don't overlap and are sorted by position. */
export function applyEdits(source, edits) {
  const parts = [];
  let done = 0;
  for (const { start, end, text } of edits) {
    parts.push(source.slice(done, start), text);
    done = end;
  }
  parts.push(source.slice(done));
  return parts.join("");
}
