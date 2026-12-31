import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// The only place the tests name the command under test.
export const CLI_PATH = fileURLToPath(new URL("../bin/cli.js", import.meta.url));

export const BANNER = "🚀 AutoJSDoc CLI is running...\n";

export function spawnCli(args, options = {}) {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [CLI_PATH, ...args],
    { encoding: "utf8", timeout: 30_000, ...options }
  );
  return { status, stdout, stderr };
}

/** Run `callback` with a fresh temp folder, removed afterwards. */
export function withTempDir(callback) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "autojsdoc-test-"));
  try {
    return callback(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Copy `source` into a temp file, run the CLI on it and return the process
 * result plus the file as it was left (`output`).
 */
export function runCli(source, { name = "input.js", args = [] } = {}) {
  return withTempDir((dir) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, source);
    const result = spawnCli([file, ...args]);
    return { ...result, file, output: fs.readFileSync(file, "utf8") };
  });
}

/** Like `runCli`, but fail loudly unless the CLI exits 0. Returns the file. */
export function document(source, options) {
  const result = runCli(source, options);
  if (result.status !== 0) {
    throw new Error(`CLI exited ${result.status}: ${result.stderr}`);
  }
  return result.output;
}

/**
 * The comment the tool writes, including `/*` and `*\/`. The 1.x format is
 * `v1Block` in v1.js. `params` is a list of `[name, type]` pairs, with a third
 * item where the printed name differs, such as `[x=1]`.
 */
export function block(name, params = [], returns = "void") {
  return [
    "/**",
    ` * ${name} - Automatically generated function description.`,
    ...params.map(
      ([param, type, label = param]) =>
        ` * @param {${type}} ${label} - ${param} of the ${name} function.`
    ),
    ` * @returns {${returns}} - The result of ${name}.`,
    " */",
  ].join("\n");
}

/** Names of the functions that have a generated block, in output order. */
export function documentedNames(output) {
  return [...output.matchAll(/(\S+) - Automatically generated/g)].map(
    (match) => match[1]
  );
}

/** The `@param` types in `output`, keyed by parameter name. */
export function paramTypes(output) {
  return Object.fromEntries(
    [...output.matchAll(/@param \{([^}]*)\} (\S+) -/g)].map((match) => [
      match[2],
      match[1],
    ])
  );
}

/** The first `@returns` type in `output`. */
export function returnType(output) {
  return output.match(/@returns \{([^}]*)\}/)?.[1];
}
