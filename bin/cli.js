#!/usr/bin/env node

import fs from "fs";
import path from "path";
import { program } from "commander";
import { atPosition, describeError } from "../src/errors.js";
import transform from "../src/transform.js";

// stdout carries only `--dry-run` code; everything said to the user is stderr.
const say = (message) => process.stderr.write(`${message}\n`);

const { version } = JSON.parse(
  fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")
);

function summary(filePath, changed, counts, dryRun) {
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

/** Document one file. Throws if it can't be read, parsed or written. */
function processFile(filePath, options) {
  // Fatal: decoding loosely would corrupt bytes far from our comments.
  // The BOM is kept, so it is written back.
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  const source = decoder.decode(fs.readFileSync(filePath));

  const result = transform(source, {
    filename: filePath,
    overwrite: options.overwrite,
    allFunctions: options.allFunctions,
  });
  const { code, errors = [] } = result;
  const { added, replaced, removed = 0, identical = 0 } = result;

  if (!options.dryRun) fs.writeFileSync(filePath, code, "utf8");

  // After the work, so that a failure stays a single line.
  say("🚀 AutoJSDoc CLI is running...");
  if (errors.length > 0) {
    const more = errors.length > 1 ? ` (and ${errors.length - 1} more)` : "";
    say(`Warning: ${atPosition(errors[0], filePath)}${more}`);
  }
  if (options.dryRun) process.stdout.write(code);
  // Writing back the block that was already there replaces nothing.
  const counts = { added, replaced: replaced - identical, removed };
  say(summary(filePath, code !== source, counts, options.dryRun));
}

// A reader such as `head` may close the pipe before all the code is written.
process.stdout.on("error", (error) => {
  if (error.code === "EPIPE") return;
  say(`Error: ${error.message}`);
  process.exitCode = 1;
});

program
  .version(version)
  .argument(
    "<file>",
    "JavaScript or TypeScript file to generate JSDoc comments for"
  )
  .option("-o, --overwrite", "Overwrite existing comments")
  .option("--dry-run", "Show output without modifying files")
  .option(
    "--all-functions",
    "Also document arrows, function expressions, methods and nested functions"
  )
  .action((file, options) => {
    const filePath = path.resolve(file);
    try {
      processFile(filePath, options);
    } catch (error) {
      say(describeError(error, filePath));
      // Not `process.exit()`, which can cut piped output short.
      process.exitCode = 1;
    }
  });

program.parse();
