import type { LogParse, LogReport } from '../contract';

/** One parse with when it was earned. */
export interface ParseMark extends LogParse {
  at: number;
}

/** Every parse on a boss kill in these reports. */
export function parsesIn(reports: readonly Pick<LogReport, 'fights' | 'players'>[]): ParseMark[] {
  return reports.flatMap(({ fights, players }) =>
    fights.flatMap(({ raidId, bossId, endAt, parses }) =>
      raidId && bossId
        ? parses.flatMap(({ player, spec, percent }) => {
            const name = players[player]?.name;
            return name ? [{ name, spec, raidId, bossId, percent, at: endAt }] : [];
          })
        : [],
    ),
  );
}

/** Someone's parses on one boss in one spec, which are the ones to compare. */
export const parseKey = (p: Pick<LogParse, 'name' | 'spec' | 'raidId' | 'bossId'>) =>
  [p.name, p.spec, p.raidId, p.bossId].join('/');

export function grouped<T>(items: readonly T[], keyOf: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return groups;
}
