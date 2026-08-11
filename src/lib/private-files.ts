import {
  chmod,
  mkdir,
  readdir,
  readFile,
  rename,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import type { Dirent } from "node:fs";
import {
  basename,
  dirname,
  isAbsolute,
  relative,
  resolve,
  sep,
} from "node:path";

const PRIVATE_DIRECTORY_MODE = 0o700;
const PRIVATE_FILE_MODE = 0o600;

/** Resolve a path below root and reject traversal or an absolute child path. */
export function resolveBelow(root: string, ...parts: string[]): string {
  const resolvedRoot = resolve(root);
  const candidate = resolve(resolvedRoot, ...parts);
  const relativePath = relative(resolvedRoot, candidate);

  if (
    relativePath === "" ||
    relativePath === ".." ||
    relativePath.startsWith(`..${sep}`) ||
    isAbsolute(relativePath)
  ) {
    throw new Error(
      `Refusing path outside private data directory: ${candidate}`,
    );
  }

  return candidate;
}

/** Create a private directory and repair permissive modes on existing paths. */
export async function ensurePrivateDirectory(path: string): Promise<void> {
  await mkdir(path, { recursive: true, mode: PRIVATE_DIRECTORY_MODE });
  await chmod(path, PRIVATE_DIRECTORY_MODE);
}

/** Atomically replace a private file, keeping data unreadable by other users. */
export async function writePrivateFile(
  path: string,
  content: string,
): Promise<void> {
  await ensurePrivateDirectory(dirname(path));
  const temporaryPath = resolve(
    dirname(path),
    `.${basename(path)}.${process.pid}.${crypto.randomUUID()}.tmp`,
  );

  try {
    await writeFile(temporaryPath, content, {
      encoding: "utf8",
      mode: PRIVATE_FILE_MODE,
    });
    await chmod(temporaryPath, PRIVATE_FILE_MODE);
    await rename(temporaryPath, path);
    await chmod(path, PRIVATE_FILE_MODE);
  } catch (error) {
    await unlink(temporaryPath).catch(() => undefined);
    throw error;
  }
}

/** Read a private file and repair an older permissive file mode. */
export async function readPrivateFile(path: string): Promise<string> {
  const content = await readFile(path, "utf8");
  await chmod(path, PRIVATE_FILE_MODE);
  return content;
}

/** Remove regular cache files older than the configured retention period. */
export async function pruneOldFiles(
  root: string,
  retentionDays: number,
  now: Date = new Date(),
): Promise<number> {
  if (retentionDays <= 0) return 0;

  let entries: Dirent<string>[];
  try {
    entries = await readdir(root, { withFileTypes: true, encoding: "utf8" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw error;
  }
  await chmod(root, PRIVATE_DIRECTORY_MODE);

  const cutoff = now.getTime() - retentionDays * 24 * 60 * 60 * 1000;
  let removed = 0;
  for (const entry of entries) {
    const path = resolveBelow(root, entry.name);
    if (entry.isDirectory()) {
      removed += await pruneOldFiles(path, retentionDays, now);
      continue;
    }
    if (!entry.isFile()) continue;

    const metadata = await stat(path);
    if (metadata.mtimeMs < cutoff) {
      await unlink(path);
      removed += 1;
    } else {
      await chmod(path, PRIVATE_FILE_MODE);
    }
  }
  return removed;
}
