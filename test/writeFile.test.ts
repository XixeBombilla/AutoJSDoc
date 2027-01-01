// `writeFile` with each step made to fail: the file holds all of the old or all
// of the new content, and no temp file stays behind.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import writeFile from "../src/writeFile.ts";

const OLD = "old content\n";
const NEW = "the new, longer content\n";

const failure = (code: string) => Object.assign(new Error(code), { code });

/** Run `callback` on a file holding `OLD`, then check the folder is clean. */
async function withFile(callback: (file: string) => Promise<void>) {
  // Not `withTempDir`, which removes the folder without waiting.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "autojsdoc-test-"));
  const file = path.join(dir, "input.js");
  fs.writeFileSync(file, OLD);
  try {
    await callback(file);
    assert.deepEqual(fs.readdirSync(dir), ["input.js"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const replace = (file: string, expected = OLD) =>
  writeFile(file, NEW, Buffer.from(expected));
const read = (file: string) => fs.readFileSync(file, "utf8");

describe("writeFile", () => {
  test("replaces the content through a new file", () =>
    withFile(async (file) => {
      const before = fs.statSync(file).ino;

      await replace(file);

      assert.equal(read(file), NEW);
      if (process.platform !== "win32") {
        assert.notEqual(fs.statSync(file).ino, before);
      }
    }));

  test("the temp file is new, unpredictable and private", (t) =>
    withFile(async (file) => {
      const open = t.mock.method(fs, "openSync");

      await replace(file);
      await writeFile(file, OLD, Buffer.from(NEW));

      const [first, second] = open.mock.calls
        .map((call) => call.arguments)
        .filter(([, flags]) => flags === "wx");
      // `native`, as the code under test: only it expands Windows short names.
      const folder = fs.realpathSync.native(path.dirname(file));
      assert.equal(path.dirname(first[0] as string), folder);
      assert.notEqual(first[0], second[0]);
      assert.equal(first[2], 0o600);
    }));

  test("a file changed since it was read is not overwritten", () =>
    withFile(async (file) => {
      await assert.rejects(replace(file, "what was read\n"), {
        code: "AUTOJSDOC_CHANGED",
      });
      assert.equal(read(file), OLD);
    }));

  test("an edit made while the temp file is written survives", (t) =>
    withFile(async (file) => {
      const { fsyncSync } = fs;
      t.mock.method(fs, "fsyncSync", (fd: number) => {
        fs.writeFileSync(file, "someone's edit\n");
        fsyncSync(fd);
      });

      await assert.rejects(replace(file), { code: "AUTOJSDOC_CHANGED" });
      assert.equal(read(file), "someone's edit\n");
    }));

  for (const [step, code] of [
    ["writeFileSync", "ENOSPC"],
    ["fchmodSync", "EIO"],
    ["fsyncSync", "EIO"],
    ["closeSync", "EIO"],
    ["renameSync", "EIO"],
    ["openSync", "EMFILE"],
  ] as const) {
    test(`${code} from ${step} leaves the old content`, (t) =>
      withFile(async (file) => {
        // Each step takes other arguments; they are only passed on.
        const real = fs[step] as (...args: unknown[]) => void;
        const mock = t.mock.method(fs, step, (...args: unknown[]) => {
          if (step === "openSync" && args[1] !== "wx") return real(...args);
          // The descriptor is still closed, so the folder can be removed.
          if (step === "closeSync") real(...args);
          throw failure(code);
        });

        await assert.rejects(replace(file), { code });
        mock.mock.restore();
        assert.equal(read(file), OLD);
      }));
  }

  for (const code of ["EPERM", "EACCES", "EBUSY", "EXDEV"]) {
    test(`a rename refused with ${code} is written in place`, (t) =>
      withFile(async (file) => {
        t.mock.method(fs, "renameSync", () => {
          throw failure(code);
        });

        await replace(file);

        assert.equal(read(file), NEW);
      }));
  }

  test("a failed write in place puts the old content back", (t) =>
    withFile(async (file) => {
      t.mock.method(fs, "renameSync", () => {
        throw failure("EBUSY");
      });
      const { ftruncateSync } = fs;
      let calls = 0;
      t.mock.method(fs, "ftruncateSync", (fd: number, length?: number) => {
        if (++calls === 1) throw failure("EIO");
        return ftruncateSync(fd, length);
      });

      await assert.rejects(replace(file), { code: "EIO" });
      assert.equal(read(file), OLD);
    }));

  test("says so when the old content can't be put back", (t) =>
    withFile(async (file) => {
      t.mock.method(fs, "renameSync", () => {
        throw failure("EBUSY");
      });
      t.mock.method(fs, "ftruncateSync", () => {
        throw failure("EIO");
      });

      await assert.rejects(replace(file), { code: "AUTOJSDOC_PARTIAL" });
    }));
});
