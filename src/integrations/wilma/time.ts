const HELSINKI_TIME_ZONE = "Europe/Helsinki";

/** Return the calendar date at the instant in Helsinki as YYYY-MM-DD. */
export function toHelsinkiIsoDate(date: Date): string {
  return date.toLocaleDateString("sv-SE", { timeZone: HELSINKI_TIME_ZONE });
}

/** Add calendar days without depending on the host machine's timezone. */
export function addIsoDateDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid ISO date: ${isoDate}`);
  }
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function helsinkiDateAtOffset(date: Date, days: number): string {
  return addIsoDateDays(toHelsinkiIsoDate(date), days);
}

export function helsinkiHour(date: Date): number {
  return Number(
    date.toLocaleTimeString("en-GB", {
      timeZone: HELSINKI_TIME_ZONE,
      hour: "2-digit",
      hourCycle: "h23",
    }),
  );
}

export function finnishDate(date: Date): string {
  return date.toLocaleDateString("fi-FI", { timeZone: HELSINKI_TIME_ZONE });
}

export function finnishWeekday(date: Date): string {
  return date.toLocaleDateString("fi-FI", {
    timeZone: HELSINKI_TIME_ZONE,
    weekday: "long",
  });
}

export function shortFinnishWeekday(isoDate: string): string {
  const date = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid ISO date: ${isoDate}`);
  }
  return date
    .toLocaleDateString("fi-FI", {
      timeZone: HELSINKI_TIME_ZONE,
      weekday: "short",
    })
    .replace(".", "")
    .slice(0, 2)
    .toLowerCase();
}
