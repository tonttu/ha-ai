import type { Subprocess } from "bun";
import { z } from "zod";
import type { StudentConfig, WilmaStudentData } from "./types";

const DEFAULT_FETCH_TIMEOUT_MS = 120_000;
const TrimmedStringSchema = z.string().trim();
const NonEmptyStringSchema = TrimmedStringSchema.min(1);
const IsoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00Z`);
    return (
      !Number.isNaN(parsed.getTime()) &&
      parsed.toISOString().slice(0, 10) === value
    );
  }, "Invalid calendar date");

const WilmaScheduleEntrySchema = z.object({
  date: IsoDateSchema,
  dayOfWeek: z.number().int(),
  start: NonEmptyStringSchema,
  end: NonEmptyStringSchema,
  subject: NonEmptyStringSchema,
  subjectCode: z.string(),
  teacher: z.string(),
  teacherCode: z.string(),
  groupId: z.number().int().nonnegative(),
});

const WilmaExamEntrySchema = z.object({
  examId: z.number().int().positive(),
  date: IsoDateSchema,
  name: NonEmptyStringSchema,
  // Wilma can omit CourseName while still returning a valid exam.
  subject: TrimmedStringSchema,
  subjectCode: z.string(),
  topic: z.string().nullable(),
  teacher: z.string(),
  teacherCode: z.string(),
});

const WilmaHomeworkEntrySchema = z.object({
  date: IsoDateSchema,
  // Wilma can omit CourseName while still returning valid homework.
  subject: TrimmedStringSchema,
  subjectCode: z.string(),
  homework: NonEmptyStringSchema,
  teacher: z.string(),
  teacherCode: z.string(),
});

const WilmaMessageSchema = z.object({
  wilmaId: z.number().int().positive(),
  subject: NonEmptyStringSchema,
  sentAt: z.string().datetime(),
  senderName: z.string().nullable().optional(),
  content: z.string().nullable().optional(),
});

const WilmaNewsSchema = z.object({
  wilmaId: z.number().int().positive(),
  title: NonEmptyStringSchema,
  subtitle: z.string().nullable().optional(),
  author: z.string().nullable().optional(),
  published: z.string().datetime().nullable().optional(),
  content: z.string().nullable().optional(),
  fetchedAt: z.string().datetime(),
});

const WilmaStudentDataSchema = z.object({
  schedule: z.array(WilmaScheduleEntrySchema),
  exams: z.array(WilmaExamEntrySchema),
  homework: z.array(WilmaHomeworkEntrySchema),
  messages: z.array(WilmaMessageSchema),
  news: z.array(WilmaNewsSchema),
});

const WorkerResultSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), data: WilmaStudentDataSchema }),
  z.object({
    ok: z.literal(false),
    data: WilmaStudentDataSchema,
    issues: z.array(
      z.object({
        source: z.string(),
        error: z.string(),
      }),
    ),
  }),
]);

export interface WilmaFetchIssue {
  source: string;
  error: string;
}

export class WilmaFetchError extends Error {
  constructor(
    readonly issues: WilmaFetchIssue[],
    readonly partialData?: WilmaStudentData,
  ) {
    super(
      `Wilma fetch was incomplete: ${issues
        .map((issue) => `${issue.source}: ${issue.error}`)
        .join("; ")}`,
    );
    this.name = "WilmaFetchError";
  }
}

function fetchTimeoutMs(): number {
  const value = Number(process.env.WILMA_FETCH_TIMEOUT_MS);
  return Number.isInteger(value) && value >= 1_000
    ? value
    : DEFAULT_FETCH_TIMEOUT_MS;
}

// The upstream client has no AbortSignal, so a worker process provides the hard
// timeout.
export async function fetchStudentData(
  student: StudentConfig,
  cacheRetentionDays: number,
  dryRun = false,
): Promise<WilmaStudentData> {
  const workerPath = new URL("./wilma-worker.ts", import.meta.url).pathname;
  const command = [
    process.execPath,
    "run",
    workerPath,
    "--student-id",
    student.id,
    "--wilma-student",
    student.wilma_student ?? student.id,
    "--retention-days",
    String(cacheRetentionDays),
  ];
  if (dryRun) command.push("--no-cache");

  const proc = Bun.spawn(command, {
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env },
  });
  const stdoutPromise = new Response(proc.stdout).text();
  const stderrPromise = new Response(proc.stderr).text();
  const timeout = fetchTimeoutMs();

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const exitCode = await Promise.race([
      proc.exited,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          terminate(proc);
          reject(new Error(`Wilma fetch timed out after ${timeout} ms`));
        }, timeout);
      }),
    ]);
    const [stdout, stderr] = await Promise.all([stdoutPromise, stderrPromise]);

    if (exitCode !== 0) {
      throw new Error(
        `Wilma worker exited with ${exitCode}: ${stderr.trim() || "no error output"}`,
      );
    }
    if (stderr.trim()) {
      console.warn("Wilma worker diagnostics", {
        student: student.id,
        stderr: stderr.trim(),
      });
    }

    return parseWorkerResult(stdout);
  } catch (error) {
    terminate(proc);
    await Promise.allSettled([proc.exited, stdoutPromise, stderrPromise]);
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function parseWorkerResult(stdout: string): WilmaStudentData {
  let raw: unknown;
  try {
    raw = JSON.parse(stdout);
  } catch (error) {
    throw new Error("Wilma worker returned invalid JSON", { cause: error });
  }
  const result = WorkerResultSchema.parse(raw);
  if (!result.ok) throw new WilmaFetchError(result.issues, result.data);
  return result.data;
}

function terminate(proc: Subprocess): void {
  try {
    proc.kill("SIGKILL");
  } catch {
    // The process may have exited between the timer and this callback.
  }
}
