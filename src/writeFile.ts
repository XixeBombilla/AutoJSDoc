// Replaces the content of a user's file without ever leaving it half written:
// the new content goes to a temp file beside it, which is renamed over it.
//
// Where a rename can't do that, the file is overwritten in place instead: the
// folder isn't writable, the file has other hard links, its owner can't be kept,
// or the rename is refused. A failed write then puts the old content back, but
// a crash or a kill in the middle of it can leave a partial file.

import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const SIGNALS: NodeJS.Signals[] = ["SIGINT", "SIGTERM", "SIGHUP"];
const NO_NEW_FILES = ["EACCES", "EPERM"];
const RENAME_REFUSED = ["EACCES", "EPERM", "EBUSY", "EXDEV"];

const failed = (code: string, message: string) => Object.assign(new Error(message), { code });

/** Throw unless `file` still holds `original`: someone else may have saved it. */
function assertUnchanged(file: string, original: Buffer) {
  if (!fs.readFileSync(file).equals(original)) {
    throw failed("AUTOJSDOC_CHANGED", "The file changed on disk.");
  }
}

/** Overwrite from the start and cut what is left over. */
function overwrite(fd: number, content: Buffer) {
  let done = 0;
  while (done < content.length) {
    done += fs.writeSync(fd, content, done, content.length - done, done);
  }
  fs.ftruncateSync(fd, content.length);
  fs.fsyncSync(fd);
}

function writeInPlace(file: string, content: Buffer, original: Buffer) {
  // Not through a symlink put there since the path was resolved.
  const flags = fs.constants.O_WRONLY | (fs.constants.O_NOFOLLOW ?? 0);
  const fd = fs.openSync(file, flags);
  try {
    assertUnchanged(file, original);
    try {
      overwrite(fd, content);
    } catch (error) {
      try {
        overwrite(fd, original);
      } catch {
        throw failed("AUTOJSDOC_PARTIAL", (error as Error).message);
      }
      throw error;
    }
  } finally {
    fs.closeSync(fd);
  }
}

/** Give the temp file the target's owner. False if that isn't allowed. */
function keepOwner(fd: number, { uid, gid }: fs.Stats) {
  const temp = fs.fstatSync(fd);
  if (temp.uid === uid && temp.gid === gid) return true;
  try {
    fs.fchownSync(fd, uid, gid);
    return true;
  } catch {
    return false;
  }
}

/** False if the file has to be written in place. */
function renameOver(
  file: string,
  content: Buffer,
  original: Buffer,
  stats: fs.Stats
) {
  const name = `.autojsdoc-${randomBytes(12).toString("hex")}.tmp`;
  const temp = path.join(path.dirname(file), name);
  let fd;
  try {
    // Exclusive, and private until it gets the target's mode.
    fd = fs.openSync(temp, "wx", 0o600);
  } catch (error) {
    if (NO_NEW_FILES.includes((error as NodeJS.ErrnoException).code!)) return false;
    throw error;
  }

  let renamed = false;
  try {
    try {
      if (!keepOwner(fd, stats)) return false;
      fs.writeFileSync(fd, content);
      // After writing, which clears the set-id bits.
      fs.fchmodSync(fd, stats.mode & 0o7777);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    assertUnchanged(file, original);
    try {
      fs.renameSync(temp, file);
      renamed = true;
    } catch (error) {
      if (!RENAME_REFUSED.includes((error as NodeJS.ErrnoException).code!)) throw error;
    }
    return renamed;
  } finally {
    if (!renamed) fs.rmSync(temp, { force: true });
  }
}

function replaceContent(
  filePath: string,
  content: Buffer,
  original: Buffer
) {
  // The target of a symlink is written, and the link stays.
  const file = fs.realpathSync.native(filePath);
  const stats = fs.statSync(file);
  if (!stats.isFile()) throw failed("AUTOJSDOC_SPECIAL", "Not a regular file.");
  // A rename would get round a read-only file.
  fs.accessSync(file, fs.constants.W_OK);

  // A rename would cut the other hard links loose.
  if (stats.nlink > 1 || !renameOver(file, content, original, stats)) {
    writeInPlace(file, content, original);
  }
}

const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Let a signal that was held back end the process. */
async function endBy(signal: NodeJS.Signals) {
  process.kill(process.pid, signal);
  await new Promise((resolve) => setTimeout(resolve, 100));
  // Still here: PID 1 in a container ignores a signal it has no listener for.
  process.exit(128 + os.constants.signals[signal]);
}

/**
 * Replace the content of `filePath`, which was `original` (a Buffer) when read,
 * with the string `code`. A signal that arrives meanwhile takes effect once the
 * file is whole and the temp file gone.
 */
export default async function writeFile(
  filePath: string,
  code: string,
  original: Buffer
) {
  let received: NodeJS.Signals | undefined;
  const hold = (signal: NodeJS.Signals) => {
    received = signal;
  };
  for (const signal of SIGNALS) process.on(signal, hold);

  try {
    replaceContent(filePath, Buffer.from(code, "utf8"), original);
  } finally {
    // Signals are only delivered when the event loop polls. Called from an I/O
    // callback, the first turn ends before it does.
    await turn();
    await turn();
    for (const signal of SIGNALS) process.removeListener(signal, hold);
    if (received) await endBy(received);
  }
}
