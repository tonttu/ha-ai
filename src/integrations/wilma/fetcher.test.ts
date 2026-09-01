import { describe, expect, test } from "bun:test";
import { parseWorkerResult, WilmaFetchError } from "./fetcher";

const emptyData = {
  schedule: [],
  exams: [],
  homework: [],
  messages: [],
  news: [],
};

describe("Wilma worker boundary", () => {
  test("rejects malformed or incomplete worker output", () => {
    expect(
      parseWorkerResult(JSON.stringify({ ok: true, data: emptyData })),
    ).toEqual(emptyData);
    expect(() => parseWorkerResult("not-json")).toThrow("invalid JSON");
    expect(() =>
      parseWorkerResult(
        JSON.stringify({ ok: true, data: { ...emptyData, schedule: [{}] } }),
      ),
    ).toThrow();
  });

  test("accepts exams and homework with missing Wilma course names", () => {
    const data = {
      ...emptyData,
      exams: [
        {
          examId: 1,
          date: "2026-09-02",
          name: "Chapter 1",
          subject: "",
          subjectCode: "",
          topic: null,
          teacher: "Teacher",
          teacherCode: "T",
        },
      ],
      homework: [
        {
          date: "2026-09-01",
          subject: "",
          subjectCode: "",
          homework: "Read chapter 1",
          teacher: "Teacher",
          teacherCode: "T",
        },
      ],
    };

    expect(parseWorkerResult(JSON.stringify({ ok: true, data }))).toEqual(data);
  });

  test("throws a typed error carrying partial data for incomplete sources", () => {
    try {
      parseWorkerResult(
        JSON.stringify({
          ok: false,
          data: emptyData,
          issues: [{ source: "news", error: "unavailable" }],
        }),
      );
      throw new Error("Expected parsing to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(WilmaFetchError);
      expect((error as WilmaFetchError).issues).toEqual([
        { source: "news", error: "unavailable" },
      ]);
      expect((error as WilmaFetchError).partialData).toEqual(emptyData);
    }
  });
});
