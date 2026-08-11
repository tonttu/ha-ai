import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  acquireRunLock,
  commitStudentOutput,
  readStudentOutput,
  removeDebugOutput,
  removeStudentState,
  writeMarkdown,
} from "./state";

let root: string;
let previousDataDir: string | undefined;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "ha-ai-state-"));
  previousDataDir = process.env.DATA_DIR;
  process.env.DATA_DIR = root;
});

afterEach(async () => {
  if (previousDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = previousDataDir;
  await rm(root, { recursive: true, force: true });
});

describe("Wilma private state", () => {
  test("writes owner-only files atomically and rejects traversal", async () => {
    await writeMarkdown("child_calendar.md", "calendar");

    expect((await stat(root)).mode & 0o777).toBe(0o700);
    expect((await stat(join(root, "child_calendar.md"))).mode & 0o777).toBe(
      0o600,
    );
    expect((await readdir(root)).some((name) => name.endsWith(".tmp"))).toBe(
      false,
    );
    await expect(writeMarkdown("../../escape", "bad")).rejects.toThrow(
      "Invalid state filename",
    );
  });

  test("reads only fully committed metadata and removes sensitive debug output", async () => {
    await commitStudentOutput("child", {
      calendar: "calendar",
      homework: "homework",
      hash: "a".repeat(64),
      updatedAt: "2026-08-10T09:00:00.000Z",
      debugContent: "sensitive",
    });

    expect(await readStudentOutput("child")).toEqual({
      calendar: "calendar",
      homework: "homework",
      hash: "a".repeat(64),
      updatedAt: "2026-08-10T09:00:00.000Z",
    });
    await removeDebugOutput("child");
    expect((await readdir(root)).includes("child_llm_debug.md")).toBe(false);
  });

  test("prevents overlapping runs and releases the lock", async () => {
    const release = await acquireRunLock();
    await expect(acquireRunLock()).rejects.toThrow("Another Wilma integration");
    await release();
    const releaseAgain = await acquireRunLock();
    await releaseAgain();
  });

  test("cleans generated files for a student removed from config", async () => {
    await commitStudentOutput("removed", {
      calendar: "calendar",
      homework: "homework",
      hash: "b".repeat(64),
      updatedAt: "2026-08-10T09:00:00.000Z",
    });
    await writeMarkdown("unrelated.md", "keep");

    await removeStudentState("removed");

    const names = await readdir(root);
    expect(names.some((name) => name.startsWith("removed"))).toBe(false);
    expect(names).toContain("unrelated.md");
    await expect(removeStudentState("../../escape")).rejects.toThrow(
      "Invalid student id",
    );
  });
});
