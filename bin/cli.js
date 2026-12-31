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
  .action((file, options) => {
    const filePath = path.resolve(file);
    if (!fs.existsSync(filePath)) {
      console.error(`Error: File not found - ${filePath}`);
      process.exit(1);
    }

    const sourceCode = fs.readFileSync(filePath, "utf8");

    const { code } = transform(sourceCode, {
      filename: filePath,
      overwrite: options.overwrite,
    });

    if (options.dryRun) {
      console.log(code);
    } else {
      fs.writeFileSync(filePath, code, "utf8");
      console.log(`✅ JSDoc comments added to ${filePath}`);
    }
  });

program.parse();
