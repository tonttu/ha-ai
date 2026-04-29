// Wilma CLI fetcher. Calls the wilma-cli tool and returns parsed JSON data.
// Messages are fetched individually (list -> read) and cached locally.

import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type {
  WilmaMessageEntry,
  WilmaMessageForLlm,
  WilmaMessageListEntry,
  WilmaScheduleEntry,
  WilmaStudentData,
} from "./types";

const WILMA_CLI = process.env.WILMA_CLI_PATH || "bunx --bun wilmai";
const DATA_DIR = process.env.DATA_DIR || "./data/wilma";
const MESSAGE_CACHE_DIR = join(DATA_DIR, "message_cache");

/** How many days back to fetch messages (older ones are ignored) */
const MESSAGE_MAX_AGE_DAYS = 21;

// -- CLI execution --

/** Format a Date to 'YYYY-MM-DD' string in Finnish timezone */
function formatDate(date: Date): string {
  return date.toLocaleDateString("sv-SE", { timeZone: "Europe/Helsinki" });
}

/** Add days to a Date */
function addDays(date: Date, days: number): Date {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}

/** Run a wilma CLI command and return parsed JSON output */
async function runWilmaCommand(args: string[]): Promise<unknown> {
  const cliParts = WILMA_CLI.split(" ");
  const fullArgs = [...cliParts, ...args, "--json"];

  const proc = Bun.spawn(fullArgs, {
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env },
  });

  const exitCode = await proc.exited;

  if (exitCode !== 0) {
    const stderr = (await new Response(proc.stderr).text()).trim();
    console.error("wilma CLI failed", {
      args,
      exitCode,
      stderr,
    });
    throw new Error(`wilma CLI error (exit ${exitCode}): ${stderr}`);
  }

  const stdout = (await new Response(proc.stdout).text()).trim();
  if (!stdout) {
    console.warn("wilma CLI returned empty output", { args });
    return [];
  }

  try {
    return JSON.parse(stdout);
  } catch (err) {
    console.error("Failed to parse wilma CLI JSON output", {
      args,
      stdout: stdout.substring(0, 200),
      error: String(err),
    });
    throw new Error(`Failed to parse wilma CLI output: ${err}`);
  }
}

// -- Message fetching with caching --

/** Ensure message cache directory exists */
async function ensureCacheDir(studentId: string): Promise<string> {
  const dir = join(MESSAGE_CACHE_DIR, studentId);
  await mkdir(dir, { recursive: true });
  return dir;
}

/** Read a cached message, returns null if not cached */
async function readCachedMessage(
  studentId: string,
  wilmaId: number,
): Promise<WilmaMessageEntry | null> {
  const filepath = join(MESSAGE_CACHE_DIR, studentId, `${wilmaId}.json`);
  const file = Bun.file(filepath);

  if (!(await file.exists())) return null;

  try {
    const content = await file.text();
    return JSON.parse(content) as WilmaMessageEntry;
  } catch {
    return null;
  }
}

/** Cache a message to disk */
async function cacheMessage(
  studentId: string,
  message: WilmaMessageEntry,
): Promise<void> {
  const dir = await ensureCacheDir(studentId);
  const filepath = join(dir, `${message.wilmaId}.json`);
  await Bun.write(filepath, JSON.stringify(message, null, 2));
}

/** Check if a message is too old to be relevant */
function isMessageTooOld(sentAt: string, maxAgeDays: number): boolean {
  const sent = new Date(sentAt);
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - maxAgeDays);
  return sent < cutoff;
}

/**
 * Fetch messages for a student:
 * 1. List all messages
 * 2. Filter out old ones
 * 3. Read each new message (or use cache)
 * 4. Return trimmed data for LLM
 */
async function fetchMessages(studentId: string): Promise<WilmaMessageForLlm[]> {
  // List messages
  let messageList: WilmaMessageListEntry[];
  try {
    const raw = await runWilmaCommand([
      "messages",
      "list",
      "--student",
      studentId,
    ]);
    messageList = Array.isArray(raw) ? raw : [];
  } catch (err) {
    console.warn("Failed to list messages", {
      student: studentId,
      error: String(err),
    });
    return [];
  }

  // Filter out old messages
  const recentMessages = messageList.filter(
    (m) => !isMessageTooOld(m.sentAt, MESSAGE_MAX_AGE_DAYS),
  );

  // Read each message (from cache or CLI)
  const fullMessages: WilmaMessageForLlm[] = [];

  for (const msg of recentMessages) {
    // Try cache first
    const cached = await readCachedMessage(studentId, msg.wilmaId);
    if (cached) {
      fullMessages.push({
        subject: cached.subject,
        sentAt: cached.sentAt,
        senderName: cached.senderName,
        content: cached.content,
      });
      continue;
    }

    // Fetch from Wilma
    try {
      const raw = await runWilmaCommand([
        "messages",
        "read",
        String(msg.wilmaId),
        "--student",
        studentId,
      ]);
      const fullMsg = raw as WilmaMessageEntry;

      // Cache for future runs
      await cacheMessage(studentId, fullMsg);

      fullMessages.push({
        subject: fullMsg.subject,
        sentAt: fullMsg.sentAt,
        senderName: fullMsg.senderName,
        content: fullMsg.content,
      });
    } catch (err) {
      console.error("Failed to read message", {
        wilmaId: msg.wilmaId,
        subject: msg.subject,
        error: String(err),
      });
    }
  }

  return fullMessages;
}

// -- Main fetcher --

/** Fetch all school data for a single student */
export async function fetchStudentData(
  studentId: string,
): Promise<WilmaStudentData> {
  const data: WilmaStudentData = {
    schedule: [],
    exams: [],
    homework: [],
    messages: [],
    news: [],
    summary: null,
  };

  // Fetch each data type sequentially to avoid CLI concurrent login issues
  // Fetch a range of schedule days: 7 days in the past to 14 days in the future
  // We do this day-by-day because wilma-cli --date only returns a single day.
  try {
    const now = new Date();
    const allLessons: WilmaScheduleEntry[] = [];
    const seenLessonKeys = new Set<string>();

    // Range: -7 to +14 days
    for (let i = -7; i <= 14; i++) {
      const d = addDays(now, i);
      // Skip weekends to save calls
      if (d.getDay() === 0 || d.getDay() === 6) continue;

      const dateStr = formatDate(d);
      const scheduleResult = await runWilmaCommand([
        "schedule",
        "list",
        "--date",
        dateStr,
        "--student",
        studentId,
      ]);

      const lessons = Array.isArray(scheduleResult)
        ? scheduleResult
        : scheduleResult &&
            typeof scheduleResult === "object" &&
            "lessons" in scheduleResult &&
            Array.isArray(scheduleResult.lessons)
          ? scheduleResult.lessons
          : [];

      for (const lesson of lessons) {
        const key = `${lesson.date}-${lesson.start}-${lesson.subjectCode}`;
        if (!seenLessonKeys.has(key)) {
          allLessons.push(lesson);
          seenLessonKeys.add(key);
        }
      }
    }
    data.schedule = allLessons;
  } catch (err) {
    console.warn("Failed to fetch schedule range", {
      student: studentId,
      error: String(err),
    });
  }

  try {
    const examsResult = await runWilmaCommand([
      "exams",
      "list",
      "--student",
      studentId,
    ]);
    data.exams = Array.isArray(examsResult) ? examsResult : [];
  } catch (err) {
    console.warn("Failed to fetch exams", {
      student: studentId,
      error: String(err),
    });
  }

  try {
    const homeworkResult = await runWilmaCommand([
      "homework",
      "list",
      "--student",
      studentId,
    ]);
    data.homework = Array.isArray(homeworkResult) ? homeworkResult : [];
  } catch (err) {
    console.warn("Failed to fetch homework", {
      student: studentId,
      error: String(err),
    });
  }

  // Messages: list -> filter -> read (or cache)
  data.messages = await fetchMessages(studentId);

  try {
    const newsResult = await runWilmaCommand([
      "news",
      "list",
      "--student",
      studentId,
    ]);
    data.news = Array.isArray(newsResult) ? newsResult : [];
  } catch (err) {
    console.warn("Failed to fetch news", {
      student: studentId,
      error: String(err),
    });
  }

  try {
    data.summary = await runWilmaCommand(["summary", "--student", studentId]);
  } catch (err) {
    console.warn("Failed to fetch summary", {
      student: studentId,
      error: String(err),
    });
  }

  return data;
}

/** Compute a hash of the raw Wilma data for change detection */
export function hashStudentData(data: WilmaStudentData): string {
  const serialized = JSON.stringify({
    schedule: data.schedule,
    exams: data.exams,
    homework: data.homework,
    messages: data.messages,
    news: data.news,
  });
  const hasher = new Bun.CryptoHasher("sha256");
  hasher.update(serialized);
  return hasher.digest("hex");
}
