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
  test("accepts only validated complete worker results", () => {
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
