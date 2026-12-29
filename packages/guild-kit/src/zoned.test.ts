import { describe, expect, it } from 'vitest';
import { isTimeZone, offsetMinutes, wallClock, zonedTime } from './zoned';

const NY = 'America/New_York';
const BERLIN = 'Europe/Berlin';
const at = (
  timeZone: string,
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
) => zonedTime({ year, month, day, hour, minute }, timeZone);

describe('zonedTime', () => {
  it('reads an ordinary date in each zone, with months counted from 1', () => {
    expect(at(NY, 2026, 7, 14, 20, 0)).toBe(Date.UTC(2026, 6, 15, 0)); // EDT
    expect(at(NY, 2026, 1, 13, 20, 0)).toBe(Date.UTC(2026, 0, 14, 1)); // EST
    expect(at(BERLIN, 2026, 7, 14, 20, 0)).toBe(Date.UTC(2026, 6, 14, 18)); // CEST
    expect(at(BERLIN, 2026, 12, 8, 20, 0)).toBe(Date.UTC(2026, 11, 8, 19)); // CET
  });

  it('moves a time the clock skips to after the jump', () => {
    expect(at(NY, 2026, 3, 8, 2, 30)).toBe(Date.UTC(2026, 2, 8, 7, 30)); // 03:30 EDT
    expect(at(BERLIN, 2026, 3, 29, 2, 30)).toBe(Date.UTC(2026, 2, 29, 1, 30)); // 03:30 CEST
  });

  it('picks the first of a time that happens twice', () => {
    expect(at(NY, 2026, 11, 1, 1, 30)).toBe(Date.UTC(2026, 10, 1, 5, 30)); // EDT
    expect(at(BERLIN, 2026, 10, 25, 2, 30)).toBe(Date.UTC(2026, 9, 25, 0, 30)); // CEST
  });
});

describe('wallClock', () => {
  it('reads an instant back, with months counted from 1', () => {
    expect(wallClock(Date.UTC(2027, 0, 1, 4, 30, 59), NY)).toEqual({
      year: 2026,
      month: 12,
      day: 31,
      hour: 23,
      minute: 30,
    });
  });
});

describe('offsetMinutes', () => {
  it('is the same through a whole minute, before 1970 too', () => {
    for (const second of [0, 29, 30, 31, 59]) {
      expect(offsetMinutes(Date.UTC(2026, 10, 5, 1, 0, second, 999), NY)).toBe(-300);
      expect(offsetMinutes(Date.UTC(1969, 0, 5, 1, 0, second, 999), NY)).toBe(-300);
      expect(offsetMinutes(Date.UTC(2026, 6, 5, 1, 0, second, 999), BERLIN)).toBe(120);
    }
  });
});

describe('isTimeZone', () => {
  it('knows IANA zones', () => {
    expect(isTimeZone(NY)).toBe(true);
    expect(isTimeZone('Mars/Olympus')).toBe(false);
    expect(isTimeZone('')).toBe(false);
  });
});
