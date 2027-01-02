// The week in totals, for the picture on a recap's link card and its Discord post. The gateway
// draws it (apps/gateway src/recap-picture.ts), and anyone can open it, so it never names anyone.
import type { RecapData, RecapRaid } from '../store';
import { type RecapWeek, recapDates } from './recap';
import { isFaster } from './recap-takeaways';

export interface RecapCard {
  week: string;
  dates: string;
  /** At most four, and never a zero. */
  stats: { value: number; label: string }[];
  raids: {
    place: string;
    /** Which team, when more than one went there. */
    half: string | null;
    art: string | null;
    /** Null when nobody logged it. */
    killed: number | null;
    total: number | null;
  }[];
}

/** As many as fit across the picture. */
const STATS_MAX = 4;

const teamOf = (raid: RecapRaid, raids: readonly RecapRaid[]): string | null =>
  raids.filter((r) => r.place === raid.place).length === 1
    ? null
    : (raid.group?.name ?? raid.half ?? (raid.ono ? 'OnO Raiders' : null));

export function recapCard(
  week: Pick<RecapWeek, 'week'>,
  { raids, firstKills, bis }: Pick<RecapData, 'raids' | 'firstKills' | 'bis'>,
): RecapCard {
  const sum = (of: (raid: RecapRaid) => number) => raids.reduce((n, raid) => n + of(raid), 0);
  const stats: [number, one: string, many: string][] = [
    [sum((r) => r.bosses?.killed ?? 0), 'boss down', 'bosses down'],
    [firstKills.length, 'first kill', 'first kills'],
    [sum((r) => r.highlights.times.filter(isFaster).length), 'faster kill', 'faster kills'],
    [
      sum((r) => r.highlights.parses.reduce((n, p) => n + 1 + p.others.length, 0)),
      'personal best',
      'personal bests',
    ],
    [bis.length, 'BIS win', 'BIS wins'],
  ];
  const earned = stats.filter(([value]) => value > 0);
  // A week with everything in it gives up the faster kills.
  const shown =
    earned.length > STATS_MAX ? earned.filter(([, one]) => one !== 'faster kill') : earned;
  return {
    week: week.week,
    dates: recapDates(week),
    stats: shown.map(([value, one, many]) => ({ value, label: value === 1 ? one : many })),
    raids: raids.map((raid) => ({
      place: raid.place,
      half: teamOf(raid, raids),
      art: raid.art,
      killed: raid.bosses?.killed ?? null,
      total: raid.bosses?.total ?? null,
    })),
  };
}

/** "29 bosses down, 22 BIS wins" */
export const recapTotals = ({ stats }: RecapCard): string =>
  stats.map(({ value, label }) => `${value} ${label}`).join(', ');

/** Changes with the totals, so Discord fetches a new picture after a late export. */
export function recapCardVersion(card: RecapCard): string {
  let hash = 5381;
  for (const c of JSON.stringify(card)) hash = (hash * 33 + (c.codePointAt(0) ?? 0)) >>> 0;
  return hash.toString(36);
}
