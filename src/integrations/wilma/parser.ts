// LLM response parser for Wilma integration
// Parses the ---HOMEWORK--- / ---CALENDAR--- delimited response

import type { ProcessedStudentOutput } from "./types";

const HOMEWORK_DELIMITER = "---HOMEWORK---";
const CALENDAR_DELIMITER = "---CALENDAR---";
const END_DELIMITER = "---END---";

/**
 * Parse LLM response into separate homework and calendar markdown documents.
 *
 * Expected format:
 * ---HOMEWORK---
 * (homework markdown)
 * ---CALENDAR---
 * (calendar markdown)
 * ---END---
 */
export function parseLlmResponse(response: string): ProcessedStudentOutput {
  const trimmed = response.trim();

  // Find delimiter positions
  const homeworkStart = trimmed.indexOf(HOMEWORK_DELIMITER);
  const calendarStart = trimmed.indexOf(CALENDAR_DELIMITER);
  const endPos = trimmed.indexOf(END_DELIMITER);

  if (homeworkStart === -1 || calendarStart === -1) {
    console.warn(
      "LLM response missing expected delimiters, attempting fallback parse",
      {
        hasHomework: homeworkStart !== -1,
        hasCalendar: calendarStart !== -1,
        responseLength: trimmed.length,
      },
    );
    return fallbackParse(trimmed);
  }

  const homework = trimmed
    .substring(homeworkStart + HOMEWORK_DELIMITER.length, calendarStart)
    .trim();

  const calendarEnd = endPos !== -1 ? endPos : trimmed.length;
  const calendar = trimmed
    .substring(calendarStart + CALENDAR_DELIMITER.length, calendarEnd)
    .trim();

  return { homework, calendar };
}

/**
 * Fallback parser when delimiters are not found.
 * Tries to split the response by common patterns.
 */
function fallbackParse(response: string): ProcessedStudentOutput {
  // Try splitting by markdown headers
  const lines = response.split("\n");
  const homeworkLines: string[] = [];
  const calendarLines: string[] = [];
  let currentSection: "unknown" | "homework" | "calendar" = "unknown";

  for (const line of lines) {
    const lower = line.toLowerCase();
    if (
      lower.includes("läksy") ||
      lower.includes("homework") ||
      lower.includes("tehtäv")
    ) {
      currentSection = "homework";
      continue;
    }
    if (
      lower.includes("kalenteri") ||
      lower.includes("calendar") ||
      lower.includes("vko") ||
      lower.match(/^###?\s+vko/i)
    ) {
      currentSection = "calendar";
    }

    if (currentSection === "homework") {
      homeworkLines.push(line);
    } else if (currentSection === "calendar") {
      calendarLines.push(line);
    }
  }

  // If we couldn't split, put everything in calendar
  if (calendarLines.length === 0 && homeworkLines.length === 0) {
    console.warn("Fallback parse failed, using entire response as calendar");
    return {
      homework: "Ei läksyjä",
      calendar: response,
    };
  }

  return {
    homework: homeworkLines.join("\n").trim() || "Ei läksyjä",
    calendar: calendarLines.join("\n").trim(),
  };
}
