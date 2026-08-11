import { describe, expect, test } from "bun:test";
import { processStudents } from "./index";

describe("Wilma student orchestration", () => {
  test("continues after a failure and reports every failed student", async () => {
    const visited: string[] = [];
    const students = [
      { id: "one", name: "One" },
      { id: "two", name: "Two" },
      { id: "three", name: "Three" },
    ];
    const failures = await processStudents(students, async (student) => {
      visited.push(student.id);
      if (student.id !== "two") throw new Error(`failed ${student.id}`);
    });

    expect(visited).toEqual(["one", "two", "three"]);
    expect(failures.map((failure) => failure.student.id)).toEqual([
      "one",
      "three",
    ]);
  });
});
