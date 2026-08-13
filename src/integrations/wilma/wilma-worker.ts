import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  type Message,
  type NewsItem,
  type OverviewData,
  type StudentInfo,
  WilmaClient,
  type WilmaProfile,
} from "@wilm-ai/wilma-client";
import { z } from "zod";
import {
  ensurePrivateDirectory,
  pruneOldFiles,
  readPrivateFile,
  resolveBelow,
  writePrivateFile,
} from "../../lib/private-files";
import type {
  WilmaMessageForLlm,
  WilmaNewsEntry,
  WilmaStudentData,
} from "./types";

const SALT = "wilmai::";
const MAX_DETAIL_CONCURRENCY = 4;

const StoredConfigSchema = z.object({
  profiles: z.array(
    z.object({
      id: z.string(),
      tenantUrl: z.string().url(),
      username: z.string().min(1),
      passwordObfuscated: z.string().min(1),
      totpSecretObfuscated: z.string().optional(),
      students: z
        .array(
          z.object({
            studentNumber: z.string(),
            name: z.string(),
          }),
        )
        .optional(),
      lastStudentNumber: z.string().nullable().optional(),
    }),
  ),
  lastProfileId: z.string().optional(),
});

const MessageCacheSchema = z.object({
  wilmaId: z.number().int().positive(),
  subject: z.string(),
  sentAt: z.string().datetime(),
  senderName: z.string().nullable().optional(),
  content: z.string().nullable().optional(),
});

const NewsCacheSchema = z.object({
  wilmaId: z.number().int().positive(),
  title: z.string(),
  subtitle: z.string().nullable().optional(),
  author: z.string().nullable().optional(),
  published: z.string().datetime().nullable().optional(),
  content: z.string().nullable().optional(),
  fetchedAt: z.string().datetime(),
});

export interface WilmaWorkerOptions {
  studentId: string;
  wilmaStudent: string;
  retentionDays: number;
  now?: Date;
  connect?: (selector: string) => Promise<WilmaBackend>;
  cacheRoot?: string;
  cacheEnabled?: boolean;
}

export interface WilmaBackend {
  getOverview(): Promise<OverviewData>;
  listMessages(): Promise<Message[]>;
  getMessage(id: number): Promise<Message>;
  listNews(): Promise<NewsItem[]>;
  getNews(id: number): Promise<NewsItem>;
}

export interface WilmaWorkerResult {
  ok: boolean;
  data: WilmaStudentData;
  issues?: Array<{ source: string; error: string }>;
}

// Fetch the source groups independently so one failure does not hide the rest.
export async function fetchWilmaData(
  options: WilmaWorkerOptions,
): Promise<WilmaWorkerResult> {
  const now = options.now ?? new Date();
  const dataDir = process.env.DATA_DIR || "./data/wilma";
  const cacheRoot = options.cacheRoot ?? join(dataDir, "source_cache");
  const backend = await (options.connect ?? connectStoredProfile)(
    options.wilmaStudent,
  );
  const cacheEnabled = options.cacheEnabled ?? true;
  if (cacheEnabled) await ensurePrivateDirectory(cacheRoot);
  const issues: Array<{ source: string; error: string }> = [];
  const data: WilmaStudentData = {
    schedule: [],
    exams: [],
    homework: [],
    messages: [],
    news: [],
  };

  const [overviewResult, messagesResult, newsResult] = await Promise.allSettled(
    [backend.getOverview(), backend.listMessages(), backend.listNews()],
  );

  if (overviewResult.status === "fulfilled") {
    assignOverview(data, overviewResult.value);
  } else {
    for (const source of ["schedule", "exams", "homework"]) {
      issues.push({ source, error: String(overviewResult.reason) });
    }
  }

  if (messagesResult.status === "fulfilled") {
    data.messages = await fetchMessageDetails(
      backend,
      messagesResult.value,
      options,
      cacheRoot,
      now,
      issues,
    );
  } else {
    issues.push({ source: "messages", error: String(messagesResult.reason) });
  }

  if (newsResult.status === "fulfilled") {
    data.news = await fetchNewsDetails(
      backend,
      newsResult.value,
      options,
      cacheRoot,
      now,
      issues,
    );
  } else {
    issues.push({ source: "news", error: String(newsResult.reason) });
  }

  if (cacheEnabled) {
    await pruneOldFiles(cacheRoot, options.retentionDays, now).catch(
      (error) => {
        console.error(`Failed to prune Wilma source cache: ${String(error)}`);
      },
    );
  }
  if (cacheEnabled && !options.cacheRoot) {
    await pruneOldFiles(
      join(dataDir, "message_cache"),
      options.retentionDays,
      now,
    ).catch((error) => {
      console.error(
        `Failed to prune legacy Wilma message cache: ${String(error)}`,
      );
    });
  }

  return issues.length ? { ok: false, data, issues } : { ok: true, data };
}

function assignOverview(data: WilmaStudentData, overview: OverviewData): void {
  data.schedule = overview.schedule.map((entry) => ({ ...entry }));
  data.exams = overview.upcomingExams.map((entry) => ({ ...entry }));
  data.homework = overview.homework.map((entry) => ({ ...entry }));
}

async function fetchMessageDetails(
  backend: WilmaBackend,
  messages: Message[],
  options: WilmaWorkerOptions,
  cacheRoot: string,
  now: Date,
  issues: Array<{ source: string; error: string }>,
): Promise<WilmaMessageForLlm[]> {
  const recent = messages.filter((message) =>
    isRecent(message.sentAt, options.retentionDays, now),
  );
  const results = await mapWithConcurrency(
    recent,
    MAX_DETAIL_CONCURRENCY,
    async (message): Promise<WilmaMessageForLlm | null> => {
      const cached =
        options.cacheEnabled !== false
          ? await readCache(
              cacheRoot,
              options.studentId,
              "messages",
              message.wilmaId,
              MessageCacheSchema,
            )
          : null;
      if (
        cached &&
        cached.subject === message.subject &&
        cached.sentAt === message.sentAt.toISOString()
      ) {
        return cached;
      }

      try {
        const full = normalizeMessage(
          await backend.getMessage(message.wilmaId),
        );
        if (options.cacheEnabled !== false) {
          await writeCache(
            cacheRoot,
            options.studentId,
            "messages",
            message.wilmaId,
            full,
          );
        }
        return full;
      } catch (error) {
        issues.push({
          source: `message:${message.wilmaId}`,
          error: String(error),
        });
        return null;
      }
    },
  );
  return results.filter((message): message is WilmaMessageForLlm => !!message);
}

async function fetchNewsDetails(
  backend: WilmaBackend,
  news: NewsItem[],
  options: WilmaWorkerOptions,
  cacheRoot: string,
  now: Date,
  issues: Array<{ source: string; error: string }>,
): Promise<WilmaNewsEntry[]> {
  const recent = news.filter(
    (item) =>
      !item.published || isRecent(item.published, options.retentionDays, now),
  );
  const results = await mapWithConcurrency(
    recent,
    MAX_DETAIL_CONCURRENCY,
    async (item): Promise<WilmaNewsEntry | null> => {
      const cached =
        options.cacheEnabled !== false
          ? await readCache(
              cacheRoot,
              options.studentId,
              "news",
              item.wilmaId,
              NewsCacheSchema,
            )
          : null;
      if (
        cached &&
        cached.title === item.title &&
        cached.published === (item.published?.toISOString() ?? null)
      ) {
        return cached;
      }

      try {
        const full = normalizeNews(await backend.getNews(item.wilmaId));
        if (options.cacheEnabled !== false) {
          await writeCache(
            cacheRoot,
            options.studentId,
            "news",
            item.wilmaId,
            full,
          );
        }
        return full;
      } catch (error) {
        issues.push({ source: `news:${item.wilmaId}`, error: String(error) });
        return null;
      }
    },
  );
  return results.filter((item): item is WilmaNewsEntry => !!item);
}

function normalizeMessage(message: Message): WilmaMessageForLlm {
  return MessageCacheSchema.parse({
    wilmaId: message.wilmaId,
    subject: message.subject,
    sentAt: message.sentAt.toISOString(),
    senderName: message.senderName ?? null,
    content: message.content ?? null,
  });
}

function normalizeNews(item: NewsItem): WilmaNewsEntry {
  return NewsCacheSchema.parse({
    wilmaId: item.wilmaId,
    title: item.title,
    subtitle: item.subtitle ?? null,
    author: item.author ?? null,
    published: item.published?.toISOString() ?? null,
    content: item.content ?? null,
    fetchedAt: item.fetchedAt.toISOString(),
  });
}

function isRecent(value: Date, retentionDays: number, now: Date): boolean {
  if (Number.isNaN(value.getTime())) {
    throw new Error(`Wilma returned an invalid timestamp: ${String(value)}`);
  }
  return value.getTime() >= now.getTime() - retentionDays * 86_400_000;
}

async function readCache<T extends z.ZodType>(
  cacheRoot: string,
  studentId: string,
  group: string,
  id: number,
  schema: T,
): Promise<z.infer<T> | null> {
  const path = cachePath(cacheRoot, studentId, group, id);
  try {
    await ensurePrivateDirectory(dirname(path));
    return schema.parse(JSON.parse(await readPrivateFile(path)));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    if (error instanceof SyntaxError || error instanceof z.ZodError)
      return null;
    throw error;
  }
}

async function writeCache(
  cacheRoot: string,
  studentId: string,
  group: string,
  id: number,
  value: unknown,
): Promise<void> {
  const path = cachePath(cacheRoot, studentId, group, id);
  await ensurePrivateDirectory(dirname(path));
  await writePrivateFile(path, JSON.stringify(value));
}

function cachePath(
  cacheRoot: string,
  studentId: string,
  group: string,
  id: number,
): string {
  return resolveBelow(cacheRoot, studentId, group, `${id}.json`);
}

async function connectStoredProfile(selector: string): Promise<WilmaBackend> {
  const configPath =
    process.env.WILMAI_CONFIG_PATH ||
    join(
      process.env.XDG_CONFIG_HOME || join(homedir(), ".config"),
      "wilmai",
      "config.json",
    );
  const config = StoredConfigSchema.parse(
    JSON.parse(await readFile(resolve(configPath), "utf8")),
  );
  const stored = config.profiles.find(
    (profile) => profile.id === config.lastProfileId,
  );
  if (!stored) {
    throw new Error("No active Wilma profile; run the interactive login first");
  }
  const password = revealSecret(stored.passwordObfuscated);
  const totpSecret = stored.totpSecretObfuscated
    ? revealSecret(stored.totpSecretObfuscated)
    : null;
  const baseProfile: WilmaProfile = {
    baseUrl: stored.tenantUrl,
    username: stored.username,
    password,
  };
  const mfa = totpSecret
    ? async () => generateTotp(parseTotpSecret(totpSecret))
    : undefined;

  let students: StudentInfo[] =
    stored.students?.map((student) => ({
      ...student,
      href: `/!${student.studentNumber}/`,
    })) ?? [];
  let selected = resolveStudent(students, selector);
  if (!selected) {
    students = await WilmaClient.listStudents(baseProfile, mfa);
    selected = resolveStudent(students, selector);
  }
  if (!selected) {
    throw new Error(
      `No Wilma student uniquely matches ${JSON.stringify(selector)}`,
    );
  }

  const client = await WilmaClient.login(
    { ...baseProfile, studentNumber: selected.studentNumber },
    mfa,
  );
  return {
    getOverview: () => client.overview.get(),
    listMessages: () => client.messages.list("inbox"),
    getMessage: (id) => client.messages.get(id),
    listNews: () => client.news.list(),
    getNews: (id) => client.news.get(id),
  };
}

function resolveStudent(
  students: StudentInfo[],
  selector: string,
): StudentInfo | null {
  const needle = selector.trim().toLocaleLowerCase("fi-FI");
  const exact = students.filter(
    (student) =>
      student.studentNumber === selector ||
      student.name.toLocaleLowerCase("fi-FI") === needle,
  );
  if (exact.length === 1) return exact[0] ?? null;

  const partial = students.filter((student) =>
    student.name.toLocaleLowerCase("fi-FI").includes(needle),
  );
  return partial.length === 1 ? (partial[0] ?? null) : null;
}

function revealSecret(encoded: string): string {
  const decoded = Buffer.from(encoded, "base64").toString("utf8");
  if (!decoded.startsWith(SALT) || decoded.length === SALT.length) {
    throw new Error("Stored Wilma secret could not be decoded");
  }
  return decoded.slice(SALT.length);
}

function parseTotpSecret(raw: string): string {
  if (raw.startsWith("otpauth://")) {
    const secret = new URL(raw).searchParams.get("secret");
    if (!secret) throw new Error("TOTP URI has no secret parameter");
    return secret;
  }
  return raw.replace(/[\s-]/g, "");
}

function generateTotp(secret: string): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const clean = secret.replace(/[\s=-]+/g, "").toUpperCase();
  let bits = "";
  for (const character of clean) {
    const value = alphabet.indexOf(character);
    if (value < 0) throw new Error("Invalid base32 TOTP secret");
    bits += value.toString(2).padStart(5, "0");
  }
  const bytes = new Uint8Array(Math.floor(bits.length / 8));
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(bits.slice(index * 8, index * 8 + 8), 2);
  }
  const counter = Math.floor(Date.now() / 1000 / 30);
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeUInt32BE(Math.floor(counter / 0x1_0000_0000), 0);
  counterBuffer.writeUInt32BE(counter >>> 0, 4);
  const digest = createHmac("sha1", Buffer.from(bytes))
    .update(counterBuffer)
    .digest();
  const offset = (digest.at(-1) ?? 0) & 0x0f;
  const code = digest.readUInt32BE(offset) & 0x7fff_ffff;
  return (code % 1_000_000).toString().padStart(6, "0");
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  mapper: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function worker(): Promise<void> {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      const item = items[index];
      if (item !== undefined) results[index] = await mapper(item);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, () => worker()),
  );
  return results;
}

function readArgument(name: string): string {
  const index = process.argv.indexOf(name);
  const value = index >= 0 ? process.argv[index + 1] : undefined;
  if (!value) throw new Error(`Missing worker argument ${name}`);
  return value;
}

async function main(): Promise<void> {
  const retentionDays = Number(readArgument("--retention-days"));
  if (!Number.isInteger(retentionDays) || retentionDays < 1) {
    throw new Error("Invalid --retention-days value");
  }
  const result = await fetchWilmaData({
    studentId: readArgument("--student-id"),
    wilmaStudent: readArgument("--wilma-student"),
    retentionDays,
    cacheEnabled: !process.argv.includes("--no-cache"),
  });
  process.stdout.write(JSON.stringify(result));
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(String(error));
    process.exitCode = 1;
  });
}
