import { isWithinWindow, minutesOfDay, periodKeyFor } from './billing-window';

const TZ = 'Africa/Lagos'; // UTC+1, no DST
const at = (iso: string) => new Date(iso);

describe('billing window', () => {
  it('converts to minutes of day in the given timezone', () => {
    expect(minutesOfDay(at('2026-11-14T09:00:00Z'), TZ)).toBe(10 * 60);
    expect(minutesOfDay(at('2026-11-14T23:30:00Z'), TZ)).toBe(30); // next day 00:30
  });

  it('bills any time when no window is set', () => {
    expect(isWithinWindow(at('2026-11-14T03:00:00Z'), null, null, TZ)).toBe(true);
    expect(isWithinWindow(at('2026-11-14T03:00:00Z'), 480, null, TZ)).toBe(true);
  });

  it('handles a same-day window (08:00-22:00)', () => {
    expect(isWithinWindow(at('2026-11-14T09:00:00Z'), 480, 1320, TZ)).toBe(true); // 10:00
    expect(isWithinWindow(at('2026-11-14T07:00:00Z'), 480, 1320, TZ)).toBe(true); // 08:00 start inclusive
    expect(isWithinWindow(at('2026-11-14T21:00:00Z'), 480, 1320, TZ)).toBe(false); // 22:00 end exclusive
    expect(isWithinWindow(at('2026-11-14T03:00:00Z'), 480, 1320, TZ)).toBe(false); // 04:00
  });

  it('handles a window that wraps past midnight (22:00-06:00)', () => {
    expect(isWithinWindow(at('2026-11-14T22:30:00Z'), 1320, 360, TZ)).toBe(true); // 23:30
    expect(isWithinWindow(at('2026-11-14T02:00:00Z'), 1320, 360, TZ)).toBe(true); // 03:00
    expect(isWithinWindow(at('2026-11-14T10:00:00Z'), 1320, 360, TZ)).toBe(false); // 11:00
  });

  it('builds a minute-resolution period key', () => {
    expect(periodKeyFor(at('2026-11-14T10:05:42.123Z'))).toBe('2026-11-14T10:05');
  });
});
