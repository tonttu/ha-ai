import type { HomeworkWithDeadline } from "./types";

const CALENDAR_DELIMITER = "---CALENDAR---";
const END_DELIMITER = "---END---";

export function parseCalendarResponse(response: string): string {
  const match = response.match(
    /^\s*---CALENDAR---[ \t]*\r?\n([\s\S]*?)\r?\n---END---\s*$/,
  );
  if (!match) {
    throw new Error(
      `LLM response did not match the required ${CALENDAR_DELIMITER} … ${END_DELIMITER} format`,
    );
  }

  const calendar = match[1]?.trim() ?? "";
  if (!calendar) throw new Error("LLM returned an empty calendar document");
  if (
    calendar.includes(CALENDAR_DELIMITER) ||
    calendar.includes(END_DELIMITER)
  ) {
    throw new Error("LLM calendar contained an unexpected nested delimiter");
  }
  return calendar;
}

// Render structured homework directly instead of asking the model to reproduce it.
export function renderHomeworkMarkdown(
  homework: HomeworkWithDeadline[],
): string {
  if (homework.length === 0) return "";

  return homework
    .map((entry) => {
      if (!entry.deadlineWeekday) {
        throw new Error(`Homework has no deadline weekday: ${entry.subject}`);
      }
      const weekday = escapeInlineMarkdown(entry.deadlineWeekday);
      const subject = escapeInlineMarkdown(entry.subject);
      const description = escapeInlineMarkdown(entry.description);
      return `*${weekday}* - **${subject}:** ${description}`;
    })
    .join("\n");
}

function escapeInlineMarkdown(value: string): string {
  return value
    .replace(/\s+/g, " ")
    .trim()
    .replace(/([\\`*_[\]<>|])/g, "\\$1");
}
