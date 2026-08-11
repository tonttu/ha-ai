import { open, rm, stat, unlink } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import {
  ensurePrivateDirectory,
  readPrivateFile,
  resolveBelow,
  writePrivateFile,
} from "../../lib/private-files";

const SAFE_FILENAME = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;
const SAFE_STUDENT_ID = /^[a-z0-9](?:[a-z0-9_-]*[a-z0-9])?$/;
const RUN_LOCK_MAX_AGE_MS = 4 * 60 * 60 * 1000;

const StudentMetadataSchema = z.object({
  updatedAt: z.string().datetime(),
  hash: z.string().regex(/^[a-f0-9]{64}$/),
});

const PublishedStudentsSchema = z.array(z.string().regex(SAFE_STUDENT_ID));

export interface StudentOutputState {
  calendar: string;
  homework: string;
  hash: string | null;
  updatedAt: string | null;
}

export interface StudentOutputCommit {
  calendar: string;
  homework: string;
  hash: string;
  updatedAt: string;
  debugContent?: string;
}

function dataDir(): string {
  return process.env.DATA_DIR || "./data/wilma";
}

async function ensureDataDir(): Promise<string> {
  const dir = dataDir();
  await ensurePrivateDirectory(dir);
  return dir;
}

function safeDataPath(root: string, filename: string): string {
  if (!SAFE_FILENAME.test(filename)) {
    throw new Error(`Invalid state filename: ${filename}`);
  }
  return resolveBelow(root, filename);
}

async function readText(path: string): Promise<string | null> {
  try {
    return await readPrivateFile(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export async function readMarkdown(filename: string): Promise<string> {
  const root = await ensureDataDir();
  return (await readText(safeDataPath(root, filename))) ?? "";
}

export async function writeMarkdown(
  filename: string,
  content: string,
): Promise<void> {
  const root = await ensureDataDir();
  await writePrivateFile(safeDataPath(root, filename), content);
}

export async function readHash(studentId: string): Promise<string | null> {
  const content = await readMarkdown(`${studentId}.hash`);
  return content.trim() || null;
}

export async function writeHash(
  studentId: string,
  hash: string,
): Promise<void> {
  await writeMarkdown(`${studentId}.hash`, hash);
}

/** Read the last fully committed output for a student. */
export async function readStudentOutput(
  studentId: string,
): Promise<StudentOutputState> {
  const root = await ensureDataDir();
  const calendarPath = safeDataPath(root, `${studentId}_calendar.md`);
  const homeworkPath = safeDataPath(root, `${studentId}_homework.md`);
  const [calendar, homework, hash, metadataText] = await Promise.all([
    readText(calendarPath).then((value) => value ?? ""),
    readText(homeworkPath).then((value) => value ?? ""),
    readHash(studentId),
    readMarkdown(`${studentId}_metadata.json`),
  ]);

  let updatedAt: string | null = null;
  if (metadataText) {
    try {
      const parsed = StudentMetadataSchema.safeParse(JSON.parse(metadataText));
      if (parsed.success && parsed.data.hash === hash) {
        updatedAt = parsed.data.updatedAt;
      }
    } catch {
      // A corrupt/incomplete metadata file is treated as legacy state.
    }
  }

  if (!updatedAt && (calendar || homework)) {
    const mtimes = await Promise.all(
      [calendarPath, homeworkPath].map((path) =>
        stat(path)
          .then((metadata) => metadata.mtimeMs)
          .catch(() => 0),
      ),
    );
    const latestMtime = Math.max(...mtimes);
    if (latestMtime > 0) updatedAt = new Date(latestMtime).toISOString();
  }

  return { calendar, homework, hash, updatedAt };
}

/**
 * Commit generated output using atomic file replacements. The hash is written
 * last, so an interrupted commit is regenerated on the next run.
 */
export async function commitStudentOutput(
  studentId: string,
  output: StudentOutputCommit,
): Promise<void> {
  await writeMarkdown(`${studentId}_calendar.md`, output.calendar);
  await writeMarkdown(`${studentId}_homework.md`, output.homework);

  const debugFilename = `${studentId}_llm_debug.md`;
  if (output.debugContent === undefined) {
    const root = await ensureDataDir();
    await unlink(safeDataPath(root, debugFilename)).catch((error) => {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    });
  } else {
    await writeMarkdown(debugFilename, output.debugContent);
  }

  await writeMarkdown(
    `${studentId}_metadata.json`,
    JSON.stringify({ updatedAt: output.updatedAt, hash: output.hash }),
  );
  await writeHash(studentId, output.hash);
}

export async function removeDebugOutput(studentId: string): Promise<void> {
  const root = await ensureDataDir();
  await unlink(safeDataPath(root, `${studentId}_llm_debug.md`)).catch(
    (error) => {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    },
  );
}

export async function readPublishedStudentIds(): Promise<string[]> {
  const raw = await readMarkdown("mqtt_students.json");
  if (!raw) return [];
  try {
    const parsed = PublishedStudentsSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

export async function writePublishedStudentIds(ids: string[]): Promise<void> {
  await writeMarkdown(
    "mqtt_students.json",
    JSON.stringify([...new Set(ids)].sort()),
  );
}

/** Remove persisted output and caches after a student is deleted from config. */
export async function removeStudentState(studentId: string): Promise<void> {
  if (!SAFE_STUDENT_ID.test(studentId)) {
    throw new Error(`Invalid student id for cleanup: ${studentId}`);
  }
  const root = await ensureDataDir();
  const files = [
    `${studentId}_calendar.md`,
    `${studentId}_homework.md`,
    `${studentId}_llm_debug.md`,
    `${studentId}_metadata.json`,
    `${studentId}.hash`,
  ];
  await Promise.all(
    files.map((filename) =>
      unlink(safeDataPath(root, filename)).catch((error) => {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }),
    ),
  );

  for (const cacheGroup of [
    "source_cache",
    "message_cache",
    "message_summary_cache",
  ]) {
    await rm(resolveBelow(root, cacheGroup, studentId), {
      recursive: true,
      force: true,
    });
  }
}

/** Acquire a cross-process lock and return an idempotent release callback. */
export async function acquireRunLock(): Promise<() => Promise<void>> {
  const root = await ensureDataDir();
  const path = join(root, ".run.lock");
  const token = crypto.randomUUID();

  async function createLock(): Promise<void> {
    const handle = await open(path, "wx", 0o600);
    try {
      await handle.writeFile(
        JSON.stringify({
          pid: process.pid,
          token,
          startedAt: new Date().toISOString(),
        }),
      );
    } finally {
      await handle.close();
    }
  }

  try {
    await createLock();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const age = Date.now() - (await stat(path)).mtimeMs;
    if (age <= RUN_LOCK_MAX_AGE_MS) {
      throw new Error(`Another Wilma integration run is active (${path})`);
    }
    console.warn("Removing stale Wilma run lock", { path, ageMs: age });
    await unlink(path);
    await createLock();
  }

  let released = false;
  return async () => {
    if (released) return;
    released = true;
    try {
      const current = JSON.parse(await readPrivateFile(path)) as {
        token?: unknown;
      };
      if (current.token === token) await unlink(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  };
}
