import type { LogKill, LogReport } from '../contract';

/** The earliest kill of each boss in these reports. */
export function firstKillsIn(reports: readonly Pick<LogReport, 'fights'>[]): LogKill[] {
  const first = new Map<string, LogKill>();
  for (const { raidId, bossId, kill, endAt } of reports.flatMap((r) => r.fights)) {
    if (!kill || !raidId || !bossId) continue;
    const key = `${raidId}/${bossId}`;
    if (endAt < (first.get(key)?.killedAt ?? Number.POSITIVE_INFINITY)) {
      first.set(key, { raidId, bossId, killedAt: endAt });
    }
  }
  return [...first.values()];
}
