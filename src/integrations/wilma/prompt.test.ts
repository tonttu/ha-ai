import { describe, expect, test } from "bun:test";
import { buildSystemPrompt, buildUserContent, hashPromptData } from "./prompt";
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
      { id: "student", name: "Oppilas" },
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

  test("includes school context and changes the final prompt hash with it", () => {
    const data: WilmaStudentData = {
      schedule: [],
      exams: [],
      homework: [],
      news: [],
      messages: [],
    };
    const now = new Date("2026-08-08T12:00:00+03:00");
    const generation = {
      provider: "openai" as const,
      model: "gpt-5.6-luna",
    };

    const fifthGradeContent = buildUserContent(
      {
        id: "student",
        name: "Oppilas",
        school_context: { grade: "5", groups: ["5A"] },
      },
      data,
      [],
      [],
      "",
      now,
    );
    const sixthGradeContent = buildUserContent(
      {
        id: "student",
        name: "Oppilas",
        school_context: { grade: "6", groups: ["6A"] },
      },
      data,
      [],
      [],
      "",
      now,
    );

    expect(fifthGradeContent).toContain('"grade": "5"');
    expect(fifthGradeContent).toContain('"5A"');
    expect(
      hashPromptData(buildSystemPrompt(), fifthGradeContent, generation),
    ).not.toBe(
      hashPromptData(buildSystemPrompt(), sixthGradeContent, generation),
    );
  });

  test("defines conservative audience filtering in the system prompt", () => {
    const systemPrompt = buildSystemPrompt();

    expect(systemPrompt).toContain(
      "yksiselitteisesti suunnattu toiselle vuosiluokalle tai ryhmälle",
    );
    expect(systemPrompt).toContain(
      "Jos kohderyhmä ei käy lähteestä selvästi ilmi, säilytä sisältö",
    );
    expect(systemPrompt).toContain(
      "Lukujärjestys, kokeet ja läksyt ovat jo lapsikohtaisia",
    );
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
