// The GitHub Action (action.yml). Everything that comes from the pull request, its
// file names, contents, branch name and any file in the checkout, is hostile.

import { spawnSync } from "child_process";
import { randomBytes } from "crypto";
import fs from "fs";
import path from "path";
import printable from "../src/printable.ts";

const EXTENSIONS = new Set([".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts"]);
// Room for the paths of one run of the tool; Windows allows about 32,000 characters.
const BATCH_LENGTH = 8000;
const MAX_BUFFER = 256 * 1024 * 1024;
const BOT = "github-actions[bot]";
const BOT_EMAIL = "41898282+github-actions[bot]@users.noreply.github.com";

interface PullRequest {
  base: string;
  head: string;
  branch: unknown;
  sameRepository: boolean;
  /** Also true when the event doesn't say which branch is the default. */
  defaultBranch: boolean;
}

/** A failure to report in one line, without a stack. */
class Failure extends Error {}

const env = (name: string) => process.env[name] ?? "";
const log = (message: string) => process.stdout.write(`${printable(message)}\n`);

/** A workflow command of our own. The message can't end it and start another. */
function annotate(kind: "notice" | "warning" | "error", message: string) {
  const data = printable(message).replaceAll("%", "%25");
  process.stdout.write(`::${kind}::${data}\n`);
}

/** Print text we didn't write, with the runner's workflow commands turned off. */
function untrusted(text: string) {
  if (text === "") return;
  const token = randomBytes(16).toString("hex");
  const newline = text.endsWith("\n") ? "" : "\n";
  process.stdout.write(`::stop-commands::${token}\n${text}${newline}::${token}::\n`);
}

function isInside(folder: string, target: string) {
  const relative = path.relative(folder, target);
  return (
    relative !== ".." &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

/**
 * The full path of a program on PATH. Windows would otherwise look in the current
 * folder first, where a pull request can put a `git.exe`.
 */
function findProgram(name: string, workspace: string) {
  const file = process.platform === "win32" ? `${name}.exe` : name;
  for (const folder of env("PATH").split(path.delimiter)) {
    if (!path.isAbsolute(folder) || isInside(workspace, folder)) continue;
    const candidate = path.join(folder, file);
    if (fs.statSync(candidate, { throwIfNoEntry: false })?.isFile()) return candidate;
  }
  throw new Failure(`${name} was not found on PATH.`);
}

/** Runs git in the workspace with hooks off and every pathspec taken literally. */
function gitIn(workspace: string, noHooks: string) {
  const program = findProgram("git", workspace);
  const settings = [
    `core.hooksPath=${noHooks}`,
    "core.fsmonitor=false",
    "commit.gpgSign=false",
    "push.gpgSign=false",
    "gc.auto=0",
  ].flatMap((setting) => ["-c", setting]);

  const attempt = (args: string[], input?: string) => {
    const result = spawnSync(program, [...settings, ...args], {
      cwd: workspace,
      input,
      maxBuffer: MAX_BUFFER,
      env: {
        ...process.env,
        GIT_LITERAL_PATHSPECS: "1",
        GIT_NO_REPLACE_OBJECTS: "1",
        GIT_TERMINAL_PROMPT: "0",
        GIT_AUTHOR_NAME: BOT,
        GIT_AUTHOR_EMAIL: BOT_EMAIL,
        GIT_COMMITTER_NAME: BOT,
        GIT_COMMITTER_EMAIL: BOT_EMAIL,
      },
    });
    if (result.error) throw new Failure(`git could not run: ${result.error.message}`);
    return result;
  };

  const run = (args: string[], advice?: string, input?: string) => {
    const result = attempt(args, input);
    if (result.status === 0) return result.stdout;
    throw new Failure(`${advice ?? `git ${args[0]} failed.`} ${said(result.stderr)}`);
  };
  const line = (args: string[]) => run(args).toString().trim();
  return { attempt, run, line };
}

type Git = ReturnType<typeof gitIn>;

function said(stderr: Buffer) {
  // A remote URL may carry a password.
  return `git said: ${stderr.toString().trim().replace(/\/\/[^/\s]*@/g, "//***@")}`;
}

function readEvent(): PullRequest {
  const name = env("GITHUB_EVENT_NAME");
  if (name !== "pull_request") {
    throw new Failure(
      `AutoJSDoc runs only on pull_request events, not "${name}". pull_request_target is not supported.`
    );
  }
  const event = JSON.parse(fs.readFileSync(env("GITHUB_EVENT_PATH"), "utf8")) as {
    repository?: { default_branch?: unknown };
    pull_request?: {
      base?: { sha?: unknown };
      head?: { sha?: unknown; ref?: unknown; repo?: { full_name?: unknown } | null };
    };
  };
  const { base, head } = event.pull_request ?? {};
  const sha = (value: unknown) => {
    if (typeof value === "string" && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value)) {
      return value;
    }
    throw new Failure("The event doesn't name the pull request's base and head commits.");
  };
  const repository = env("GITHUB_REPOSITORY").toLowerCase();
  const headRepository = head?.repo?.full_name;
  const defaultBranch = event.repository?.default_branch;
  return {
    base: sha(base?.sha),
    head: sha(head?.sha),
    branch: head?.ref,
    sameRepository:
      repository !== "" &&
      typeof headRepository === "string" &&
      headRepository.toLowerCase() === repository,
    defaultBranch:
      typeof defaultBranch !== "string" || defaultBranch === "" || head?.ref === defaultBranch,
  };
}

/**
 * The merge base of the two commits, or nothing if the history here is too short
 * to be sure of it.
 */
function knownMergeBase(git: Git, { base, head }: PullRequest) {
  const found = git.attempt(["merge-base", base, head]);
  if (found.status !== 0) return undefined;
  const mergeBase = found.stdout.toString().trim();
  if (git.line(["rev-parse", "--is-shallow-repository"]) !== "true") return mergeBase;

  // A history cut off between the merge base and either side can hide a newer one.
  const shallow = path.resolve(
    env("GITHUB_WORKSPACE"),
    git.line(["rev-parse", "--git-path", "shallow"])
  );
  const cut = new Set(fs.readFileSync(shallow, "utf8").split("\n"));
  const between = git.line(["rev-list", base, head, "--not", mergeBase]).split("\n");
  return between.some((commit) => cut.has(commit)) ? undefined : mergeBase;
}

/** The merge base, fetching the history the checkout left out. */
function findMergeBase(git: Git, pullRequest: PullRequest) {
  let mergeBase = knownMergeBase(git, pullRequest);
  for (const depth of ["--depth=50", "--depth=500", "--unshallow"]) {
    if (mergeBase) return mergeBase;
    const shallow = git.line(["rev-parse", "--is-shallow-repository"]) === "true";
    git.run(
      [
        "fetch",
        "--no-tags",
        "--no-recurse-submodules",
        ...(shallow ? [depth] : []),
        "origin",
        pullRequest.base,
        pullRequest.head,
      ],
      "Could not fetch the pull request's history. Set `fetch-depth: 0` on actions/checkout."
    );
    mergeBase = knownMergeBase(git, pullRequest);
  }
  if (mergeBase) return mergeBase;
  throw new Failure(
    "Found no merge base of the pull request. Set `fetch-depth: 0` on actions/checkout."
  );
}

/** Fields of NUL-ended output, as bytes. */
function fields(output: Buffer) {
  const list: Buffer[] = [];
  for (let start = 0; start < output.length; ) {
    const end = output.indexOf(0, start);
    list.push(output.subarray(start, end));
    start = end + 1;
  }
  return list;
}

/** What a path from git is here. A link anywhere on the way may lead anywhere. */
function onDisk(workspace: string, file: string): "file" | "link" | "absent" {
  let current = workspace;
  const parts = file.split("/");
  try {
    for (const [index, part] of parts.entries()) {
      current = path.join(current, part);
      const stats = fs.lstatSync(current);
      if (stats.isSymbolicLink()) return "link";
      if (index < parts.length - 1 ? !stats.isDirectory() : !stats.isFile()) return "absent";
    }
    return isInside(workspace, fs.realpathSync.native(current)) ? "file" : "link";
  } catch {
    return "absent";
  }
}

/** What file systems that ignore case or Unicode form may take to be one name. */
const folded = (name: string) => name.normalize("NFC").toUpperCase().toLowerCase();

/**
 * Throw if one of `files`, or a folder above it, is on this disk the same file as
 * another path of the commit: only one of the two is there to be examined.
 */
function refuseCollisions(git: Git, workspace: string, files: string[], head: string) {
  const tree = fields(git.run(["ls-tree", "-r", "-z", "--name-only", "--full-tree", head]));
  const spellings = new Map<string, string[]>();
  for (const bytes of tree) {
    const name = bytes.toString();
    const key = folded(name);
    const list = spellings.get(key);
    if (list) list.push(name);
    else spellings.set(key, [name]);
  }

  // Each name is looked up once: thousands may differ only in case.
  const identities = new Map<string, string | undefined>();
  const identity = (name: string) => {
    if (identities.has(name)) return identities.get(name);
    let id: string | undefined;
    try {
      const { dev, ino } = fs.lstatSync(path.join(workspace, name), { bigint: true });
      // Without file numbers, the names decide.
      id = ino ? `${dev}:${ino}` : folded(name);
    } catch {
      // Not on this disk.
    }
    identities.set(name, id);
    return id;
  };
  /** The commit's paths of one folded name, by the file each one is here. */
  const groups = new Map<string, Map<string, string[]>>();
  const group = (key: string) => {
    let byFile = groups.get(key);
    if (byFile) return byFile;
    byFile = new Map();
    for (const name of spellings.get(key) ?? []) {
      const id = identity(name);
      if (id === undefined) continue;
      const list = byFile.get(id);
      if (list) list.push(name);
      else byFile.set(id, [name]);
    }
    groups.set(key, byFile);
    return byFile;
  };

  for (const file of files) {
    const parts = file.split("/");
    for (let length = 1; length <= parts.length; length++) {
      const name = parts.slice(0, length).join("/");
      const id = identity(name);
      if (id === undefined) continue;
      const other = group(folded(name)).get(id)?.find((found) => found !== name);
      if (other !== undefined) {
        throw new Failure(
          `./${name} and ./${other} are one file on this runner, so they can't both be checked. Rename one.`
        );
      }
    }
  }
}

/** The JavaScript and TypeScript files the pull request added or changed. */
function changedFiles(git: Git, workspace: string, mergeBase: string, head: string) {
  const output = git.run([
    "diff-tree",
    "-r",
    "-z",
    "--raw",
    "--no-commit-id",
    "-M",
    "--diff-filter=ACMRT",
    mergeBase,
    head,
  ]);
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  const tracked: string[] = [];
  let unreadable = 0;
  const list = fields(output);
  for (let index = 0; index < list.length; ) {
    const [, mode, , , status] = list[index++].toString().split(" ");
    // A rename or copy lists the old name first.
    if (/^[RC]/.test(status)) index++;
    const bytes = list[index++];
    let file: string;
    try {
      file = decoder.decode(bytes);
    } catch {
      annotate("warning", `Skipped a file whose name isn't UTF-8: ${bytes.toString()}`);
      unreadable++;
      continue;
    }
    if (file.split("/").some((part) => part.toLowerCase() === "node_modules")) continue;
    // A submodule, whatever its name.
    if (mode === "160000") log(`Skipped, a submodule: ./${file}`);
    else if (!EXTENSIONS.has(path.posix.extname(file).toLowerCase())) continue;
    else if (mode === "120000") log(`Skipped, a link: ./${file}`);
    else tracked.push(file);
  }
  refuseCollisions(git, workspace, tracked, head);

  const files: string[] = [];
  for (const file of tracked) {
    const found = onDisk(workspace, file);
    if (found === "file") files.push(file);
    else if (found === "link") log(`Skipped, reached through a link: ./${file}`);
    else {
      throw new Failure(
        `./${file} of the pull request is not in the checkout. Check out its head ` +
          "(`ref: ${{ github.event.pull_request.head.sha }}` on actions/checkout), without sparse-checkout."
      );
    }
  }
  return { files, unreadable };
}

/**
 * Those of `files` that a commit would store as the text on disk. A `.gitattributes`
 * can pick a conversion, or a filter from the runner's git settings, such as Git LFS.
 */
function storedAsWritten(git: Git, files: string[]) {
  const output = git.run(
    ["check-attr", "-z", "--stdin", "filter", "working-tree-encoding", "ident"],
    undefined,
    files.map((file) => `${file}\0`).join("")
  );
  const converted = new Set<string>();
  const list = fields(output);
  for (let index = 0; index < list.length; index += 3) {
    const value = list[index + 2].toString();
    if (value !== "unspecified" && value !== "unset") converted.add(list[index].toString());
  }
  for (const file of converted) {
    log(`Left out, git would convert it (filter, working-tree-encoding or ident): ./${file}`);
  }
  return files.filter((file) => !converted.has(file));
}

/** npm's own script, run with this Node: `npm.cmd` would need a shell. */
function findNpm(workspace: string) {
  const bin = path.dirname(process.execPath);
  const script = path.join("node_modules", "npm", "bin", "npm-cli.js");
  const candidates = [path.join(bin, script), path.join(bin, "..", "lib", script)];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  return found ?? fs.realpathSync(findProgram("npm", workspace));
}

function requestedVersion(actionRoot: string) {
  const own = () => {
    const file = path.join(actionRoot, "package.json");
    return (JSON.parse(fs.readFileSync(file, "utf8")) as { version: string }).version;
  };
  const version = env("AUTOJSDOC_VERSION") || own();
  const semver = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
  const tag = /^[A-Za-z][0-9A-Za-z._-]*$/;
  // npm reads a name ending like an archive as a file to install.
  const archive = /\.(?:tgz|tar|tar\.gz)$/i;
  if ((semver.test(version) || tag.test(version)) && !archive.test(version)) {
    return version;
  }
  throw new Failure(`"${version}" is not a version or dist-tag of autojsdoc.`);
}

/**
 * Install the published tool into `folder`, outside the workspace, so that no
 * `.npmrc` or package.json of the pull request is read. Returns its script.
 */
function install(version: string, folder: string, workspace: string) {
  fs.writeFileSync(path.join(folder, "package.json"), '{ "private": true }\n');
  log(`Installing autojsdoc@${version}`);
  const result = spawnSync(
    process.execPath,
    [
      findNpm(workspace),
      "install",
      `--prefix=${folder}`,
      "--global=false",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      "--no-update-notifier",
      `autojsdoc@${version}`,
    ],
    { cwd: folder, encoding: "utf8", maxBuffer: MAX_BUFFER }
  );
  untrusted(`${result.stdout ?? ""}${result.stderr ?? ""}`);
  if (result.status !== 0) throw new Failure(`Could not install autojsdoc@${version}.`);

  const root = path.join(folder, "node_modules", "autojsdoc");
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")) as {
    version: string;
  };
  // 1.x has no --check, and could replace existing docs.
  if (Number.parseInt(manifest.version, 10) < 2) {
    throw new Failure(`This action needs autojsdoc 2.0.0 or later, not ${manifest.version}.`);
  }
  return path.join(root, "dist", "cli.js");
}

function batches(files: string[]) {
  const list: string[][] = [];
  let length = Infinity;
  for (const file of files) {
    // `./` keeps a name such as `::error::x.js` from starting a line of the log.
    const argument = `./${file}`;
    if (length + argument.length > BATCH_LENGTH) {
      list.push([]);
      length = 0;
    }
    list.at(-1)!.push(argument);
    length += argument.length + 3;
  }
  return list;
}

/** Run the tool on every file; the highest exit code, 2 if it didn't finish. */
function runTool(cli: string, flags: string[], files: string[], workspace: string) {
  const start = (args: string[]) =>
    spawnSync(process.execPath, [cli, ...args], {
      cwd: workspace,
      encoding: "utf8",
      maxBuffer: MAX_BUFFER,
    });
  // A tool that fails to load exits 1, which would read as missing docs.
  const probe = start(["--version"]);
  if (probe.status !== 0) {
    untrusted(`${probe.stdout ?? ""}${probe.stderr ?? ""}`);
    throw new Failure("autojsdoc could not start: see the log.");
  }
  let status = 0;
  for (const batch of batches(files)) {
    const result = start([...flags, "--", ...batch]);
    untrusted(`${result.stdout ?? ""}${result.stderr ?? ""}`);
    status = Math.max(status, result.status ?? 2);
  }
  return status;
}

/** Those of `files` that differ from HEAD, in the index or on disk. */
function modified(git: Git, files: string[]) {
  const output = git.run(["status", "--porcelain", "-z", "--no-renames", "--untracked-files=no"]);
  const dirty = new Set(fields(output).map((entry) => entry.subarray(3).toString()));
  return files.filter((file) => dirty.has(file));
}

/** The branch to push to, once it is safe to commit on what is checked out. */
function targetRef(git: Git, { head, branch }: PullRequest) {
  const ref = `refs/heads/${String(branch)}`;
  if (typeof branch !== "string" || git.attempt(["check-ref-format", ref]).status !== 0) {
    throw new Failure("The event doesn't name a usable head branch.");
  }
  if (git.line(["rev-parse", "HEAD"]) !== head) {
    throw new Failure(
      "fix mode needs the pull request's head commit checked out, not a merge commit or another one. " +
        "Set `ref: ${{ github.event.pull_request.head.sha }}` on actions/checkout."
    );
  }
  return ref;
}

/**
 * Throw unless the commit holds each file's text. CRLF may have been made LF, but
 * only for a file the parent commit doesn't store with CRLF.
 */
function verifyCommit(git: Git, texts: Map<string, Buffer>) {
  const blob = (commit: string, file: string) =>
    git.run(["cat-file", "blob", `${commit}:${file}`]);
  for (const [file, text] of texts) {
    const stored = blob("HEAD", file);
    if (stored.equals(text)) continue;
    const unix = Buffer.from(text.toString("latin1").replaceAll("\r\n", "\n"), "latin1");
    if (!stored.equals(unix) || blob("HEAD^", file).includes("\r\n")) {
      throw new Failure(`The commit of ./${file} differs from the file, so nothing was pushed.`);
    }
  }
}

/** Commit exactly `files` and push, only if the branch is still where it was. */
function commitAndPush(
  git: Git,
  workspace: string,
  files: string[],
  ref: string,
  head: string,
  temp: string
) {
  const texts = new Map(files.map((file) => [file, fs.readFileSync(path.join(workspace, file))]));
  const list = path.join(temp, "pathspecs");
  fs.writeFileSync(list, files.map((file) => `${file}\0`).join(""));
  git.run([
    "commit",
    "--only",
    "--quiet",
    "--message=Add missing JSDoc comments",
    `--pathspec-from-file=${list}`,
    "--pathspec-file-nul",
  ]);
  verifyCommit(git, texts);

  const atHead = () =>
    git.run(["ls-remote", "origin", ref]).toString().split("\n").includes(`${head}\t${ref}`);
  const moved =
    "The pull request's branch is no longer at this run's commit, so nothing was pushed. An earlier run " +
    "of this job may already have pushed; the run for the newer commit, or a new commit, covers it.";
  if (!atHead()) throw new Failure(moved);
  // The lease makes the check and the push one step. The commit is a child of
  // `head`, so it can rewrite nothing.
  const push = git.attempt([
    "push",
    "--quiet",
    "--no-follow-tags",
    "--recurse-submodules=no",
    `--force-with-lease=${ref}:${head}`,
    "origin",
    `HEAD:${ref}`,
  ]);
  if (push.status === 0) return;
  const reason = atHead()
    ? "Could not push. The job needs `contents: write`, and Dependabot's token can't write."
    : moved;
  throw new Failure(`${reason} ${said(push.stderr)}`);
}

function flag(name: string, input: string) {
  const value = env(name) || "false";
  if (value !== "true" && value !== "false") {
    throw new Failure(`\`${input}\` must be "true" or "false", not "${value}".`);
  }
  return value === "true";
}

function output(name: string, value: number) {
  if (env("GITHUB_OUTPUT")) fs.appendFileSync(env("GITHUB_OUTPUT"), `${name}=${value}\n`);
}

function run(temp: string) {
  const mode = env("AUTOJSDOC_MODE") || "check";
  if (mode !== "check" && mode !== "fix") {
    throw new Failure(`\`mode\` must be "check" or "fix", not "${mode}".`);
  }
  const allFunctions = flag("AUTOJSDOC_ALL_FUNCTIONS", "all-functions");
  const localBuild = flag("AUTOJSDOC_LOCAL_BUILD", "local-build");
  const pullRequest = readEvent();

  const workspace = fs.realpathSync.native(env("GITHUB_WORKSPACE") || ".");
  if (isInside(workspace, temp)) {
    throw new Failure("RUNNER_TEMP must be outside the workspace.");
  }
  const noHooks = path.join(temp, "hooks");
  fs.mkdirSync(noHooks);
  const git = gitIn(workspace, noHooks);
  const top = git.attempt(["rev-parse", "--show-toplevel"]);
  const root = top.stdout.toString().replace(/\n$/, "");
  if (top.status !== 0) {
    const advice = top.stderr.includes("dubious ownership")
      ? "git doesn't trust the workspace. Add it to `safe.directory` (`git config --global --add safe.directory`)."
      : "The workspace is not a git checkout. Run actions/checkout first.";
    throw new Failure(`${advice} ${said(top.stderr)}`);
  }
  if (fs.realpathSync.native(root) !== workspace) {
    throw new Failure("The workspace is not a git checkout. Run actions/checkout first.");
  }

  const fix = mode === "fix" && pullRequest.sameRepository && !pullRequest.defaultBranch;
  if (mode === "fix" && !fix) {
    const reason = pullRequest.sameRepository
      ? "The pull request's head is, or may be, the default branch"
      : "This pull request is from a fork, or its source is unknown";
    annotate("notice", `${reason}, so AutoJSDoc only checks it.`);
  }
  const ref = fix ? targetRef(git, pullRequest) : "";

  const mergeBase = findMergeBase(git, pullRequest);
  const { files, unreadable } = changedFiles(git, workspace, mergeBase, pullRequest.head);
  output("files", files.length);
  output("changed", 0);
  log(`${files.length} JavaScript and TypeScript files to examine`);
  const incomplete = () =>
    annotate("error", "Some files could not be examined or documented: see the log.");
  if (files.length === 0) {
    if (unreadable === 0) return 0;
    incomplete();
    return fix ? 1 : 2;
  }

  const targets = fix ? storedAsWritten(git, files) : files;
  const leftOut = files.length - targets.length;
  if (fix && modified(git, targets).length > 0) {
    throw new Failure(
      "Files of this pull request already have uncommitted changes, which would be committed too."
    );
  }

  const actionRoot = path.dirname(import.meta.dirname);
  const cli = localBuild
    ? path.join(actionRoot, "dist", "cli.js")
    : install(requestedVersion(actionRoot), temp, workspace);
  const flags = allFunctions ? ["--all-functions"] : [];
  if (!fix) {
    const result = runTool(cli, ["--check", ...flags], files, workspace);
    const status = Math.max(result, unreadable > 0 ? 2 : 0);
    if (status === 1) {
      const local = ["npx autojsdoc", ...flags, "<files>"].join(" ");
      annotate(
        "error",
        `Functions without JSDoc in the ${files.length} files checked (see the log). ` +
          `Run \`${local}\` locally, or use mode: fix.`
      );
    } else if (status > 1) incomplete();
    return status;
  }

  // A file that fails is left as it was. The others are still committed, and the job fails.
  const status = targets.length > 0 ? runTool(cli, flags, targets, workspace) : 0;
  const changed = modified(git, targets);
  if (changed.length > 0) {
    commitAndPush(git, workspace, changed, ref, pullRequest.head, temp);
    output("changed", changed.length);
    log(`Committed JSDoc comments in ${changed.length} files`);
  } else {
    log("Nothing to commit");
  }
  if (status === 0 && unreadable === 0 && leftOut === 0) return 0;
  incomplete();
  return 1;
}

let temp: string | undefined;
try {
  if (!env("RUNNER_TEMP")) throw new Failure("RUNNER_TEMP is not set.");
  temp = fs.realpathSync.native(
    fs.mkdtempSync(path.join(env("RUNNER_TEMP"), "autojsdoc-"))
  );
  process.exitCode = run(temp);
} catch (error) {
  annotate("error", error instanceof Failure ? error.message : `Unexpected error: ${String(error)}`);
  // In check mode 1 means that docs are missing.
  process.exitCode = env("AUTOJSDOC_MODE") === "fix" ? 1 : 2;
} finally {
  // A composite step's exit code isn't visible to the workflow that uses it.
  output("status", Number(process.exitCode));
  if (temp) fs.rmSync(temp, { recursive: true, force: true });
}
