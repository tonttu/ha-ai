// TypeScript types for Wilma integration

import { z } from "zod";

/** Student configuration from config.yaml */
export const StudentConfigSchema = z.object({
  id: z.string(), // 'child1' | 'child2'
  name: z.string(), // 'Child 1' | 'Child 2'
});
export type StudentConfig = z.infer<typeof StudentConfigSchema>;

/** Wilma integration configuration */
export const WilmaConfigSchema = z.object({
  students: z
    .array(StudentConfigSchema)
    .min(1, "At least one student must be defined"),
  llm: z
    .object({
      model: z.string().optional(), // Override global LLM model
    })
    .default({}),
  mqtt: z
    .object({
      topic_prefix: z.string().default("ha-ai/wilma"),
      discovery_prefix: z.string().default("homeassistant"),
    })
    .default({
      topic_prefix: "ha-ai/wilma",
      discovery_prefix: "homeassistant",
    }),
  behavior: z
    .object({
      skip_if_unchanged: z.boolean().default(true),
    })
    .default({ skip_if_unchanged: true }),
});
export type WilmaConfig = z.infer<typeof WilmaConfigSchema>;

// -- Wilma CLI output types --
// These are based on the wilma-cli --json output format.
// The exact structure may need adjustment based on actual CLI output.

export interface WilmaScheduleEntry {
  date: string; // '2026-04-28'
  start: string; // '08:30'
  end: string; // '09:15'
  subject: string; // 'Matematiikka'
  subjectCode?: string;
  teacher?: string;
  teacherCode?: string;
  room?: string;
  groupId?: number;
}

export interface WilmaExamEntry {
  date: string;
  subject: string;
  description?: string; // 'Unit 3 koe - Kpl 7, 8 ja 9'
}

export interface WilmaHomeworkEntry {
  date: string; // Date when homework was given
  subject: string;
  subjectCode?: string;
  homework: string; // 'Opettele kpl 8 sanat'
}

/** Message as returned by `wilma messages list` (no content) */
export interface WilmaMessageListEntry {
  wilmaId: number;
  subject: string;
  sentAt: string; // ISO date, e.g. '2026-04-24T12:16:00.000Z'
  folder: string;
  fetchedAt?: string;
}

/** Full message as returned by `wilma messages read <id>` */
export interface WilmaMessageEntry {
  wilmaId: number;
  subject: string;
  sentAt: string;
  senderName?: string;
  content: string; // Full message body text
}

/** Trimmed message for LLM context (only relevant fields) */
export interface WilmaMessageForLlm {
  subject: string;
  sentAt: string;
  senderName?: string;
  content: string;
}

export interface WilmaNewsEntry {
  id: number | string;
  date: string;
  title: string;
  content?: string;
}

/** All data fetched from Wilma for one student */
export interface WilmaStudentData {
  schedule: WilmaScheduleEntry[];
  exams: WilmaExamEntry[];
  homework: WilmaHomeworkEntry[];
  messages: WilmaMessageForLlm[];
  news: WilmaNewsEntry[];
  summary?: unknown;
}

// -- Processed types --

export interface HomeworkWithDeadline {
  givenDate: string;
  subject: string;
  description: string;
  deadline: string | null; // Calculated from schedule, null if unknown
  deadlineWeekday?: string; // 'ma', 'ti', etc.
  isToday: boolean;
  isTomorrow: boolean;
  isOverdue: boolean;
}

export interface ProcessedStudentOutput {
  calendar: string; // Markdown content
  homework: string; // Markdown content
}
