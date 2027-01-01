#!/usr/bin/env node

import fs from "fs";
import path from "path";
import { program } from "commander";
import { atPosition, describeError } from "./errors.ts";
import { LINE_BREAK } from "./nodes.ts";
import { isTypeScript } from "./parse.ts";
import printable from "./printable.ts";
import transform from "./transform.ts";
import writeFile from "./writeFile.ts";

interface Options {
  overwrite?: boolean;
  dryRun?: boolean;
  allFunctions?: boolean;
}

interface Counts {
  added: number;
  replaced: number;
  removed: number;
}

/** A file as typed, and as messages show it. */
interface InputFile {
  given: string;
  shown: string;
}

// stdout carries only `--dry-run` code; everything said to the user is stderr.
// Each message is one line, so whatever a name or a library put in it is escaped.
const say = (message: string) => process.stderr.write(`${printable(message)}\n`);

const { version } = JSON.parse(
  fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")
) as { version: string };

function summary(
  filePath: string,
  changed: boolean,
  counts: Counts,
  dryRun: boolean | undefined
) {
  if (!changed) {
    return `${dryRun ? "Dry run: no" : "No"} changes to ${filePath}`;
  }
  const { added, replaced, removed } = counts;
  const tally = [
    added > 0 && `${added} new`,
    replaced > 0 && `${replaced} replaced`,
    removed > 0 && `${removed} old removed`,
  ]
    .filter(Boolean)
    .join(", ");

  if (dryRun) return `Dry run: ${filePath} not written (${tally})`;
  if (added > 0) return `✅ JSDoc comments added to ${filePath}: ${tally}`;
  if (replaced > 0) return `✅ JSDoc comments replaced in ${filePath}: ${tally}`;
  // `-o` can change a file only by taking out what 1.x left behind.
  return `✅ Old generated comments removed from ${filePath}: ${tally}`;
}

// Whether the code written last to stdout stopped in the middle of a line.
let midLine = false;

/** Dry-run code, each file's starting on a line of its own. */
function print(code: string) {
  // Nobody is reading any more once a pipe was closed.
  if (code === "" || !process.stdout.writable) return;
  if (midLine) process.stdout.write("\n");
  process.stdout.write(code);
  midLine = !LINE_BREAK.test(code.at(-1)!);
}

/**
 * The bytes of `filePath`. Its type is checked first: a device may never end,
 * and only a dry run has a use for a pipe.
 */
function readInput(filePath: string, dryRun: boolean | undefined) {
  const stats = fs.statSync(filePath);
  const piped = stats.isFIFO() || stats.isSocket();
  if (stats.isFile() || (dryRun && piped)) return fs.readFileSync(filePath);

  const code = stats.isDirectory() ? "EISDIR" : "AUTOJSDOC_SPECIAL";
  throw Object.assign(new Error("Not a regular file."), { code });
}

/**
 * Document one file and tell whether that changes it. Throws if it can't be
 * read, parsed or written.
 */
async function processFile({ given, shown }: InputFile, options: Options) {
  // Fatal: decoding loosely would corrupt bytes far from our comments.
  // The BOM is kept, so it is written back.
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  const bytes = readInput(given, options.dryRun);
  const source = decoder.decode(bytes);

  const result = transform(source, {
    filename: shown,
    overwrite: options.overwrite,
    allFunctions: options.allFunctions,
  });
  const { code, added, replaced, removed, errors } = result;
  const changed = code !== source;

  if (changed && !options.dryRun) await writeFile(given, code, bytes);

  // Babel 8 reports some declarations TypeScript merges as redeclarations.
  const warnings = isTypeScript(shown)
    ? errors.filter(({ reasonCode }) => reasonCode !== "VarRedeclaration")
    : errors;
  if (warnings.length > 0) {
    const more = warnings.length > 1 ? ` (and ${warnings.length - 1} more)` : "";
    say(`Warning: ${atPosition(warnings[0], shown)}${more}`);
  }
  if (options.dryRun) print(code);
  const counts = { added, replaced, removed };
  say(summary(shown, changed, counts, options.dryRun));
  return changed;
}

/** The same for every path to one file, so that it is processed once. */
function identity(filePath: string) {
  try {
    const { dev, ino } = fs.statSync(filePath, { bigint: true });
    // Some file systems have no file numbers.
    return ino ? `${dev}:${ino}` : fs.realpathSync.native(filePath);
  } catch {
    return filePath;
  }
}

/**
 * One path for each file, in the order given. The file system gets the path as
 * typed, since folding `link/..` away can name another file. Messages show the
 * absolute path.
 */
function uniquePaths(files: string[]) {
  const paths = new Map<string, InputFile>();
  for (const given of files) {
    const key = identity(given);
    if (!paths.has(key)) paths.set(key, { given, shown: path.resolve(given) });
  }
  return [...paths.values()];
}

function total(
  {
    changed,
    unchanged,
    failed,
  }: { changed: number; unchanged: number; failed: number },
  dryRun: boolean | undefined
) {
  const tally = [
    changed > 0 && `${changed} ${dryRun ? "to change" : "changed"}`,
    unchanged > 0 && `${unchanged} unchanged`,
    failed > 0 && `${failed} failed`,
  ]
    .filter(Boolean)
    .join(", ");
  return `${changed + unchanged + failed} files: ${tally}`;
}

// A reader such as `head` may close the pipe before all the code is written.
process.stdout.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code === "EPIPE") return;
  say(`Error: ${error.message}`);
  process.exitCode = 1;
});

// Commander quotes what was typed. Only the break before its suggestion is its own.
function outputError(message: string, write: (text: string) => void) {
  const lines = message.replace(/\n$/, "").split(/\n(?=\(Did you mean [^\n]*\?\)$)/);
  write(`${lines.map(printable).join("\n")}\n`);
}

program
  .configureOutput({ outputError })
  .version(version)
  .argument(
    "<files...>",
    "JavaScript or TypeScript files to generate JSDoc comments for"
  )
  .option("-o, --overwrite", "Overwrite existing comments")
  .option("--dry-run", "Show output without modifying files")
  .option(
    "--all-functions",
    "Also document arrows, function expressions, methods and nested functions"
  )
  .action(async (files: string[], options: Options) => {
    const paths = uniquePaths(files);
    const counts = { changed: 0, unchanged: 0, failed: 0 };
    say("🚀 AutoJSDoc CLI is running...");

    for (const file of paths) {
      try {
        const changed = await processFile(file, options);
        counts[changed ? "changed" : "unchanged"] += 1;
      } catch (error) {
        say(describeError(error, file.shown));
        counts.failed += 1;
        // Not `process.exit()`, which can cut piped output short.
        process.exitCode = 1;
      }
    }
    if (paths.length > 1) say(total(counts, options.dryRun));
  });

await program.parseAsync();
