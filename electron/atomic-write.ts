import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';

/**
 * The file-system calls an atomic write needs. Injectable so tests can simulate
 * a crash or a full disk half way through a write.
 */
export interface AtomicIo {
  open(file: string, flags: string): Promise<fsp.FileHandle>;
  rename(from: string, to: string): Promise<void>;
  unlink(file: string): Promise<void>;
}

export const nodeIo: AtomicIo = {
  open: (file, flags) => fsp.open(file, flags, 0o644),
  rename: (from, to) => fsp.rename(from, to),
  unlink: (file) => fsp.unlink(file),
};

/** Temp files live next to their target so the final rename never crosses a volume. */
export const TEMP_SUFFIX = '.tmp';

export function tempPathFor(target: string): string {
  const dir = path.dirname(target);
  const base = path.basename(target);
  return path.join(dir, `.${base}.${process.pid}.${randomBytes(4).toString('hex')}${TEMP_SUFFIX}`);
}

export function isTempFile(name: string): boolean {
  return name.startsWith('.') && name.endsWith(TEMP_SUFFIX);
}

/**
 * Write `contents` to `target` so that readers only ever see the old file or the
 * complete new one: write a temp file in the same directory, fsync it, rename it
 * over the target, then fsync the directory (best effort).
 */
export async function atomicWriteFile(target: string, contents: string, io: AtomicIo = nodeIo): Promise<void> {
  const tmp = tempPathFor(target);
  let handle: fsp.FileHandle | undefined;
  try {
    handle = await io.open(tmp, 'wx');
    await handle.writeFile(contents, 'utf8');
    await handle.sync();
    await handle.close();
    handle = undefined;
    await io.rename(tmp, target);
  } catch (err) {
    if (handle) await handle.close().catch(() => undefined);
    await io.unlink(tmp).catch(() => undefined);
    throw err;
  }
  await fsyncDir(path.dirname(target));
}

/** Synchronous variant for tiny files that must land during shutdown (window state). */
export function atomicWriteFileSync(target: string, contents: string): void {
  const tmp = tempPathFor(target);
  let fd: number | undefined;
  try {
    fd = fs.openSync(tmp, 'wx', 0o644);
    fs.writeFileSync(fd, contents, 'utf8');
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(tmp, target);
  } catch (err) {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        /* already failing */
      }
    }
    try {
      fs.unlinkSync(tmp);
    } catch {
      /* temp file may not exist */
    }
    throw err;
  }
}

async function fsyncDir(dir: string): Promise<void> {
  if (process.platform === 'win32') return; // directories cannot be opened for fsync on Windows
  let handle: fsp.FileHandle | undefined;
  try {
    handle = await fsp.open(dir, 'r');
    await handle.sync();
  } catch {
    // Durability nicety only; the rename itself already happened.
  } finally {
    await handle?.close().catch(() => undefined);
  }
}
