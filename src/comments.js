// Finds a function's JSDoc among the comments, and edits the source string
// around it. Everything outside the edits stays byte for byte.

const LINE_BREAK = /\r\n|[\n\r\u2028\u2029]/;
const WORD = /[\p{ID_Continue}$\u200C\u200D]/u;

// Comments that act on the line after them, so must stay next to the code.
const DIRECTIVE =
  /^(@ts-ignore|@ts-expect-error|[\w-]+-next-line|prettier-ignore|biome-ignore|\$FlowFixMe|deno-lint-ignore|(istanbul|c8|v8)\s+ignore|[@#]__\w+__)/;

// Directives about one line: the next one with code, or the one they are on.
const NEXT_LINE =
  /^(@ts-ignore|@ts-expect-error|[\w-]+-next-line|prettier-ignore|biome-ignore|\$FlowFixMe|deno-lint-ignore)(?![\w-])/;
const SAME_LINE = /^([\w-]+-disable-line|\$FlowFixMe)(?![\w-])/;

// A tag at the start of a comment line.
const TAG = /^[\s*]*@[A-Za-z]/m;

// Two line breaks with only spaces between; `\r\n` counts as one.
const BLANK_LINE =
  /(\r\n|\r(?!\n)|[\n\u2028\u2029])[^\S\r\n\u2028\u2029]*[\r\n\u2028\u2029]/;

// Tags of blocks that describe the file or a type, not the function below. They
// count only at the start of a comment line; further along, they are prose.
const FILE_TAG =
  /^[\s*]*@(license|preserve|copyright|file|fileoverview|overview|module|typedef|callback|import|jsx|jsxImportSource|jsxRuntime|jsxFrag|flow|format|refresh|jest-environment|vitest-environment)(?![\w$/-])/m;

// A comment line that starts like a license notice; a mention further along a
// sentence is documentation.
const LICENSE =
  /^[\s*]*(SPDX-License-Identifier|Copyright\s*:?\s*(\d{4}|\(c\)|©)|(This (file|code|source code|software) is )?Licensed under)/im;

// TypeScript reads a directive from the last line of a block comment.
function isDirective(comment, pattern = DIRECTIVE) {
  const lines = [comment.value];
  if (comment.type === "CommentBlock") {
    lines.push(comment.value.split(LINE_BREAK).at(-1));
  }
  return lines.some((line) => pattern.test(line.replace(/^[\s*/]+/, "")));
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

/** The comments lying wholly between `from` and `to`. */
export function commentsWithin({ comments }, from, to) {
  const first = countUpTo(comments, from - 1, (comment) => comment.start);
  const end = countUpTo(comments, to, (comment) => comment.end);
  return comments.slice(first, end);
}

/** The blocks in that range that read as documentation, such as after `export`. */
export function docsWithin(file, from, to) {
  return commentsWithin(file, from, to).filter(
    (comment) =>
      isDocShaped(file.source, comment) &&
      !isDirective(comment) &&
      !isFileLevel(comment)
  );
}

const lineStartAt = ({ lines }, position) =>
  lines.starts[countUpTo(lines.starts, position) - 1];

/** Whether there is code before `position` on its line. */
function followsCode(file, position) {
  const { source, comments } = file;
  const lineStart = lineStartAt(file, position);
  let cursor = position;
  let i = countUpTo(comments, position, (comment) => comment.end) - 1;
  while (i >= 0 && comments[i].end > lineStart) {
    if (source.slice(comments[i].end, cursor).trim() !== "") break;
    cursor = comments[i].start;
    i -= 1;
  }
  return cursor > lineStart && source.slice(lineStart, cursor).trim() !== "";
}

/**
 * Whether a block put at `position`, on the line of the code at `codeStart`,
 * would move code off a line that a directive covers.
 */
export function splitsCoveredLine(file, position, codeStart) {
  const { source, comments, lines } = file;
  if (LINE_BREAK.test(source.slice(position, codeStart))) return false;
  const row = countUpTo(lines.starts, position) - 1;
  const lineStart = lines.starts[row];
  const lineEnd = lines.starts[row + 1] ?? source.length;
  // The whole line moves, and its directive with it.
  if (source.slice(lineStart, position).trim() === "") return false;

  const first = countUpTo(comments, lineStart, (comment) => comment.end);
  for (let i = first; comments[i]?.start < lineEnd; i += 1) {
    if (isDirective(comments[i], SAME_LINE)) return true;
  }

  // Directives above, past blank lines and other comments.
  let cursor = lineStart;
  for (let i = first - 1; i >= 0; i -= 1) {
    if (source.slice(comments[i].end, cursor).trim() !== "") break;
    if (isDirective(comments[i], NEXT_LINE)) return true;
    cursor = comments[i].start;
  }
  return false;
}

/**
 * Whether the block reads as the header of a section, not as the docs of the
 * code at `codeStart`: it has no tag and a blank line follows it.
 */
export function isSectionHeader({ source }, comment, codeStart) {
  return (
    !TAG.test(comment.value) &&
    BLANK_LINE.test(source.slice(comment.end, codeStart))
  );
}

/**
 * Goes back from `position` over whitespace and `;`, no further than `from`.
 * `semicolon` is the first one passed that starts its line, as in the style that
 * leads statements with it.
 */
function skipBack(file, from, position) {
  const { source } = file;
  let start = position;
  let semicolon;
  while (start > from && /[\s;]/.test(source[start - 1])) {
    start -= 1;
    if (source[start] !== ";") continue;
    if (source.slice(lineStartAt(file, start), start).trim() === "") {
      semicolon = start;
    }
  }
  return { start, semicolon };
}

/**
 * Look at the comments above a function, or above the `export` statement holding
 * it. Returns its JSDoc block as `doc`, if it has one, and `insertAt`, where a
 * new block goes. `locked` marks a `doc` that can't grow to several lines
 * without moving a directive off its target.
 */
export function inspectFunction(file, { statement: node, previousEnd }) {
  const { source, comments } = file;
  const between = (from, to) => source.slice(from, to);
  const onSameLine = (from, to) => !LINE_BREAK.test(between(from, to));
  let insertAt = node.start;
  let pastFileBlock = false;
  let cursor = node.start;

  const last = countUpTo(comments, node.start, (comment) => comment.end) - 1;
  for (let i = last; ; i -= 1) {
    const comment = comments[i];
    const back = skipBack(file, comment?.end ?? 0, cursor);
    if (back.semicolon !== undefined && !pastFileBlock) {
      insertAt = back.semicolon;
    }
    if (!comment || back.start !== comment.end) break;
    cursor = comment.start;

    const directive = isDirective(comment);
    // A comment that starts and ends on the line where the previous statement
    // (or the opening `{` or `case x:`) ends belongs to that line. So does one
    // after other code, such as `if (x)`, `else` or a label, and one before the
    // `;` that ends the previous statement.
    const unlisted = previousEnd === undefined || previousEnd > comment.start;
    const afterCode = unlisted
      ? onSameLine(comment.start, comment.end) &&
        followsCode(file, comment.start)
      : onSameLine(previousEnd, comment.end);
    const trailing = afterCode && !onSameLine(comment.end, node.start);

    if (!directive && !trailing && isDocShaped(source, comment)) {
      if (!isFileLevel(comment)) {
        const above = comments[i - 1];
        const locked =
          above !== undefined &&
          isDirective(above) &&
          between(above.end, comment.start).trim() === "" &&
          !onSameLine(above.end, comment.start) &&
          onSameLine(comment.end, node.start);
        return { doc: comment, locked, insertAt };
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
  const start = lineStartAt({ lines }, position);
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

/**
 * An edit putting `block` where `comment` is. If the code at `codeStart` is on
 * the line where the comment ends, it is moved to a line of its own.
 */
export function replacement(file, comment, block, codeStart) {
  const { source } = file;
  const style = lineStyle(file, comment.start);
  let { end } = comment;
  let text = layOut(block, style);

  if (!LINE_BREAK.test(source.slice(end, codeStart))) {
    const spaces = /[^\S\r\n\u2028\u2029]*/y;
    spaces.lastIndex = end;
    end += spaces.exec(source)[0].length;
    text += style.eol + style.indent;
  }

  return { start: comment.start, end, text };
}

/**
 * Edits taking the sorted `comments` out, with the line breaks they brought.
 * Neighbours with only whitespace between them go as one.
 */
export function removals(file, comments) {
  const { source } = file;
  const spans = [];

  for (const { start, end } of comments) {
    const previous = spans.at(-1);
    if (previous && source.slice(previous.end, start).trim() === "") {
      previous.end = end;
    } else {
      spans.push({ start, end });
    }
  }

  return spans.map((span) => removal(file, span));
}

function removal({ source, lines }, { start, end }) {
  const matchAt = (pattern, position) => {
    pattern.lastIndex = position;
    return pattern.exec(source)?.[0];
  };
  const lineStart = lines.starts[countUpTo(lines.starts, start) - 1];
  const alone = source.slice(lineStart, start).trim() === "";
  const spaces = matchAt(/[^\S\r\n\u2028\u2029]*/y, end).length;
  const lineBreak = matchAt(new RegExp(LINE_BREAK, "y"), end + spaces);
  const endsLine = lineBreak !== undefined || end + spaces === source.length;

  let from = start;
  let to = end + spaces;
  if (alone && endsLine) {
    from = lineStart;
    to += lineBreak?.length ?? 0;
  } else if (!alone && endsLine) {
    const next = end + matchAt(/\s*/y, end).length;
    if (source.startsWith("//", next) || source.startsWith("/*", next)) {
      // Joined to this line, a directive would act on another one.
      while (/[^\S\r\n\u2028\u2029]/.test(source[from - 1])) from -= 1;
    } else {
      to = next;
    }
  }

  const glued = WORD.test(source[from - 1] ?? "") && WORD.test(source[to] ?? "");
  return { start: from, end: to, text: glued ? " " : "" };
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
