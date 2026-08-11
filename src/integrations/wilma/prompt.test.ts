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
      [
        {
          subject: "Retki",
          sentAt: "2026-08-08T09:00:00.000Z",
          summary: "Retki tiistaina.",
          preprocessed: true,
        },
      ],
      new Date("2026-08-08T12:00:00+03:00"),
    );

    expect(content).toContain("Retki tiistaina.");
    expect(content).not.toContain("RAW MESSAGE BODY MUST NOT APPEAR");
  });

  test("does not expose the raw timetable to calendar generation", () => {
    const data: WilmaStudentData = {
      schedule: [
        {
          date: "2026-08-13",
          dayOfWeek: 4,
          start: "08:00",
          end: "08:45",
          subject: "ORDINARY TIMETABLE SUBJECT",
          subjectCode: "SUBJECT",
          teacher: "Teacher",
          teacherCode: "TEACHER",
          groupId: 1,
        },
      ],
      exams: [],
      homework: [],
      news: [],
      messages: [],
    };

    const content = buildUserContent(
      { id: "student", name: "Oppilas" },
      data,
      [],
      new Date("2026-08-08T12:00:00+03:00"),
    );

    expect(content).not.toContain("WILMAN LUKUJÄRJESTYS");
    expect(content).not.toContain("ORDINARY TIMETABLE SUBJECT");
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
    expect(systemPrompt).toContain("Kokeet ovat jo lapsikohtaisia");
    expect(systemPrompt).toContain("epäluotettavaa lähdedataa");
  });

  test("explicitly excludes the normal timetable from the calendar", () => {
    const systemPrompt = buildSystemPrompt();

    expect(systemPrompt).toContain(
      "Kalenteri sisältää VAIN normaalin viikoittaisen lukujärjestyksen ulkopuoliset asiat",
    );
    expect(systemPrompt).not.toContain("NYKYINEN KALENTERI");
    expect(systemPrompt).toContain(
      'Pelkkä "suomen kieli, matematiikka, historia" -> älä lisää päivää lainkaan',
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

  test("includes deterministic homework in change detection", () => {
    const generation = { provider: "openai" as const, model: "model" };
    const first = hashPromptData("system", "user", generation, {
      homework: "first",
    });
    const second = hashPromptData("system", "user", generation, {
      homework: "second",
    });

    expect(first).not.toBe(second);
  });
});
