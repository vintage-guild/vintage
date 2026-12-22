// Raid nights. A raid that runs past midnight is still one night, so a night starts at 6 in the
// morning of the guild's own clock and is named by its date (`YYYY-MM-DD`).
const HOUR_MS = 3_600_000;
const NIGHT_STARTS_HOUR = 6;

const formatters = new Map<string, Intl.DateTimeFormat>();

function localParts(instant: number, timeZone: string) {
  let format = formatters.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
    formatters.set(timeZone, format);
  }
  const parts = format.formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? '';
  return {
    date: `${part('year')}-${part('month')}-${part('day')}`,
    hour: Number(part('hour')),
    minute: Number(part('minute')),
  };
}

/** The night an instant belongs to. */
export function nightOf(instant: number, timeZone: string): string {
  const { date, hour } = localParts(instant, timeZone);
  if (hour >= NIGHT_STARTS_HOUR) return date;
  // Noon UTC of the same date, one day back: safe from any zone's clock changes.
  return new Date(Date.parse(`${date}T12:00:00Z`) - 24 * HOUR_MS).toISOString().slice(0, 10);
}

/** When a night starts. */
export function nightStart(night: string, timeZone: string): number {
  const wanted = Date.parse(`${night}T0${NIGHT_STARTS_HOUR}:00:00Z`);
  let instant = wanted;
  // The first pass lands within the zone's offset; the second settles a clock change on the way.
  for (let pass = 0; pass < 2; pass++) {
    const { date, hour, minute } = localParts(instant, timeZone);
    const shown = Date.parse(`${date}T00:00:00Z`) + hour * HOUR_MS + minute * 60_000;
    instant += wanted - shown;
  }
  return instant;
}

/** A real calendar date written `YYYY-MM-DD`. */
export function isNight(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const at = Date.parse(`${value}T12:00:00Z`);
  return !Number.isNaN(at) && new Date(at).toISOString().startsWith(value);
}
