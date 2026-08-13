import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  HomeworkItem,
  Message,
  NewsItem,
  OverviewData,
} from "@wilm-ai/wilma-client";
import { fetchWilmaData, type WilmaBackend } from "./wilma-worker";

const now = new Date("2026-08-10T09:00:00.000Z");
let cacheRoot: string;

beforeEach(async () => {
  cacheRoot = await mkdtemp(join(tmpdir(), "ha-ai-wilma-worker-"));
});

afterEach(async () => {
  await rm(cacheRoot, { recursive: true, force: true });
});

function message(id: number): Message {
  return {
    wilmaId: id,
    subject: `Message ${id}`,
    sentAt: new Date("2026-08-09T09:00:00.000Z"),
    folder: "inbox",
    senderName: "Teacher",
    content: `Full message ${id}`,
    fetchedAt: now,
  };
}

function news(id: number): NewsItem {
  return {
    wilmaId: id,
    title: `News ${id}`,
    published: new Date("2026-08-08T09:00:00.000Z"),
    content: `Full article ${id}`,
    fetchedAt: now,
  };
}

function overview(): OverviewData {
  const homework: HomeworkItem[] = Array.from({ length: 12 }, (_, index) => ({
    date: "2026-08-10",
    subject: `Subject ${index}`,
    subjectCode: `s${index}`,
    homework: `Task ${index}`,
    teacher: "Teacher",
    teacherCode: "T",
  }));
  return {
    schedule: [
      {
        date: "2026-08-11",
        dayOfWeek: 2,
        start: "08:00",
        end: "08:45",
        subject: "Mathematics",
        subjectCode: "ma",
        teacher: "Teacher",
        teacherCode: "T",
        groupId: 1,
      },
    ],
    upcomingExams: [],
    grades: [],
    homework,
    fetchedAt: now,
  };
}

function backend(overrides: Partial<WilmaBackend> = {}): WilmaBackend {
  const messages = Array.from({ length: 21 }, (_, index) => message(index + 1));
  const articles = Array.from({ length: 21 }, (_, index) => news(index + 1));
  return {
    getOverview: async () => overview(),
    listMessages: async () => messages,
    getMessage: async (id) => message(id),
    listNews: async () => articles,
    getNews: async (id) => news(id),
    ...overrides,
  };
}

describe("Wilma source worker", () => {
  test("fetches every overview item and the full message and news bodies", async () => {
    const result = await fetchWilmaData({
      studentId: "child",
      wilmaStudent: "12345",
      retentionDays: 120,
      now,
      cacheRoot,
      connect: async () => backend(),
    });

    expect(result.ok).toBe(true);
    expect(result.data.homework).toHaveLength(12);
    expect(result.data.messages).toHaveLength(21);
    expect(result.data.news).toHaveLength(21);
    expect(result.data.news[0]?.content).toBe("Full article 1");
  });

  test("reports detail and source failures instead of converting them to empty data", async () => {
    const result = await fetchWilmaData({
      studentId: "child",
      wilmaStudent: "12345",
      retentionDays: 120,
      now,
      cacheRoot,
      connect: async () =>
        backend({
          getOverview: async () => {
            throw new Error("overview unavailable");
          },
          getNews: async (id) => {
            if (id === 2) throw new Error("article unavailable");
            return news(id);
          },
        }),
    });

    expect(result.ok).toBe(false);
    expect(result.issues?.map((issue) => issue.source)).toEqual(
      expect.arrayContaining(["schedule", "exams", "homework", "news:2"]),
    );
    expect(result.data.news).toHaveLength(20);
  });

  test("invalidates a cached article when list metadata changes", async () => {
    let reads = 0;
    const firstBackend = backend({
      listNews: async () => [news(1)],
      listMessages: async () => [],
      getNews: async (id) => {
        reads += 1;
        return news(id);
      },
    });
    const options = {
      studentId: "child",
      wilmaStudent: "12345",
      retentionDays: 120,
      now,
      cacheRoot,
    };
    await fetchWilmaData({ ...options, connect: async () => firstBackend });
    await fetchWilmaData({ ...options, connect: async () => firstBackend });

    const changed = news(1);
    changed.title = "Updated news";
    await fetchWilmaData({
      ...options,
      connect: async () =>
        backend({
          listNews: async () => [changed],
          listMessages: async () => [],
          getNews: async () => {
            reads += 1;
            return { ...changed, content: "Updated article" };
          },
        }),
    });

    expect(reads).toBe(2);
  });

  test("does not read or write source caches in dry-run mode", async () => {
    const result = await fetchWilmaData({
      studentId: "child",
      wilmaStudent: "12345",
      retentionDays: 120,
      now,
      cacheRoot,
      cacheEnabled: false,
      connect: async () =>
        backend({
          listMessages: async () => [message(1)],
          listNews: async () => [news(1)],
        }),
    });

    expect(result.ok).toBe(true);
    expect(await readdir(cacheRoot)).toEqual([]);
  });
});
