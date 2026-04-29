// Homework deadline calculation. Determines when homework is due based on the
// next occurrence of the subject in the schedule.

import type {
  HomeworkWithDeadline,
  WilmaHomeworkEntry,
  WilmaScheduleEntry,
} from "./types";

/**
 * Calculate homework deadlines based on the schedule.
 *
 * Logic: Homework is due the next time the subject appears in the schedule
 * after the date the homework was given.
 */
export function calculateDeadlines(
  homework: WilmaHomeworkEntry[],
  schedule: WilmaScheduleEntry[],
  today: Date,
): HomeworkWithDeadline[] {
  const todayStr = formatDate(today);
  const tomorrowStr = formatDate(addDays(today, 1));

  // Build maps for dates and full names
  const subjectDates = buildSubjectDateMap(schedule);
  const subjectNames = buildSubjectNameMap(schedule);

  const results: HomeworkWithDeadline[] = homework.map((hw) => {
    const deadlineStr = findNextOccurrence(hw, subjectDates);
    const fullName = cleanSubjectName(
      findFullName(hw, subjectNames) || hw.subject,
    );

    const isTodayBase = deadlineStr === todayStr;
    const isTomorrow = deadlineStr === tomorrowStr;
    const isOverdue = deadlineStr !== null && deadlineStr < todayStr;

    // Cutoff logic: After 10:00 AM, today's homework is no longer relevant for the display
    const currentHour = today.getHours();
    const isToday = isTodayBase && currentHour < 10;

    return {
      givenDate: hw.date,
      subject: fullName,
      description: hw.homework,
      deadline: deadlineStr,
      deadlineWeekday: deadlineStr
        ? formatDateToWeekday(deadlineStr)
        : undefined,
      isToday,
      isTomorrow,
      isOverdue,
    };
  });

  // Sort by deadline (soonest first), then filter out old ones
  const relevant = results
    .filter((hw) => !hw.isOverdue)
    .sort((a, b) => {
      if (!a.deadline) return 1;
      if (!b.deadline) return -1;
      return a.deadline.localeCompare(b.deadline);
    });

  return relevant;
}

/** Get homework that is due today or tomorrow */
export function getTodayAndTomorrowHomework(
  allHomework: HomeworkWithDeadline[],
): {
  today: HomeworkWithDeadline[];
  tomorrow: HomeworkWithDeadline[];
} {
  return {
    today: allHomework.filter((hw) => hw.isToday),
    tomorrow: allHomework.filter((hw) => hw.isTomorrow),
  };
}

/** Get the homework entries that should be shown on the display */
export function getRelevantHomeworkForDisplay(
  allHomework: HomeworkWithDeadline[],
): HomeworkWithDeadline[] {
  const { today, tomorrow } = getTodayAndTomorrowHomework(allHomework);
  return [...today, ...tomorrow];
}

/** Build a map: subject name (lowercase) -> sorted list of dates */
function buildSubjectDateMap(
  schedule: WilmaScheduleEntry[],
): Map<string, string[]> {
  const map = new Map<string, string[]>();

  for (const entry of schedule) {
    const keys = [normalizeSubject(entry.subject)];
    if (entry.subjectCode) {
      keys.push(normalizeSubjectCode(entry.subjectCode));
    }

    for (const key of keys) {
      const dates = map.get(key) || [];
      if (!dates.includes(entry.date)) {
        dates.push(entry.date);
      }
      map.set(key, dates);
    }
  }

  // Sort each subject's dates
  for (const [key, dates] of map) {
    map.set(key, dates.sort());
  }

  return map;
}

/**
 * Find the next occurrence of a subject after a given date.
 * Returns the date string or null if not found.
 */
function findNextOccurrence(
  hw: WilmaHomeworkEntry,
  subjectDates: Map<string, string[]>,
): string | null {
  const keysToTry: string[] = [];

  if (hw.subjectCode) {
    keysToTry.push(normalizeSubjectCode(hw.subjectCode));
  }
  keysToTry.push(normalizeSubject(hw.subject));

  for (const key of keysToTry) {
    const dates = subjectDates.get(key);
    if (dates) {
      const nextDate = dates.find((d) => d > hw.date);
      if (nextDate) return nextDate;
    }
  }

  // Fuzzy fallback: try finding if any mapKey contains our base code
  const baseHwCode = hw.subjectCode
    ? normalizeSubjectCode(hw.subjectCode)
    : normalizeSubject(hw.subject);

  for (const [mapKey, mapDates] of subjectDates) {
    if (mapKey.includes(baseHwCode) || baseHwCode.includes(mapKey)) {
      const nextDate = mapDates.find((d) => d > hw.date);
      if (nextDate) return nextDate;
    }
  }

  return null;
}

/** Build a map of normalized subject codes to their full names */
function buildSubjectNameMap(
  schedule: WilmaScheduleEntry[],
): Map<string, string> {
  const map = new Map<string, string>();
  for (const entry of schedule) {
    if (entry.subjectCode) {
      const code = normalizeSubjectCode(entry.subjectCode);
      if (!map.has(code)) {
        map.set(code, entry.subject);
      }
    }
  }
  return map;
}

/** Try to find the full name of a subject from the schedule mapping */
function findFullName(
  hw: WilmaHomeworkEntry,
  subjectNames: Map<string, string>,
): string | null {
  if (hw.subjectCode) {
    const name = subjectNames.get(normalizeSubjectCode(hw.subjectCode));
    if (name) return name;
  }

  const nameFromSubject = subjectNames.get(normalizeSubjectCode(hw.subject));
  return nameFromSubject || null;
}

/** Normalize subject name for matching (lowercase, trim) */
function normalizeSubject(subject: string): string {
  return subject.toLowerCase().trim();
}

function normalizeSubjectCode(code: string): string {
  // Extract only letters from the beginning: "hi6k" -> "hi", "ma.a" -> "ma", "rub1.a" -> "rub"
  const match = code.toLowerCase().match(/^[a-zåäö]+/);
  return match ? match[0] : code.toLowerCase();
}

/** Format a Date to 'YYYY-MM-DD' string in Finnish timezone */
function formatDate(date: Date): string {
  return date.toLocaleDateString("sv-SE", { timeZone: "Europe/Helsinki" });
}

/** Format YYYY-MM-DD to Finnish short weekday: 'ma', 'ti', etc. */
function formatDateToWeekday(dateStr: string): string {
  const date = new Date(dateStr);
  return date
    .toLocaleDateString("fi-FI", { weekday: "short" })
    .replace(".", "")
    .substring(0, 2)
    .toLowerCase();
}

/** Add days to a Date */
function addDays(date: Date, days: number): Date {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}

/** Clean subject name for display: "Ruotsi (B1-oppimäärä)" -> "Ruotsi" */
function cleanSubjectName(name: string): string {
  return name.replace(/\s*\(.*?\)/g, "").trim();
}
