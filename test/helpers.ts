import { spawnSync, type SpawnSyncOptions } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// The only place the tests name the command under test.
export const CLI_PATH = fileURLToPath(new URL("../dist/cli.js", import.meta.url));

/** npm's own script, also when the tests run without npm. */
export function npmCli() {
  if (process.env.npm_execpath) return process.env.npm_execpath;
  const bin = path.dirname(process.execPath);
  const script = path.join("node_modules", "npm", "bin", "npm-cli.js");
  const beside = [path.join(bin, script), path.join(bin, "..", "lib", script)];
  const found = beside.find((candidate) => fs.existsSync(candidate));
  if (found) return found;
  // Homebrew keeps npm apart from node, with a link to it on PATH.
  const onPath = (process.env.PATH ?? "")
    .split(path.delimiter)
    .map((folder) => path.join(folder, "npm"))
    .find((candidate) => fs.existsSync(candidate));
  if (!onPath) throw new Error("npm not found");
  return fs.realpathSync(onPath);
}

export const BANNER = "🚀 AutoJSDoc CLI is running...\n";

export function spawnCli(args: string[], options: SpawnSyncOptions = {}) {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [CLI_PATH, ...args],
    { encoding: "utf8", timeout: 30_000, ...options }
  );
  // Text: the encoding is set above, and no test unsets it.
  return { status, stdout: stdout as string, stderr: stderr as string };
}

/** Run `callback` with a fresh temp folder, removed afterwards. */
export function withTempDir<T>(callback: (dir: string) => T): T {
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
/** The file name and options of one run. */
export interface Run {
  name?: string;
  args?: string[];
}

export function runCli(
  source: string,
  { name = "input.js", args = [] }: Run = {}
) {
  return withTempDir((dir) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, source);
    const result = spawnCli([file, ...args]);
    return { ...result, file, output: fs.readFileSync(file, "utf8") };
  });
}

/** Like `runCli`, but fail loudly unless the CLI exits 0. Returns the file. */
export function document(source: string, options?: Run) {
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
export type Param = [name: string, type: string, label?: string];

export function block(name: string, params: Param[] = [], returns = "void") {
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
export function documentedNames(output: string) {
  return [...output.matchAll(/(\S+) - Automatically generated/g)].map(
    (match) => match[1]
  );
}

/** The `@param` types in `output`, keyed by parameter name. */
export function paramTypes(output: string) {
  return Object.fromEntries(
    [...output.matchAll(/@param \{([^}]*)\} (\S+) -/g)].map((match) => [
      match[2],
      match[1],
    ])
  );
}

/** The first `@returns` type in `output`. */
export function returnType(output: string) {
  return output.match(/@returns \{([^}]*)\}/)?.[1];
}
