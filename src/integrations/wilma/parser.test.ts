import { describe, expect, test } from "bun:test";
import { parseCalendarResponse, renderHomeworkMarkdown } from "./parser";

describe("Wilma output parsing", () => {
  test("accepts only the exact, ordered calendar contract", () => {
    expect(
      parseCalendarResponse(
        "---CALENDAR---\n### Vko 33\n| Päivä | Ohjelma |\n---END---",
      ),
    ).toBe("### Vko 33\n| Päivä | Ohjelma |");

    for (const invalid of [
      "",
      "### Vko 33",
      "---END---\ntext\n---CALENDAR---",
      "---CALENDAR---\n\n---END---",
      "prefix\n---CALENDAR---\ntext\n---END---",
      "---CALENDAR---\ntext\n---END---\nsuffix",
      "---CALENDAR---\n---CALENDAR---\n---END---",
    ]) {
      expect(() => parseCalendarResponse(invalid)).toThrow();
    }
  });

  test("renders structured homework deterministically and safely", () => {
    expect(renderHomeworkMarkdown([])).toBe("Ei läksyjä 🎉");
    expect(
      renderHomeworkMarkdown([
        {
          subject: "Matematiikka *syventävä*",
          description: "kpl 12\nja 13 | vihkoon",
          deadline: "2026-08-11",
          deadlineWeekday: "ti",
          isToday: false,
          isTomorrow: true,
          isOverdue: false,
        },
      ]),
    ).toBe("*ti* - **Matematiikka \\*syventävä\\*:** kpl 12 ja 13 \\| vihkoon");
  });
});
