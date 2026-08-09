import { describe, expect, test } from "bun:test";
import { buildUserContent, hashPromptData } from "./prompt";
import type { WilmaStudentData } from "./types";

describe("Wilma final prompt", () => {
  test("uses prepared messages instead of raw message bodies", () => {
    const data: WilmaStudentData = {
      schedule: [],
      exams: [],
      homework: [],
      news: [],
      messages: [
        {
          wilmaId: 1,
          subject: "Raw",
          sentAt: "2026-08-08T09:00:00.000Z",
          content: "RAW MESSAGE BODY MUST NOT APPEAR",
        },
      ],
    };

    const content = buildUserContent(
      "Oppilas",
      data,
      [],
      [
        {
          subject: "Retki",
          sentAt: "2026-08-08T09:00:00.000Z",
          summary: "Retki tiistaina.",
          preprocessed: true,
        },
      ],
      "",
      new Date("2026-08-08T12:00:00+03:00"),
    );

    expect(content).toContain("Retki tiistaina.");
    expect(content).not.toContain("RAW MESSAGE BODY MUST NOT APPEAR");
  });

  test("includes generation identity in change detection", () => {
    const openaiHash = hashPromptData("system", "user", {
      provider: "openai",
      model: "gpt-5.6-luna",
      reasoningEffort: "medium",
    });
    const geminiHash = hashPromptData("system", "user", {
      provider: "gemini",
      model: "gemini-2.5-flash",
    });

    expect(openaiHash).not.toBe(geminiHash);
  });
});
