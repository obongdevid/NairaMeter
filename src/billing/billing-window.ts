/** Minutes since midnight (0-1439) in the given IANA timezone. */
export function minutesOfDay(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value ?? 0);
  return get('hour') * 60 + get('minute');
}

/**
 * Is `now` inside the billing window? A missing start or end means "always".
 * If start > end the window wraps past midnight (e.g. 22:00 -> 06:00).
 */
export function isWithinWindow(
  now: Date,
  windowStart: number | null,
  windowEnd: number | null,
  timeZone: string,
): boolean {
  if (windowStart == null || windowEnd == null) return true;
  if (windowStart === windowEnd) return true;
  const m = minutesOfDay(now, timeZone);
  return windowStart < windowEnd
    ? m >= windowStart && m < windowEnd
    : m >= windowStart || m < windowEnd;
}

/** Minute-resolution idempotency key, e.g. "2026-11-14T10:05". */
export function periodKeyFor(date: Date): string {
  return date.toISOString().slice(0, 16);
}
