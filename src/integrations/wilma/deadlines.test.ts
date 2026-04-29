import { describe, expect, test } from "bun:test";

import {
  getRelevantHomeworkForDisplay,
  getTodayAndTomorrowHomework,
} from "./deadlines";
import type { HomeworkWithDeadline } from "./types";

const makeHomework = (
  overrides: Partial<HomeworkWithDeadline>,
): HomeworkWithDeadline => ({
  givenDate: "2026-04-29",
  subject: "Matematiikka",
  description: "kpl 12",
  deadline: "2026-04-30",
  deadlineWeekday: "to",
  isToday: false,
  isTomorrow: false,
  isOverdue: false,
  ...overrides,
});

describe("Wilma display homework selection", () => {
  test("splits today and tomorrow homework", () => {
    const homework = [
      makeHomework({
        subject: "Äidinkieli",
        isToday: true,
        deadlineWeekday: "ke",
      }),
      makeHomework({
        subject: "Englanti",
        isTomorrow: true,
        deadlineWeekday: "to",
      }),
      makeHomework({
        subject: "Historia",
        deadline: "2026-05-05",
        deadlineWeekday: "ti",
      }),
    ];

    const { today, tomorrow } = getTodayAndTomorrowHomework(homework);

    expect(today.map((entry) => entry.subject)).toEqual(["Äidinkieli"]);
    expect(tomorrow.map((entry) => entry.subject)).toEqual(["Englanti"]);
  });

  test("keeps only homework relevant for the display", () => {
    const homework = [
      makeHomework({
        subject: "Äidinkieli",
        isToday: true,
        deadlineWeekday: "ke",
      }),
      makeHomework({
        subject: "Englanti",
        isTomorrow: true,
        deadlineWeekday: "to",
      }),
      makeHomework({
        subject: "Historia",
        deadline: "2026-05-05",
        deadlineWeekday: "ti",
      }),
    ];

    expect(
      getRelevantHomeworkForDisplay(homework).map((entry) => entry.subject),
    ).toEqual(["Äidinkieli", "Englanti"]);
  });
});
