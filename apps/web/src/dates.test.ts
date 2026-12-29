import { expect, it } from 'vitest';
import { formatDateTime, formatLongDate, formatMonthDay, formatTime, formatWeekday } from './dates';

it('uses browser time for an explicit unknown zone', () => {
  const ms = Date.UTC(2026, 10, 5, 1);
  for (const format of [
    formatTime,
    formatDateTime,
    formatWeekday,
    formatMonthDay,
    formatLongDate,
  ]) {
    expect(format(ms, 'Not/A_Zone')).toBe(format(ms, ''));
  }
});
