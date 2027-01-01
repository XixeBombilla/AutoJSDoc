// Several files in one run, and what writing them does to the files.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import {
  BANNER,
  CLI_PATH,
  block,
  spawnCli,
  withTempDir,
} from "./helpers.ts";

const EMPTY = "function a() {}\n";
const DOCUMENTED = `${block("a")}\n${EMPTY}`;
const PAST = new Date("2000-01-01T00:00:00Z");

const windows = process.platform === "win32";
const noPermissions = windows || process.getuid?.() === 0;

const write = (dir: string, name: string, source = EMPTY) => {
  const file = path.join(dir, name);
  fs.writeFileSync(file, source);
  return file;
};
const read = (file: string) => fs.readFileSync(file, "utf8");
const count = (text: string, part: string) => text.split(part).length - 1;

describe("several files", () => {
  test("A12: every file is processed, with one banner and a total", () => {
    withTempDir((dir) => {
      const first = write(dir, "first.js");
      const second = write(dir, "second.js");

      const result = spawnCli([first, second]);

      assert.equal(result.status, 0, result.stderr);
      assert.equal(read(first), DOCUMENTED);
      assert.equal(read(second), DOCUMENTED);
      assert.equal(count(result.stderr, BANNER), 1);
      assert.ok(result.stderr.endsWith("2 files: 2 changed\n"), result.stderr);
    });
  });

  test("one bad file does not stop the others, and the exit code is 1", () => {
    withTempDir((dir) => {
      const first = write(dir, "first.js");
      const broken = write(dir, "broken.js", "function (\n");
      const missing = path.join(dir, "missing.js");
      const last = write(dir, "last.js", "const x = 1;\n");

      const result = spawnCli([first, broken, missing, last]);

      assert.equal(result.status, 1);
      assert.equal(read(first), DOCUMENTED);
      assert.equal(read(broken), "function (\n");
      assert.ok(result.stderr.includes(`Error: ${broken}:1:10 `));
      assert.ok(result.stderr.includes(`Error: File not found - ${missing}\n`));
      assert.ok(result.stderr.includes(`No changes to ${last}\n`));
      assert.ok(
        result.stderr.endsWith("4 files: 1 changed, 1 unchanged, 2 failed\n"),
        result.stderr
      );
    });
  });

  test("a path given twice is processed once", () => {
    withTempDir((dir) => {
      const file = write(dir, "input.js");

      const result = spawnCli([file, "input.js", `./input.js`], { cwd: dir });

      assert.equal(result.status, 0);
      assert.equal(read(file), DOCUMENTED);
      assert.equal(count(result.stderr, "input.js"), 1);
      assert.doesNotMatch(result.stderr, /files:/);
    });
  });

  test("the same file through a symlink is processed once", { skip: windows }, () => {
    withTempDir((dir) => {
      const file = write(dir, "input.js");
      const link = path.join(dir, "link.js");
      fs.symlinkSync(file, link);

      const result = spawnCli([link, file, "--dry-run"]);

      assert.equal(result.status, 0);
      assert.equal(result.stdout, DOCUMENTED);
    });
  });

  test("options work before and after the files", () => {
    withTempDir((dir) => {
      const first = write(dir, "first.js", "const f = () => 1;\n");
      const second = write(dir, "second.js", "const f = () => 1;\n");

      const result = spawnCli(["--dry-run", first, second, "--all-functions"]);

      assert.equal(result.status, 0, result.stderr);
      assert.equal(count(result.stdout, "f - Automatically"), 2);
      assert.equal(read(first), "const f = () => 1;\n");
    });
  });

  test("a dry run prints code in order on stdout, names on stderr", () => {
    withTempDir((dir) => {
      const first = write(dir, "first.js");
      const second = write(dir, "second.js", "const x = 1;\n");

      const result = spawnCli([first, second, "--dry-run"]);

      assert.equal(result.stdout, `${DOCUMENTED}const x = 1;\n`);
      assert.equal(
        result.stderr,
        `${BANNER}Dry run: ${first} not written (1 new)\n` +
          `Dry run: no changes to ${second}\n` +
          "2 files: 1 to change, 1 unchanged\n"
      );
      assert.equal(read(first), EMPTY);
    });
  });

  test("a dry run puts each file's code on a line of its own", () => {
    withTempDir((dir) => {
      const first = write(dir, "first.js", "function a() {}");
      const empty = write(dir, "empty.js", "");
      const last = write(dir, "last.js", "function a() {}");
      const documented = `${block("a")}\nfunction a() {}`;

      const result = spawnCli([first, empty, last, "--dry-run"]);

      assert.equal(result.stdout, `${documented}\n${documented}`);
    });
  });

  test("a reader that stops early causes no stack trace", () => {
    withTempDir((dir) => {
      const big = `// ${"x".repeat(2_000_000)}\n${EMPTY}`;
      const first = write(dir, "first.js", big);
      const second = write(dir, "second.js", big);
      const script = '"$0" "$1" "$2" "$3" --dry-run | head -c 1';

      const result = spawnSync(
        "sh",
        ["-c", script, process.execPath, CLI_PATH, first, second],
        { encoding: "utf8", timeout: 30_000 }
      );

      assert.doesNotMatch(result.stderr, /EPIPE|ERR_STREAM|^Error|^\s+at /m);
    });
  });
});

describe("the banner", () => {
  test("comes first, before any error", () => {
    withTempDir((dir) => {
      const broken = write(dir, "broken.js", "function (\n");

      const result = spawnCli([broken]);

      assert.equal(
        result.stderr,
        `${BANNER}Error: ${broken}:1:10 Unexpected token\n`
      );
    });
  });

  test("is not printed by --version, --help or a usage error", () => {
    for (const args of [["--version"], ["--help"], []]) {
      const { stdout, stderr } = spawnCli(args);

      assert.ok(!`${stdout}${stderr}`.includes(BANNER), args.join());
    }
  });
});

describe("writing", () => {
  test("A13: an unchanged file keeps its modification time", () => {
    withTempDir((dir) => {
      const file = write(dir, "input.js", "const x = 1;\n");
      fs.utimesSync(file, PAST, PAST);

      spawnCli([file]);

      assert.equal(fs.statSync(file).mtimeMs, PAST.getTime());
    });
  });

  test("no temp file is left after success", () => {
    withTempDir((dir) => {
      const file = write(dir, "input.js");

      spawnCli([file]);

      assert.deepEqual(fs.readdirSync(dir), ["input.js"]);
    });
  });

  for (const mode of [0o755, 0o600, 0o664]) {
    test(`mode ${mode.toString(8)} is kept`, { skip: windows }, () => {
      withTempDir((dir) => {
        const file = write(dir, "input.js");
        fs.chmodSync(file, mode);

        const result = spawnCli([file]);

        assert.equal(result.status, 0);
        assert.equal(read(file), DOCUMENTED);
        assert.equal(fs.statSync(file).mode & 0o7777, mode);
      });
    });
  }

  test("a chain of symlinks stays and its target is updated", { skip: windows }, () => {
    withTempDir((dir) => {
      fs.mkdirSync(path.join(dir, "real"));
      const file = write(dir, "real/input.js");
      const middle = path.join(dir, "middle.js");
      const link = path.join(dir, "link.js");
      fs.symlinkSync("real/input.js", middle);
      fs.symlinkSync("middle.js", link);

      const result = spawnCli([link]);

      assert.equal(result.status, 0, result.stderr);
      assert.equal(fs.readlinkSync(link), "middle.js");
      assert.equal(fs.readlinkSync(middle), "real/input.js");
      assert.equal(read(file), DOCUMENTED);
    });
  });

  test("a broken symlink is reported and left alone", { skip: windows }, () => {
    withTempDir((dir) => {
      const link = path.join(dir, "link.js");
      fs.symlinkSync("gone.js", link);

      const result = spawnCli([link]);

      assert.equal(result.status, 1);
      assert.equal(result.stderr, `${BANNER}Error: File not found - ${link}\n`);
      assert.deepEqual(fs.readdirSync(dir), ["link.js"]);
    });
  });

  test("hard links keep sharing the new content", { skip: windows }, () => {
    withTempDir((dir) => {
      const file = write(dir, "input.js");
      const other = path.join(dir, "other.js");
      fs.linkSync(file, other);

      const result = spawnCli([file]);

      assert.equal(result.status, 0);
      assert.equal(read(other), DOCUMENTED);
      assert.equal(fs.statSync(file).ino, fs.statSync(other).ino);
    });
  });

  test("a read-only file is refused and unchanged", { skip: noPermissions }, () => {
    withTempDir((dir) => {
      const file = write(dir, "input.js");
      fs.chmodSync(file, 0o444);

      const result = spawnCli([file]);

      assert.equal(result.status, 1);
      assert.equal(result.stderr, `${BANNER}Error: Permission denied - ${file}\n`);
      assert.equal(read(file), EMPTY);
      assert.deepEqual(fs.readdirSync(dir), ["input.js"]);
    });
  });

  test("a writable file in a read-only folder is written", { skip: noPermissions }, () => {
    withTempDir((dir) => {
      const folder = path.join(dir, "locked");
      fs.mkdirSync(folder);
      const file = write(folder, "input.js");
      fs.chmodSync(folder, 0o555);
      try {
        const result = spawnCli([file]);

        assert.equal(result.status, 0, result.stderr);
        assert.equal(read(file), DOCUMENTED);
      } finally {
        fs.chmodSync(folder, 0o755);
      }
    });
  });

  test("Ctrl-C during a write finishes that file, leaves no temp file and stops", { skip: windows }, () => {
    withTempDir((dir) => {
      const first = write(dir, "first.js");
      const second = write(dir, "second.js");
      const interrupt = `import fs from "node:fs";
        const { renameSync } = fs;
        fs.renameSync = (...args) => {
          process.kill(process.pid, "SIGINT");
          return renameSync(...args);
        };`;

      const result = spawnSync(
        process.execPath,
        [
          "--import",
          `data:text/javascript,${encodeURIComponent(interrupt)}`,
          CLI_PATH,
          first,
          second,
        ],
        { encoding: "utf8", timeout: 30_000 }
      );

      assert.equal(result.signal, "SIGINT");
      assert.equal(read(first), DOCUMENTED);
      assert.equal(read(second), EMPTY);
      assert.deepEqual(fs.readdirSync(dir).sort(), ["first.js", "second.js"]);
    });
  });
});
