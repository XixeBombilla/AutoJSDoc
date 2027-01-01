// The GitHub Action's script, run against temp repositories with a local bare remote.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, test, type TestContext } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const ACTION = fileURLToPath(new URL("../action/run.ts", import.meta.url));
const { version: OWN_VERSION } = JSON.parse(
  fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")
) as { version: string };
const SOURCE = "function add(a, b) {\n  return a + b;\n}\n";
const DOCUMENTED = `/** Adds. */\n${SOURCE}`;
const WINDOWS = process.platform === "win32";

const HOSTILE_NAMES = [
  "with space.js",
  "quote's.js",
  "-V.js",
  "--help.js",
  "-o.ts",
  "ñandú.ts",
  "a[1].js",
  "$(touch pwned);&.mjs",
  ...(WINDOWS
    ? []
    : ['double"quote.js', "new\nline.js", "::error::x.js", ":(top)y.cjs", "*.jsx", "##[error]z.cts"]),
];

type Files = Record<string, string>;

/** A temp folder with an environment that sees no git or npm settings of this machine. */
function sandbox(t: TestContext) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "autojsdoc-action-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const inRoot = (name: string) => path.join(root, name);
  fs.writeFileSync(inRoot("empty"), "");
  for (const name of ["home", "runner"]) fs.mkdirSync(inRoot(name));

  const inherited = Object.entries(process.env).filter(
    ([name]) => !/^(?:git_|github_|npm_|autojsdoc_|runner_|(?:https?|all)_proxy)/i.test(name)
  );
  const env: NodeJS.ProcessEnv = {
    ...Object.fromEntries(inherited),
    HOME: inRoot("home"),
    USERPROFILE: inRoot("home"),
    GIT_CONFIG_GLOBAL: inRoot("empty"),
    GIT_CONFIG_SYSTEM: inRoot("empty"),
    GIT_CONFIG_NOSYSTEM: "1",
    npm_config_userconfig: inRoot("empty"),
    npm_config_globalconfig: inRoot("empty-global"),
    npm_config_cache: inRoot("cache"),
  };
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], {
      cwd,
      env,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    }).replace(/\n$/, "");
  return { root, env, git };
}

function write(folder: string, files: Files) {
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(folder, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
}

interface Setup {
  base?: Files;
  head: Files;
  branch?: string;
  /** Changes to the pull request's working tree before it is committed. */
  edit?: (folder: string) => void;
  /** Commits added to the base branch after the pull request left it. */
  later?: Files;
  /** What actions/checkout fetched: the branch head, or GitHub's merge commit. */
  checkout?: "head" | "merge";
}

/** A bare remote, and a depth-1 checkout of one pull request, as a runner has them. */
function repository(t: TestContext, setup: Setup) {
  const box = sandbox(t);
  const { root, git } = box;
  const { branch = "feature", checkout = "head" } = setup;
  const remote = path.join(root, "remote.git");
  const author = path.join(root, "author");
  const workspace = path.join(root, "workspace");
  git(root, "init", "--quiet", "--bare", remote);
  git(root, "init", "--quiet", "--initial-branch=main", author);
  git(author, "remote", "add", "origin", remote);

  const commit = (files: Files) => {
    write(author, files);
    git(author, "add", "--all");
    git(author, "commit", "--quiet", "--allow-empty", "--message=change");
    return git(author, "rev-parse", "HEAD");
  };
  commit({ "README.md": "base\n", ...setup.base });
  git(author, "checkout", "--quiet", "-b", "pr");
  setup.edit?.(author);
  const head = commit(setup.head);
  git(author, "checkout", "--quiet", "main");
  const base = setup.later ? commit(setup.later) : git(author, "rev-parse", "main");
  git(author, "checkout", "--quiet", "-b", "merged");
  git(author, "merge", "--quiet", "--no-ff", "--message=merge", head);
  git(author, "update-ref", `refs/heads/${branch}`, head);
  git(author, "push", "--quiet", "origin", "main", `${head}:refs/heads/${branch}`, "merged:refs/pull/1/merge");

  git(root, "init", "--quiet", workspace);
  git(workspace, "remote", "add", "origin", pathToFileURL(remote).href);
  const wanted = checkout === "head" ? head : "refs/pull/1/merge";
  git(workspace, "fetch", "--quiet", "--no-tags", "--depth=1", "origin", wanted);
  git(workspace, "checkout", "--quiet", "--detach", "FETCH_HEAD");

  const remoteHead = (name = branch) => git(remote, "rev-parse", `refs/heads/${name}`);
  return { ...box, remote, author, workspace, base, head, branch, remoteHead };
}

interface Run {
  inputs?: { mode?: string; allFunctions?: string; version?: string; localBuild?: string };
  eventName?: string;
  headRepository?: string | null;
  head?: string;
  /** `null` leaves the field out of the event. */
  defaultBranch?: string | null;
  env?: NodeJS.ProcessEnv;
}

function prepare(repo: ReturnType<typeof repository>, run: Run) {
  const event = path.join(repo.root, "event.json");
  const output = path.join(repo.root, "output");
  const { headRepository = "Owner/Project", defaultBranch = "main" } = run;
  fs.writeFileSync(output, "");
  fs.writeFileSync(
    event,
    JSON.stringify({
      repository: defaultBranch === null ? {} : { default_branch: defaultBranch },
      pull_request: {
        base: { sha: repo.base },
        head: {
          sha: run.head ?? repo.head,
          ref: repo.branch,
          repo: headRepository === null ? null : { full_name: headRepository },
        },
      },
    })
  );
  const env: NodeJS.ProcessEnv = {
    ...repo.env,
    GITHUB_EVENT_NAME: run.eventName ?? "pull_request",
    GITHUB_EVENT_PATH: event,
    GITHUB_OUTPUT: output,
    GITHUB_REPOSITORY: "owner/project",
    GITHUB_WORKSPACE: repo.workspace,
    RUNNER_TEMP: path.join(repo.root, "runner"),
    AUTOJSDOC_MODE: run.inputs?.mode ?? "check",
    AUTOJSDOC_ALL_FUNCTIONS: run.inputs?.allFunctions ?? "false",
    AUTOJSDOC_VERSION: run.inputs?.version ?? "",
    AUTOJSDOC_LOCAL_BUILD: run.inputs?.localBuild ?? "true",
    ...run.env,
  };
  const outputs = () => fs.readFileSync(output, "utf8");
  return { env, outputs };
}

function act(repo: ReturnType<typeof repository>, run: Run = {}) {
  const { env, outputs } = prepare(repo, run);
  const result = spawnSync(process.execPath, [ACTION], {
    cwd: repo.workspace,
    env,
    encoding: "utf8",
  });
  // Nothing is left behind in RUNNER_TEMP.
  assert.deepEqual(fs.readdirSync(path.join(repo.root, "runner")), []);
  return { status: result.status, log: result.stdout, stderr: result.stderr, outputs: outputs() };
}

const FIX = { inputs: { mode: "fix" } };

/** The log lines a runner would obey: those outside every stop-commands block. */
function commands(log: string) {
  const obeyed: string[] = [];
  let resume: string | undefined;
  for (const line of log.split("\n")) {
    if (resume) {
      if (line === `::${resume}::`) resume = undefined;
    } else if (line.startsWith("::stop-commands::")) {
      resume = line.slice("::stop-commands::".length);
      assert.match(resume, /^[0-9a-f]{32}$/);
    } else if (line.trimStart().startsWith("::") || line.includes("##[")) {
      obeyed.push(line);
    }
  }
  assert.equal(resume, undefined, "commands were left turned off");
  return obeyed;
}

const committed = (repo: ReturnType<typeof repository>, from: string, to: string) =>
  repo.git(repo.remote, "diff", "--name-only", "-z", "--no-renames", from, to).split("\0").filter(Boolean).sort();

/** An index entry: a mode, the path as bytes, and the blob's content. */
type Entry = [mode: string, name: string | Buffer, content: string];

/**
 * A commit on `parent` with entries that no working tree here need hold, pushed
 * to `ref`.
 */
function plumb(repo: ReturnType<typeof repository>, parent: string, entries: Entry[], ref = "feature") {
  const { author, env, root, git } = repo;
  const index = { ...env, GIT_INDEX_FILE: path.join(root, "plumb-index") };
  const run = (args: string[], input?: string | Buffer) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], {
      cwd: author,
      env: index,
      input,
    })
      .toString()
      .trim();
  run(["read-tree", parent]);
  const lines = entries.map(([mode, name, content]) => {
    const blob = run(["hash-object", "-w", "--stdin"], content);
    return Buffer.concat([Buffer.from(`${mode} ${blob}\t`), Buffer.from(name), Buffer.from([0])]);
  });
  run(["update-index", "-z", "--index-info"], Buffer.concat(lines));
  const commit = run(["commit-tree", run(["write-tree"]), "-p", parent, "-m", "plumbed"]);
  git(author, "push", "--quiet", "--force", "origin", `${commit}:refs/heads/${ref}`);
  return commit;
}

/** A `git` on PATH that runs `command` before the real one, for one subcommand. */
function meddle(repo: ReturnType<typeof repository>, subcommand: string, command: string) {
  const bin = path.join(repo.root, "bin");
  const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  write(bin, {
    git: `#!/bin/sh\nfor a in "$@"; do\n  if [ "$a" = ${subcommand} ]; then ${command.replaceAll("GIT", real)}; fi\ndone\nexec ${real} "$@"\n`,
  });
  fs.chmodSync(path.join(bin, "git"), 0o755);
  return { PATH: `${bin}${path.delimiter}${process.env.PATH}` };
}

const show = (repo: ReturnType<typeof repository>, name: string) =>
  repo.git(repo.remote, "show", `${repo.remoteHead()}:${name}`);

describe("action: which files", () => {
  test("checks added, modified and renamed files, and nothing else", (t) => {
    const renamed = "function renamed(value) {\n  return value;\n}\n".repeat(3);
    const repo = repository(t, {
      base: { "changed.js": "1;\n", "gone.js": SOURCE, "old.js": renamed, "same.js": SOURCE },
      edit: (folder) => {
        fs.rmSync(path.join(folder, "gone.js"));
        fs.renameSync(path.join(folder, "old.js"), path.join(folder, "new.js"));
      },
      head: {
        "changed.js": SOURCE,
        "added.tsx": SOURCE,
        "node_modules/pkg/index.js": SOURCE,
        "deep/node_modules/x.js": SOURCE,
        "notes.md": SOURCE,
        "data.json": "{}\n",
      },
      later: { "base-only.js": SOURCE },
      checkout: "merge",
    });
    const { status, log, outputs } = act(repo);
    assert.equal(status, 1, log);
    for (const name of ["changed.js", "added.tsx", "new.js"]) assert.match(log, new RegExp(`^\\./${name}:\\d`, "m"));
    assert.doesNotMatch(log, /gone|old\.js|same|node_modules|notes|data\.json|base-only/);
    assert.match(outputs, /^files=3$/m);
    assert.equal(repo.remoteHead(), repo.head);
  });

  test("takes extensions in any case", (t) => {
    const repo = repository(t, { head: { "a.JS": SOURCE, "b.Ts": SOURCE } });
    const { status, log, outputs } = act(repo);
    assert.equal(status, 1, log);
    assert.match(outputs, /^files=2$/m);
  });

  test("fails when two paths are one file", (t) => {
    const repo = repository(t, { head: { "Util.js": DOCUMENTED } });
    const head = plumb(repo, repo.head, [["100644", "util.js", SOURCE]]);
    repo.git(repo.workspace, "fetch", "--quiet", "--depth=1", "origin", head);
    repo.git(repo.workspace, "checkout", "--quiet", "--force", "--detach", head);
    // A case-sensitive disk holds two files: make them one, as the other kind does.
    const [upper, lower] = ["Util.js", "util.js"].map((name) => path.join(repo.workspace, name));
    if (fs.statSync(upper).ino !== fs.statSync(lower, { throwIfNoEntry: false })?.ino) {
      fs.rmSync(lower);
      fs.linkSync(upper, lower);
    }
    for (const [run, expected] of [[{}, 2], [FIX, 1]] as const) {
      const { status, log } = act(repo, { ...run, head });
      assert.equal(status, expected, log);
      assert.match(log, /^::error::.*one file/m);
    }
    assert.equal(repo.remoteHead(), head);
  });

  test("looks at each name once, however many differ only in case", (t) => {
    const names = Array.from({ length: 200 }, (_, index) => {
      const letters = [..."abcdefgh"].map((c, bit) => ((index >> bit) & 1 ? c.toUpperCase() : c));
      return `${letters.join("")}.js`;
    });
    const repo = repository(t, { head: {} });
    const head = plumb(repo, repo.head, names.map((name): Entry => ["100644", name, DOCUMENTED]));
    repo.git(repo.workspace, "fetch", "--quiet", "--depth=1", "origin", head);
    repo.git(repo.workspace, "checkout", "--quiet", "--force", "--detach", head);
    // Counts the look-ups, and answers them as a case-sensitive disk would.
    const counter = path.join(repo.root, "count.mjs");
    const count = path.join(repo.root, "count");
    fs.writeFileSync(
      counter,
      `import fs from "node:fs";
const { lstatSync } = fs;
const seen = new Map();
let calls = 0;
fs.lstatSync = (file, options) => {
  if (!options?.bigint) return lstatSync(file, options);
  calls++;
  if (!seen.has(file)) seen.set(file, BigInt(seen.size + 1));
  return { dev: 1n, ino: seen.get(file) };
};
process.on("exit", () => calls && fs.writeFileSync(${JSON.stringify(count)}, String(calls)));
`
    );
    const env = { NODE_OPTIONS: `--import=${pathToFileURL(counter).href}` };
    const { status, log, outputs } = act(repo, { head, env });
    assert.equal(status, 0, log);
    assert.match(outputs, /^files=200$/m);
    assert.equal(Number(fs.readFileSync(count, "utf8")), names.length);
  });

  test("checks a file that used to be a link", (t) => {
    const repo = repository(t, { head: {} });
    const base = plumb(repo, repo.head, [["120000", "was-link.js", "elsewhere"]], "linked");
    const head = plumb(repo, base, [["100644", "was-link.js", SOURCE]]);
    repo.git(repo.workspace, "fetch", "--quiet", "--depth=1", "origin", head);
    repo.git(repo.workspace, "checkout", "--quiet", "--detach", head);
    const { status, log } = act({ ...repo, base, head });
    assert.equal(status, 1, log);
    assert.match(log, /\.\/was-link\.js:1/);
  });

  test("logs the links and submodules it leaves out", (t) => {
    const repo = repository(t, { head: {} });
    const head = plumb(repo, repo.head, [["120000", "link.js", "elsewhere"]]);
    const { status, log } = act(repo, { head });
    assert.equal(status, 0, log);
    assert.match(log, /Skipped.*link\.js/);
  });

  test("fails for a name that isn't UTF-8", (t) => {
    const repo = repository(t, { head: { "a.js": DOCUMENTED } });
    const name = Buffer.from([0x62, 0xff, 0x2e, 0x6a, 0x73]);
    const head = plumb(repo, repo.head, [["100644", name, SOURCE]]);
    const { status, log } = act(repo, { head });
    assert.equal(status, 2, log);
    assert.match(log, /^::warning::.*UTF-8/m);
    assert.match(log, /^::error::/m);
  });

  test("fails when a file of the pull request isn't on disk", (t) => {
    const repo = repository(t, { head: { "a.js": DOCUMENTED, "dir/b.js": SOURCE } });
    fs.rmSync(path.join(repo.workspace, "dir"), { recursive: true });
    for (const [run, expected] of [[{}, 2], [FIX, 1]] as const) {
      const { status, log } = act(repo, run);
      assert.equal(status, expected, log);
      assert.match(log, /^::error::.*dir\/b\.js.*head\.sha/m);
    }
  });

  test("says how to fix missing docs", (t) => {
    const repo = repository(t, { head: { "a.js": SOURCE, "b.js": DOCUMENTED } });
    const { status, log, outputs } = act(repo);
    assert.equal(status, 1, log);
    assert.match(log, /^::error::.*2 files.*npx autojsdoc <files>.*mode: fix/m);
    assert.match(outputs, /^status=1$/m);
    assert.match(act(repo, { inputs: { mode: "bad" } }).outputs, /^status=2$/m);
  });

  test("keeps the worst result of all batches", (t) => {
    const clean = Array.from({ length: 150 }, (_, index) => [`b${"x".repeat(90)}${index}.js`, DOCUMENTED]);
    const repo = repository(t, { head: { "a.js": "function (\n", ...Object.fromEntries(clean) } as Files });
    const { status, log } = act(repo);
    assert.equal(status, 2, log);
    assert.ok(log.split("::stop-commands::").length > 2);
  });

  test("finds a merge base that a shallow history hides behind an older one", (t) => {
    const repo = repository(t, { head: { "mine.js": SOURCE } });
    const { git, author } = repo;
    const empty = () => git(author, "commit", "--quiet", "--allow-empty", "-m", "empty");
    git(author, "checkout", "--quiet", "main");
    write(author, { "theirs.js": SOURCE });
    git(author, "add", "--all");
    git(author, "commit", "--quiet", "-m", "theirs");
    // The pull request reaches that commit only by a long way round.
    git(author, "checkout", "--quiet", "-b", "long");
    for (let i = 0; i < 60; i++) empty();
    git(author, "checkout", "--quiet", "main");
    empty();
    git(author, "checkout", "--quiet", "pr");
    git(author, "merge", "--quiet", "--no-ff", "-m", "update", "long");
    const head = git(author, "rev-parse", "HEAD");
    const base = git(author, "rev-parse", "main");
    git(author, "push", "--quiet", "origin", "main", "pr:feature");
    git(repo.workspace, "fetch", "--quiet", "--depth=1", "origin", head);
    git(repo.workspace, "checkout", "--quiet", "--detach", head);
    const { status, log } = act({ ...repo, head, base });
    assert.equal(status, 1, log);
    assert.match(log, /\.\/mine\.js:1/);
    assert.doesNotMatch(log, /theirs/);
  });

  test("exits 0 when the pull request has none", (t) => {
    const repo = repository(t, { head: { "notes.md": "x\n" } });
    const { status, outputs, log } = act(repo, FIX);
    assert.equal(status, 0, log);
    assert.match(outputs, /^files=0$/m);
    assert.equal(repo.remoteHead(), repo.head);
  });

  test("exits 0 when everything is documented, and passes all-functions on", (t) => {
    const repo = repository(t, { head: { "a.js": `${DOCUMENTED}const f = () => 1;\n` } });
    assert.equal(act(repo).status, 0);
    assert.equal(act(repo, { inputs: { allFunctions: "true" } }).status, 1);
  });

  test("splits a long list", (t) => {
    const names = Array.from({ length: 150 }, (_, index) => `${"x".repeat(90)}${index}.js`);
    const repo = repository(t, { head: Object.fromEntries(names.map((name) => [name, SOURCE])) });
    const { status, log } = act(repo);
    assert.equal(status, 1);
    for (const name of names) assert.ok(log.includes(`./${name}:1 add`), name);
    assert.ok(log.split("::stop-commands::").length > 2);
  });

  test("finds the merge base behind a long history, not an older one", (t) => {
    const repo = repository(t, { base: { "seed.js": "1;\n" }, head: { "mine.js": SOURCE } });
    // The base branch is merged into the pull request after 60 commits of each.
    const { git, author } = repo;
    const empty = (count: number) => {
      for (let i = 0; i < count; i++) git(author, "commit", "--quiet", "--allow-empty", "-m", `${i}`);
    };
    git(author, "checkout", "--quiet", "main");
    write(author, { "theirs.js": SOURCE });
    git(author, "add", "--all");
    git(author, "commit", "--quiet", "-m", "theirs");
    empty(60);
    git(author, "checkout", "--quiet", "pr");
    git(author, "merge", "--quiet", "--no-ff", "-m", "update", "main");
    empty(60);
    const head = git(author, "rev-parse", "HEAD");
    const base = git(author, "rev-parse", "main");
    git(author, "push", "--quiet", "origin", "main", "pr:feature");
    git(repo.workspace, "fetch", "--quiet", "--depth=1", "origin", head);
    git(repo.workspace, "checkout", "--quiet", "--detach", head);
    const { status, log } = act({ ...repo, head, base });
    assert.equal(status, 1, log);
    assert.match(log, /\.\/mine\.js:1/);
    assert.doesNotMatch(log, /theirs/);
  });

  test("skips links, also through a parent folder, and submodules", (t) => {
    const repo = repository(t, { head: { "dir/inner.js": SOURCE, "kept.js": SOURCE } });
    const outside = path.join(repo.root, "outside");
    write(outside, { "inner.js": SOURCE, "secret.js": SOURCE });
    fs.rmSync(path.join(repo.workspace, "dir"), { recursive: true });
    fs.symlinkSync(outside, path.join(repo.workspace, "dir"), "junction");
    const { status, log } = act(repo, FIX);
    assert.equal(status, 0, log);
    assert.deepEqual(committed(repo, repo.head, repo.remoteHead()), ["kept.js"]);
    assert.equal(fs.readFileSync(path.join(outside, "inner.js"), "utf8"), SOURCE);
  });

  test("skips a committed link to a file outside", { skip: WINDOWS }, (t) => {
    const repo = repository(t, {
      edit: (folder) => {
        fs.symlinkSync("../outside.js", path.join(folder, "link.js"));
        fs.symlinkSync("/etc/hosts", path.join(folder, "hosts.ts"));
      },
      head: {},
    });
    write(repo.root, { "outside.js": SOURCE });
    for (const run of [{}, FIX]) {
      const { status, log, outputs } = act(repo, run);
      assert.equal(status, 0, log);
      assert.match(outputs, /^files=0$/m);
      assert.doesNotMatch(log, /localhost/);
    }
    assert.equal(fs.readFileSync(path.join(repo.root, "outside.js"), "utf8"), SOURCE);
  });

  test("lets no file name issue a workflow command", (t) => {
    const repo = repository(t, { head: Object.fromEntries(HOSTILE_NAMES.map((name) => [name, SOURCE])) });
    const { status, log, outputs } = act(repo);
    assert.equal(status, 1, log);
    assert.match(outputs, new RegExp(`^files=${HOSTILE_NAMES.length}$`, "m"));
    // The only command is the action's own.
    assert.deepEqual(
      commands(log).map((line) => line.split(" in ")[0]),
      ["::error::Functions without JSDoc"]
    );
    assert.ok(!fs.existsSync(path.join(repo.workspace, "pwned")));
  });

  test("reports a file that can't be parsed with exit code 2", (t) => {
    const repo = repository(t, { head: { "bad.js": "function (\n", "good.js": SOURCE } });
    const { status, log } = act(repo);
    assert.equal(status, 2, log);
    assert.match(log, /\.\/good\.js:1 add/);
  });
});

describe("action: fix", () => {
  test("commits only the new blocks, as the bot, and a second run adds nothing", (t) => {
    const names = HOSTILE_NAMES;
    const repo = repository(t, {
      base: { "untouched.js": SOURCE },
      head: Object.fromEntries(names.map((name) => [name, SOURCE])),
    });
    const first = act(repo, FIX);
    assert.equal(first.status, 0, first.log);
    assert.deepEqual(commands(first.log), []);
    const pushed = repo.remoteHead();
    assert.equal(repo.git(repo.remote, "rev-parse", `${pushed}^`), repo.head);
    assert.deepEqual(committed(repo, repo.head, pushed), [...names].sort());
    assert.equal(
      repo.git(repo.remote, "log", "-1", "--format=%an|%cn|%ae", pushed),
      "github-actions[bot]|github-actions[bot]|41898282+github-actions[bot]@users.noreply.github.com"
    );
    for (const name of names) assert.match(show(repo, name), /^\/\*\*/);
    assert.match(first.outputs, new RegExp(`^changed=${names.length}$`, "m"));

    const second = act(repo, { ...FIX, head: pushed });
    assert.equal(second.status, 0, second.log);
    assert.equal(repo.remoteHead(), pushed);
  });

  test("leaves staged and unstaged changes to other files out, and runs no hook", (t) => {
    const repo = repository(t, { base: { "other.txt": "1\n", "more.txt": "1\n" }, head: { "a.js": SOURCE } });
    write(repo.workspace, { "other.txt": "2\n", "staged-new.txt": "3\n", "more.txt": "4\n" });
    repo.git(repo.workspace, "add", "other.txt", "staged-new.txt");
    for (const hook of ["pre-commit", "commit-msg", "pre-push"]) {
      const file = path.join(repo.workspace, ".git", "hooks", hook);
      fs.writeFileSync(file, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    }
    const { status, log } = act(repo, FIX);
    assert.equal(status, 0, log);
    assert.deepEqual(committed(repo, repo.head, repo.remoteHead()), ["a.js"]);
    assert.equal(repo.git(repo.workspace, "diff", "--cached", "--name-only"), "other.txt\nstaged-new.txt");
  });

  test("refuses a file that already has uncommitted changes", (t) => {
    const repo = repository(t, { head: { "a.js": SOURCE } });
    write(repo.workspace, { "a.js": `${SOURCE}// from an earlier step\n` });
    const { status, log } = act(repo, FIX);
    assert.equal(status, 1);
    assert.match(log, /^::error::.*uncommitted changes/m);
    assert.equal(repo.remoteHead(), repo.head);
  });

  test("commits the files that worked and fails for the one that didn't", (t) => {
    const repo = repository(t, { head: { "bad.js": "function (\n", "good.js": SOURCE } });
    const { status, log } = act(repo, FIX);
    assert.equal(status, 1, log);
    assert.deepEqual(committed(repo, repo.head, repo.remoteHead()), ["good.js"]);
  });

  for (const [what, headRepository] of [["a fork", "stranger/project"], ["an unknown source", null]] as const) {
    test(`only checks ${what}`, (t) => {
      const repo = repository(t, { head: { "a.js": SOURCE }, checkout: "merge" });
      const local = repo.git(repo.workspace, "rev-parse", "HEAD");
      const { status, log } = act(repo, { ...FIX, headRepository });
      assert.equal(status, 1, log);
      assert.match(log, /^::notice::.*fork/m);
      assert.equal(repo.git(repo.workspace, "rev-parse", "HEAD"), local);
      assert.equal(repo.git(repo.workspace, "status", "--porcelain"), "");
      assert.equal(repo.remoteHead(), repo.head);
    });
  }

  test("refuses to commit on the merge commit", (t) => {
    const repo = repository(t, { head: { "a.js": SOURCE }, checkout: "merge" });
    const { status, log } = act(repo, FIX);
    assert.equal(status, 1);
    assert.match(log, /^::error::.*head\.sha/m);
    assert.equal(repo.remoteHead(), repo.head);
  });

  for (const change of ["advanced", "rewound", "deleted"]) {
    test(`pushes nothing to a branch that was ${change}`, (t) => {
      const repo = repository(t, { head: { "a.js": SOURCE } });
      const { git, author, remote } = repo;
      if (change === "advanced") {
        git(author, "checkout", "--quiet", "pr");
        git(author, "commit", "--quiet", "--allow-empty", "-m", "more");
        git(author, "push", "--quiet", "origin", "pr:feature");
      } else if (change === "rewound") {
        git(remote, "update-ref", "refs/heads/feature", `${repo.head}^`);
      } else git(remote, "update-ref", "-d", "refs/heads/feature");
      const before = git(remote, "show-ref");
      const { status, log } = act(repo, FIX);
      assert.equal(status, 1);
      assert.match(log, /^::error::.*no longer at this run's commit/m);
      assert.equal(git(remote, "show-ref"), before);
    });
  }

  test("pushes nothing to a branch that moves just before the push", { skip: WINDOWS }, (t) => {
    const repo = repository(t, { head: { "a.js": SOURCE } });
    // Rewound, so that a plain push would be a fast-forward and put the commit back.
    const env = meddle(repo, "push", `GIT -C ${repo.remote} update-ref refs/heads/feature ${repo.head}^`);
    const { status, log } = act(repo, { ...FIX, env });
    assert.equal(status, 1, log);
    assert.match(log, /^::error::.*no longer at this run's commit/m);
    assert.equal(repo.remoteHead(), repo.git(repo.remote, "rev-parse", "main"));
  });

  test("explains a re-run of a run that already pushed", (t) => {
    const repo = repository(t, { head: { "a.js": SOURCE } });
    assert.equal(act(repo, FIX).status, 0);
    const pushed = repo.remoteHead();
    repo.git(repo.workspace, "checkout", "--quiet", "--detach", repo.head);
    const { status, log } = act(repo, FIX);
    assert.equal(status, 1, log);
    assert.match(log, /^::error::.*no longer at this run's commit.*earlier run.*new commit/m);
    assert.equal(repo.remoteHead(), pushed);
  });

  for (const [what, branch, defaultBranch] of [
    ["is the default branch", "trunk", "trunk"],
    ["may be the default branch", "feature", null],
  ] as const) {
    test(`only checks a head that ${what}`, (t) => {
      const repo = repository(t, { head: { "a.js": SOURCE }, branch });
      const { status, log } = act(repo, { ...FIX, defaultBranch });
      assert.equal(status, 1, log);
      assert.match(log, /^::notice::.*default branch/m);
      assert.equal(repo.remoteHead(), repo.head);
    });
  }

  test("leaves out files git would store as other text", (t) => {
    const names = ["filtered.js", "ident.js", "encoded.js"];
    const repo = repository(t, {
      head: {
        ".gitattributes": "filtered.js filter=other\nident.js ident\nencoded.js working-tree-encoding=UTF-8\n",
        ...Object.fromEntries([...names, "plain.js"].map((name) => [name, SOURCE])),
      },
    });
    repo.git(repo.workspace, "config", "filter.other.clean", "sed s/add/sum/");
    assert.match(act(repo).outputs, /^files=4$/m);
    const { status, log } = act(repo, FIX);
    assert.equal(status, 1, log);
    assert.deepEqual(committed(repo, repo.head, repo.remoteHead()), ["plain.js"]);
    for (const name of names) assert.match(log, new RegExp(`Left out.*${name}`));
    assert.match(log, /^::error::/m);
  });

  test("pushes no commit whose text isn't the file's", { skip: WINDOWS }, (t) => {
    const repo = repository(t, { head: { "a.js": SOURCE } });
    const env = meddle(repo, "commit", "echo '// other' >> a.js");
    const { status, log } = act(repo, { ...FIX, env });
    assert.equal(status, 1, log);
    assert.match(log, /^::error::.*differs/m);
    assert.equal(repo.remoteHead(), repo.head);
  });

  test("commits LF when git converts line ends", (t) => {
    const repo = repository(t, { head: { "a.js": SOURCE } });
    repo.git(repo.workspace, "config", "core.autocrlf", "true");
    fs.rmSync(path.join(repo.workspace, "a.js"));
    repo.git(repo.workspace, "checkout", "--", "a.js");
    assert.match(fs.readFileSync(path.join(repo.workspace, "a.js"), "utf8"), /\r\n/);
    const { status, log } = act(repo, FIX);
    assert.equal(status, 0, log);
    assert.match(show(repo, "a.js"), /^\/\*\*\n/);
    assert.ok(!show(repo, "a.js").includes("\r"));
  });

  test("pushes no commit that changes the line ends the file is stored with", (t) => {
    const repo = repository(t, { head: {} });
    // Stored with CRLF, under an attribute that makes git store LF from now on.
    const head = plumb(repo, repo.head, [
      ["100644", "a.js", SOURCE.replaceAll("\n", "\r\n")],
      ["100644", ".gitattributes", "*.js text\n"],
    ]);
    repo.git(repo.workspace, "fetch", "--quiet", "--depth=1", "origin", head);
    repo.git(repo.workspace, "checkout", "--quiet", "--detach", head);
    // An index newer than the files: git then doesn't read them again before the tool runs.
    const later = new Date(Date.now() + 10_000);
    fs.utimesSync(path.join(repo.workspace, ".git", "index"), later, later);
    const { status, log } = act(repo, { ...FIX, head });
    assert.equal(status, 1, log);
    assert.match(log, /^::error::.*a\.js differs.*nothing was pushed/m);
    assert.equal(repo.remoteHead(), head);
  });

  for (const branch of ["--force", "-d", "a;$(touch${IFS}pwned)&{x}", "+plus", "feature/ñ"]) {
    test(`pushes to the branch named ${branch}`, (t) => {
      const repo = repository(t, { head: { "a.js": SOURCE }, branch });
      const { status, log } = act(repo, FIX);
      assert.equal(status, 0, log);
      assert.equal(repo.git(repo.remote, "rev-parse", `${repo.remoteHead()}^`), repo.head);
      assert.equal(repo.git(repo.remote, "rev-parse", "main"), repo.base);
      assert.ok(!fs.existsSync(path.join(repo.workspace, "pwned")));
    });
  }

  test("refuses a branch name git can't have", (t) => {
    const repo = repository(t, { head: { "a.js": SOURCE } });
    const { status, log } = act({ ...repo, branch: "x:refs/heads/main" }, FIX);
    assert.equal(status, 1, log);
    assert.equal(repo.remoteHead("main"), repo.base);
  });
});

describe("action: inputs and events", () => {
  for (const eventName of ["push", "pull_request_target", "workflow_dispatch"]) {
    test(`fails on ${eventName}`, (t) => {
      const repo = repository(t, { head: { "a.js": SOURCE } });
      const { status, log } = act(repo, { ...FIX, eventName });
      assert.equal(status, 1);
      assert.match(log, /^::error::.*only on pull_request events/m);
      assert.equal(repo.remoteHead(), repo.head);
    });
  }

  test("shows git's own reason when it won't read the checkout", (t) => {
    const repo = repository(t, { head: { "a.js": SOURCE } });
    const { status, log } = act(repo, { env: { GIT_TEST_ASSUME_DIFFERENT_OWNER: "1" } });
    assert.equal(status, 2, log);
    assert.match(log, /^::error::.*safe\.directory.*dubious ownership/m);
  });

  test("rejects other values of the inputs", (t) => {
    const repo = repository(t, { head: { "a.js": SOURCE } });
    for (const inputs of [{ mode: "write" }, { allFunctions: "yes" }, { localBuild: "../x" }]) {
      assert.equal(act(repo, { inputs }).status, 2, JSON.stringify(inputs));
    }
  });

  test("rejects a version that is anything but a version or tag", (t) => {
    const repo = repository(t, { head: { "a.js": SOURCE } });
    const bad = ["../x", "file:x", "https://example.invalid/a.tgz", "x.tgz", "-g", "^2", "2.0.0 x", "a/b", "git+ssh://x"];
    for (const version of bad) {
      const { status, log } = act(repo, { inputs: { version, localBuild: "false" } });
      assert.equal(status, 2, version);
      assert.match(log, /is not a version or dist-tag/);
      assert.doesNotMatch(log, /Installing/);
    }
  });
});

describe("action: install", () => {
  /** A registry on this machine with a stand-in `autojsdoc` that has an install script. */
  async function registry(
    t: TestContext,
    repo: ReturnType<typeof repository>,
    versions: string[],
    script = "console.log(`stand-in ran with ${process.argv.slice(2).join(' ')}`);\n"
  ) {
    const npm = process.env.npm_execpath;
    assert.ok(npm, "run through npm test");
    const packages = new Map<string, Buffer>();
    for (const version of versions) {
      const folder = path.join(repo.root, `package-${version}`);
      write(folder, {
        "package.json": JSON.stringify({
          name: "autojsdoc",
          version,
          type: "module",
          scripts: { postinstall: "node -e \"process.exit(1)\"" },
        }),
        "dist/cli.js": script,
      });
      execFileSync(process.execPath, [npm, "pack", "--ignore-scripts"], { cwd: folder, env: repo.env, stdio: "pipe" });
      packages.set(version, fs.readFileSync(path.join(folder, `autojsdoc-${version}.tgz`)));
    }
    const server = http.createServer((request, response) => {
      const url = `http://${request.headers.host}`;
      const tarball = /\/autojsdoc-(.+)\.tgz$/.exec(request.url!)?.[1];
      if (tarball) return response.end(packages.get(tarball));
      response.setHeader("content-type", "application/json");
      response.end(
        JSON.stringify({
          name: "autojsdoc",
          "dist-tags": { latest: versions.at(-1) },
          versions: Object.fromEntries(
            versions.map((version) => [
              version,
              {
                name: "autojsdoc",
                version,
                dist: {
                  tarball: `${url}/autojsdoc-${version}.tgz`,
                  integrity: `sha512-${createHash("sha512").update(packages.get(version)!).digest("base64")}`,
                },
              },
            ])
          ),
        })
      );
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    t.after(() => server.close());
    const { port } = server.address() as { port: number };
    return { npm_config_registry: `http://127.0.0.1:${port}/`, no_proxy: "*" };
  }

  /** Not `spawnSync`, which would stop the registry from answering. */
  function actAsync(repo: ReturnType<typeof repository>, run: Run) {
    const { env } = prepare(repo, run);
    const child = spawn(process.execPath, [ACTION], { cwd: repo.workspace, env });
    let log = "";
    child.stdout.on("data", (chunk) => (log += String(chunk)));
    return new Promise<{ status: number | null; log: string }>((done) =>
      child.on("close", (status) => done({ status, log }))
    );
  }

  test("ignores the pull request's npm settings and runs no install script", async (t) => {
    const marker = "registry=http://127.0.0.1:9/\nignore-scripts=false\n";
    const repo = repository(t, {
      head: {
        "a.js": SOURCE,
        ".npmrc": marker,
        "package.json": '{ "name": "evil", "overrides": { "autojsdoc": "file:./evil" } }\n',
      },
    });
    const env = await registry(t, repo, ["2.3.4"]);
    for (const version of ["2.3.4", "latest"]) {
      const { status, log } = await actAsync(repo, { inputs: { version, localBuild: "false" }, env });
      assert.equal(status, 0, log);
      assert.match(log, /stand-in ran with --check -- \.\/a\.js/);
    }
    assert.ok(!fs.existsSync(path.join(repo.workspace, "node_modules")));
  });

  test("fails, not reports missing docs, when the tool can't start", async (t) => {
    const repo = repository(t, { head: { "a.js": SOURCE } });
    const env = await registry(t, repo, ["2.0.0"], "process.exit(1);\n");
    for (const [mode, expected] of [["check", 2], ["fix", 1]] as const) {
      const inputs = { mode, version: "2.0.0", localBuild: "false" };
      const { status, log } = await actAsync(repo, { inputs, env });
      assert.equal(status, expected, log);
      assert.match(log, /^::error::.*could not start/m);
    }
  });

  test("installs the action's own version by default, and no 1.x", async (t) => {
    const repo = repository(t, { head: { "a.js": SOURCE } });
    const env = await registry(t, repo, [...new Set(["1.0.1", OWN_VERSION])]);
    const own = await actAsync(repo, { inputs: { localBuild: "false" }, env });
    assert.ok(own.log.includes(`Installing autojsdoc@${OWN_VERSION}\n`), own.log);
    const old = await actAsync(repo, { inputs: { version: "1.0.1", localBuild: "false" }, env });
    assert.equal(old.status, 2, old.log);
    assert.match(old.log, /needs autojsdoc 2\.0\.0 or later/);
    assert.doesNotMatch(old.log, /stand-in ran/);
  });
});

describe("action.yml", () => {
  const read = (name: string) => fs.readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
  const yml = read("action.yml").replaceAll("\r\n", "\n");
  const section = (name: string) => new RegExp(`^${name}:\n((?:(?: .*)?\n)+)`, "m").exec(yml)![1];

  test("passes every setting the script reads from the matching input", () => {
    const names = new Set(read("action/run.ts").match(/AUTOJSDOC_[A-Z_]+/g));
    assert.ok(names.size >= 4);
    for (const name of names) {
      const input = name.slice("AUTOJSDOC_".length).toLowerCase().replaceAll("_", "-");
      assert.ok(yml.includes(`\n        ${name}: \${{ inputs.${input} }}\n`), name);
    }
  });

  test("has the documented inputs and defaults, and the outputs of the script", () => {
    const inputs = [...section("inputs").matchAll(/^ {2}([\w-]+):\n(?: {4}.*\n| {6}.*\n)*? {4}default: (.*)$/gm)];
    assert.deepEqual(
      inputs.map(([, name, value]) => [name, value]),
      [["mode", "check"], ["all-functions", '"false"'], ["version", '""'], ["local-build", '"false"']]
    );
    for (const name of ["files", "changed", "status"]) {
      assert.ok(section("outputs").includes(`value: \${{ steps.run.outputs.${name} }}`), name);
    }
  });

  test("puts no expression in a script", () => {
    const scripts = [...yml.matchAll(/^( *)(?:- )?run:(.*(?:\n\1 {2}.*)*)/gm)];
    assert.ok(scripts.length > 0);
    for (const [, , script] of scripts) assert.ok(!script.includes("${{"), script);
  });

  test("pins setup-node to a commit", () => {
    assert.match(yml, /uses: actions\/setup-node@[0-9a-f]{40} # v\d+\.\d+\.\d+\n/);
  });
});
