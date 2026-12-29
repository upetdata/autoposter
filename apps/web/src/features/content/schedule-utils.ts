export const MIN_SCHEDULE_LEAD_MS = 10 * 60_000;

interface ZoneParts {
  year: string;
  month: string;
  day: string;
  hour: string;
  minute: string;
  second: string;
}

function zoneParts(date: Date, timeZone: string): ZoneParts {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const map: Record<string, string> = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== "literal") map[part.type] = part.value;
  }
  return {
    year: map.year ?? "1970",
    month: map.month ?? "01",
    day: map.day ?? "01",
    hour: map.hour ?? "00",
    minute: map.minute ?? "00",
    second: map.second ?? "00",
  };
}

/** Ubah ISO UTC menjadi nilai `<input type="datetime-local">` pada zona waktu workspace. */
export function toDateTimeLocalValue(iso: string, timeZone: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const parts = zoneParts(date, timeZone);
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

/** Tafsirkan nilai `<input type="datetime-local">` sebagai waktu lokal zona workspace lalu kembalikan Date UTC. */
export function localDateTimeToDate(value: string, timeZone: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const [, year, month, day, hour, minute] = match;
  const wallAsUtc = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
  );
  let result = new Date(wallAsUtc);
  for (let i = 0; i < 2; i += 1) {
    const parts = zoneParts(result, timeZone);
    const zoneAsUtc = Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
      Number(parts.second),
    );
    result = new Date(wallAsUtc - (zoneAsUtc - result.getTime()));
  }
  return result;
}

export function isScheduleTooSoon(date: Date, now: number = Date.now()): boolean {
  return date.getTime() < now + MIN_SCHEDULE_LEAD_MS;
}
