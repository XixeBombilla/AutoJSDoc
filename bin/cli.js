#!/usr/bin/env node

import fs from "fs";
import path from "path";
import { program } from "commander";
import transform from "../src/transform.js";

console.log("🚀 AutoJSDoc CLI is running...");
program
  .version("1.0.0")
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
    if (!fs.existsSync(filePath)) {
      console.error(`Error: File not found - ${filePath}`);
      process.exit(1);
    }

    let sourceCode;
    try {
      // Fatal: decoding loosely would corrupt bytes far from our comments.
      // The BOM is kept, so it is written back.
      const decoder = new TextDecoder("utf-8", {
        fatal: true,
        ignoreBOM: true,
      });
      sourceCode = decoder.decode(fs.readFileSync(filePath));
    } catch (error) {
      if (error.code !== "ERR_ENCODING_INVALID_ENCODED_DATA") throw error;
      console.error(
        `Error: ${filePath} is not valid UTF-8; it was left unchanged.`
      );
      process.exit(1);
    }

    const { code } = transform(sourceCode, {
      filename: filePath,
      overwrite: options.overwrite,
      allFunctions: options.allFunctions,
    });

    if (options.dryRun) {
      console.log(code);
    } else {
      fs.writeFileSync(filePath, code, "utf8");
      console.log(`✅ JSDoc comments added to ${filePath}`);
    }
  });

program.parse();
