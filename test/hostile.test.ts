// Names and messages that try to drive the terminal or CI, things that aren't
// regular files, and signals.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import printable from "../src/printable.ts";
import {
  BANNER,
  CLI_PATH,
  block,
  spawnCli,
  withTempDir,
} from "./helpers.ts";

const EMPTY = "function a() {}\n";
const DOCUMENTED = `${block("a")}\n${EMPTY}`;
const windows = process.platform === "win32";

/** No line of `text` is a CI command, and nothing but `\n` controls output. */
function assertHarmless(text: string) {
  assert.doesNotMatch(text, /^\s*::/m);
  assert.doesNotMatch(text, /##\[/);
  assert.doesNotMatch(
    text,
    // eslint-disable-next-line no-control-regex -- finding control characters is the point
    /[\x00-\x09\x0b-\x1f\x7f-\x9f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/
  );
}

describe("printable", () => {
  const cases = [
    ["a\nb\rc\td", "a\\nb\\rc\\td"],
    ["\x00\x1b[31m\x7f\x9b", "\\x00\\x1b[31m\\x7f\\x9b"],
    ["\u2028\u2029", "\\u2028\\u2029"],
    ["\u061c\u200e\u200f\u202a\u202e\u2066\u2069", "\\u061c\\u200e\\u200f\\u202a\\u202e\\u2066\\u2069"],
    ["##[error]x ###[y]", "##\\[error]x ###\\[y]"],
    ["C:\\dir\\é 日本 🚀 ::", "C:\\dir\\é 日本 🚀 ::"],
  ];

  for (const [text, expected] of cases) {
    test(JSON.stringify(expected), () => {
      assert.equal(printable(text), expected);
    });
  }
});

describe("hostile names and messages", () => {
  const NAME = "a\n::error::PWN\x1b[2J##[error]\u202e.js";

  for (const [title, source, args] of [
    ["a written file", EMPTY, []],
    ["a dry run", EMPTY, ["--dry-run"]],
    ["a syntax error", "function (\n", []],
    ["invalid UTF-8", Buffer.from([0xff]), []],
  ] satisfies [string, string | Buffer, string[]][]) {
    test(`a file name in ${title}`, { skip: windows }, () => {
      withTempDir((dir) => {
        const file = path.join(dir, NAME);
        fs.writeFileSync(file, source);

        const result = spawnCli([file, ...args]);

        assert.ok(result.stderr.includes("a\\n::error::PWN\\x1b[2J"));
        assertHarmless(result.stderr);
      });
    });
  }

  test("a missing file", () => {
    assertHarmless(spawnCli([NAME]).stderr);
  });

  test("a parser message quoting the file", () => {
    withTempDir((dir) => {
      const file = path.join(dir, "input.mjs");
      const name = 'export {a as "x\\n::error::FROM-CONTENT\\x1b##[error]"};\n';
      fs.writeFileSync(file, `const a = 1;\n${name}${name}`);

      const result = spawnCli([file]);

      assert.match(result.stderr, /x\\n::error::FROM-CONTENT\\x1b##\\\[error]/);
      assertHarmless(result.stderr);
    });
  });

  test("an unknown option", () => {
    const result = spawnCli(["--x\n::error::PWN\x1b##[y]", "a.js"]);

    assert.equal(result.status, 1);
    assert.match(result.stderr, /unknown option '--x\\n::error::PWN\\x1b/);
    assertHarmless(result.stderr);
  });

  test("commander's own line break stays", () => {
    const result = spawnCli(["--dry-ru", "a.js"]);

    assert.equal(
      result.stderr,
      "error: unknown option '--dry-ru'\n(Did you mean --dry-run?)\n"
    );
  });

  test("--dry-run code is not escaped", () => {
    withTempDir((dir) => {
      const file = path.join(dir, "input.js");
      const source = "// \x1b[31m\u202e ##[x]\r\t\n";
      fs.writeFileSync(file, source);

      assert.equal(spawnCli([file, "--dry-run"]).stdout, source);
    });
  });
});

describe("what is read", () => {
  for (const device of ["/dev/null", "/dev/zero"]) {
    test(`a link to ${device} is refused unread`, { skip: windows }, () => {
      withTempDir((dir) => {
        const file = path.join(dir, "input.js");
        fs.symlinkSync(device, file);

        for (const args of [[], ["--dry-run"]]) {
          const result = spawnCli([file, ...args], { timeout: 5_000 });

          assert.equal(result.status, 1);
          assert.equal(result.stderr, `${BANNER}Error: ${file} is not a regular file.\n`);
        }
      });
    });
  }

  test("a named pipe is refused without --dry-run", { skip: windows }, () => {
    withTempDir((dir) => {
      const file = path.join(dir, "pipe.js");
      spawnSync("mkfifo", [file]);

      const result = spawnCli([file], { timeout: 5_000 });

      assert.equal(result.status, 1);
      assert.equal(result.stderr, `${BANNER}Error: ${file} is not a regular file.\n`);
    });
  });

  test("/dev/stdin works with --dry-run", { skip: windows }, () => {
    const script = 'printf "%s" "$2" | "$0" "$1" /dev/stdin --dry-run';

    const result = spawnSync(
      "sh",
      ["-c", script, process.execPath, CLI_PATH, EMPTY],
      { encoding: "utf8", timeout: 30_000 }
    );

    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, DOCUMENTED);
  });

  test("link/../ goes where the system takes it", { skip: windows }, () => {
    withTempDir((dir) => {
      fs.mkdirSync(path.join(dir, "far", "deep"), { recursive: true });
      fs.symlinkSync("far/deep", path.join(dir, "link"));
      const near = path.join(dir, "t.js");
      const far = path.join(dir, "far", "t.js");
      fs.writeFileSync(near, EMPTY);
      fs.writeFileSync(far, EMPTY);

      const result = spawnCli(["link/../t.js"], { cwd: dir });

      assert.equal(result.status, 0, result.stderr);
      assert.equal(fs.readFileSync(far, "utf8"), DOCUMENTED);
      assert.equal(fs.readFileSync(near, "utf8"), EMPTY);

      const both = spawnCli(["link/../t.js", "t.js"], { cwd: dir });

      assert.ok(both.stderr.endsWith("2 files: 1 changed, 1 unchanged\n"));
    });
  });

  test("a file named like an option, after --", () => {
    withTempDir((dir) => {
      fs.writeFileSync(path.join(dir, "-V.js"), EMPTY);

      const result = spawnCli(["--", "-V.js"], { cwd: dir });

      assert.equal(result.status, 0, result.stderr);
      assert.ok(result.stderr.startsWith(BANNER));
      assert.equal(fs.readFileSync(path.join(dir, "-V.js"), "utf8"), DOCUMENTED);
    });
  });
});

describe("signals during a write", { skip: windows }, () => {
  const writer = new URL("../src/writeFile.ts", import.meta.url);

  /** Write from an I/O callback after running `setup`, then print "alive". */
  function writeInChild(dir: string, setup: string) {
    const file = path.join(dir, "input.js");
    fs.writeFileSync(file, EMPTY);
    const script = `import fs from "node:fs";
      import writeFile from ${JSON.stringify(writer.href)};
      const { renameSync } = fs;
      ${setup}
      const file = ${JSON.stringify(file)};
      fs.readFile(file, async (error, bytes) => {
        await writeFile(file, "new\\n", bytes);
        process.stdout.write("alive");
      });`;
    const result = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", script],
      { encoding: "utf8", timeout: 30_000 }
    );
    assert.equal(fs.readFileSync(file, "utf8"), "new\n");
    assert.deepEqual(fs.readdirSync(dir), ["input.js"]);
    return result;
  }

  test("one that arrives in an I/O callback still ends the run", () => {
    withTempDir((dir) => {
      const result = writeInChild(
        dir,
        `fs.renameSync = (...args) => {
          process.kill(process.pid, "SIGINT");
          return renameSync(...args);
        };`
      );

      assert.equal(result.signal, "SIGINT", result.stderr);
      assert.equal(result.stdout, "");
    });
  });

  test("a process the signal can't end exits with 128 plus its number", () => {
    withTempDir((dir) => {
      // As for PID 1 in a container: the raised signal does nothing.
      const result = writeInChild(
        dir,
        `process.kill = () => true;
        fs.renameSync = (...args) => {
          process.emit("SIGTERM", "SIGTERM");
          return renameSync(...args);
        };`
      );

      assert.equal(result.status, 143, result.stderr);
      assert.equal(result.stdout, "");
    });
  });
});
