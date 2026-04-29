// State manager for persisting markdown files and tracking changes
// Reads/writes .md files from the data directory and computes hashes

import { mkdir } from "node:fs/promises";
import { join } from "node:path";

const DATA_DIR = process.env.DATA_DIR || "./data/wilma";

/** Ensure the data directory exists */
async function ensureDataDir(): Promise<void> {
  const dir = Bun.file(DATA_DIR);
  if (!(await dir.exists())) {
    await mkdir(DATA_DIR, { recursive: true });
  }
}

/** Read a markdown file from the data directory */
export async function readMarkdown(filename: string): Promise<string> {
  await ensureDataDir();
  const filepath = join(DATA_DIR, filename);
  const file = Bun.file(filepath);

  if (!(await file.exists())) {
    return "";
  }

  const content = await file.text();
  return content;
}

/** Write a markdown file to the data directory */
export async function writeMarkdown(
  filename: string,
  content: string,
): Promise<void> {
  await ensureDataDir();
  const filepath = join(DATA_DIR, filename);
  await Bun.write(filepath, content);
}

/** Read the stored data hash for a student */
export async function readHash(studentId: string): Promise<string | null> {
  const filepath = join(DATA_DIR, `${studentId}.hash`);
  const file = Bun.file(filepath);
  if (!(await file.exists())) return null;
  const content = await file.text();
  return content.trim();
}

/** Write the data hash for a student */
export async function writeHash(
  studentId: string,
  hash: string,
): Promise<void> {
  await ensureDataDir();
  const filepath = join(DATA_DIR, `${studentId}.hash`);
  await Bun.write(filepath, hash);
}
