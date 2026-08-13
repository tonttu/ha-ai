import type {
  HomeworkWithDeadline,
  WilmaHomeworkEntry,
  WilmaScheduleEntry,
} from "./types";
import {
  helsinkiDateAtOffset,
  helsinkiHour,
  shortFinnishWeekday,
  toHelsinkiIsoDate,
} from "./time";

// Wilma records when homework was assigned, but not when it is due. Use the
// next lesson in the same subject as the deadline.
export function calculateDeadlines(
  homework: WilmaHomeworkEntry[],
  schedule: WilmaScheduleEntry[],
  today: Date,
): HomeworkWithDeadline[] {
  const todayStr = toHelsinkiIsoDate(today);
  const tomorrowStr = helsinkiDateAtOffset(today, 1);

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

    // At 10:00, today's homework drops off the kitchen display.
    const currentHour = helsinkiHour(today);
    const isToday = isTodayBase && currentHour < 10;

    return {
      subject: fullName,
      description: hw.homework,
      deadline: deadlineStr,
      deadlineWeekday: deadlineStr
        ? shortFinnishWeekday(deadlineStr)
        : undefined,
      isToday,
      isTomorrow,
      isOverdue,
    };
  });

  const relevant = results
    .filter((hw) => !hw.isOverdue)
    .sort((a, b) => {
      if (!a.deadline) return 1;
      if (!b.deadline) return -1;
      return a.deadline.localeCompare(b.deadline);
    });

  return relevant;
}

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

export function getRelevantHomeworkForDisplay(
  allHomework: HomeworkWithDeadline[],
): HomeworkWithDeadline[] {
  const { today, tomorrow } = getTodayAndTomorrowHomework(allHomework);
  return [...today, ...tomorrow];
}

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

  for (const [key, dates] of map) {
    map.set(key, dates.sort());
  }

  return map;
}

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

  // Wilma sometimes varies subject codes (for example "rub" and "rub1.a").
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

function normalizeSubject(subject: string): string {
  return subject.toLowerCase().trim();
}

function normalizeSubjectCode(code: string): string {
  // "hi6k" -> "hi", "ma.a" -> "ma", "rub1.a" -> "rub"
  const match = code.toLowerCase().match(/^[a-zåäö]+/);
  return match ? match[0] : code.toLowerCase();
}

/** Clean subject name for display: "Ruotsi (B1-oppimäärä)" -> "Ruotsi" */
function cleanSubjectName(name: string): string {
  return name.replace(/\s*\(.*?\)/g, "").trim();
}
