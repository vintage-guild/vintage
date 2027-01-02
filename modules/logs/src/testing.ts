import type { LogKill, LogReport } from './contract';
import { firstKillsIn } from './domain/first-kills';
import { keepTotals } from './domain/keep-totals';
import { type ParseMark, parseKey, parsesIn } from './domain/parses';
import type { LogsDeps, LogsStore } from './store';

/** In-memory LogsStore for tests. Same behavior contract as the Convex component. */
export function createMemoryLogsStore(): LogsStore {
  const reports = new Map<string, LogReport>();
  const kills = new Map<string, LogKill>();
  return {
    listReports: async (guildId, { from, to }) =>
      [...reports]
        .filter(([key, r]) => key.startsWith(`${guildId}/`) && r.endAt >= from && r.startAt < to)
        .map(([, r]) => structuredClone(r))
        .sort((a, b) => a.endAt - b.endAt),
    putReports: async (guildId, added) => {
      for (const report of added) {
        const key = `${guildId}/${report.code}`;
        reports.set(key, structuredClone(keepTotals(report, reports.get(key))));
      }
      for (const kill of firstKillsIn(added)) {
        const key = `${guildId}/${kill.raidId}/${kill.bossId}`;
        const before = kills.get(key);
        if (!before || kill.killedAt < before.killedAt) kills.set(key, kill);
      }
    },
    listFirstKills: async (guildId) =>
      [...kills].filter(([key]) => key.startsWith(`${guildId}/`)).map(([, kill]) => ({ ...kill })),
    listBestParses: async (guildId, names, before) => {
      const mine = [...reports].filter(([key]) => key.startsWith(`${guildId}/`)).map(([, r]) => r);
      const best = new Map<string, ParseMark>();
      for (const mark of parsesIn(mine)) {
        const key = parseKey(mark);
        if (!names.includes(mark.name) || mark.at >= before) continue;
        if (mark.percent > (best.get(key)?.percent ?? -1)) best.set(key, mark);
      }
      return [...best.values()].map(({ at: _at, ...parse }) => parse);
    },
  };
}

export function createMemoryLogsDeps(): LogsDeps {
  return { logs: createMemoryLogsStore() };
}
