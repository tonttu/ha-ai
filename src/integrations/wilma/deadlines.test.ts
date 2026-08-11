import { describe, expect, test } from "bun:test";

import {
  calculateDeadlines,
  getRelevantHomeworkForDisplay,
  getTodayAndTomorrowHomework,
} from "./deadlines";
import type { HomeworkWithDeadline } from "./types";

const makeHomework = (
  overrides: Partial<HomeworkWithDeadline>,
): HomeworkWithDeadline => ({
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
  test("calculates the next matching lesson and Helsinki cutoff", () => {
    const source = [
      {
        date: "2026-04-28",
        subject: "Matematiikka",
        subjectCode: "ma1",
        homework: "kpl 12",
        teacher: "Teacher",
        teacherCode: "T",
      },
    ];
    const schedule = [
      {
        date: "2026-04-29",
        dayOfWeek: 3,
        start: "08:00",
        end: "08:45",
        subject: "Matematiikka (syventävä)",
        subjectCode: "ma2",
        teacher: "Teacher",
        teacherCode: "T",
        groupId: 1,
      },
    ];

    const beforeCutoff = calculateDeadlines(
      source,
      schedule,
      new Date("2026-04-29T05:00:00.000Z"),
    );
    const afterCutoff = calculateDeadlines(
      source,
      schedule,
      new Date("2026-04-29T07:30:00.000Z"),
    );

    expect(beforeCutoff[0]).toMatchObject({
      subject: "Matematiikka",
      deadline: "2026-04-29",
      deadlineWeekday: "ke",
      isToday: true,
    });
    expect(afterCutoff[0]?.isToday).toBe(false);
  });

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
