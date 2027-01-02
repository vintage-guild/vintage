// Reads new reports from the guild's public Warcraft Logs page, so the raid recap has results for
// raids nobody exported from the addon. Needs WARCRAFTLOGS_CLIENT_ID, WARCRAFTLOGS_CLIENT_SECRET,
// and WARCRAFTLOGS_GUILD_ID (SETUP.md); without them it does nothing.
//   npx convex run raidLogs:sync '{"days":120}'

import type { CommandResult } from '@vintage/guild-kit';
import { createLogsApi, type LogsApi, TOTALS_WINDOW_MS } from '@vintage/logs/commands';
import { LOG_REPORT_BATCH, type LogReport } from '@vintage/logs/contract';
import { v } from 'convex/values';
import { gameFlavor } from '../src/game-flavor';
import { internal } from './_generated/api';
import { internalAction, internalMutation, internalQuery } from './_generated/server';
import { runSystemCommand } from './commands';

const DAY = 24 * 60 * 60 * 1000;
/** Far more than a recap covers, so an old kill isn't taken for a first one. */
const SYNC_DAYS = 90;
/** Reports read per run; the next run goes on where this one stopped. */
const MAX_REPORTS = 20;
/** Parses can come a while after the upload; a report without any is read again for this long. */
const RANK_WAIT = 3 * DAY;

export const known = internalQuery({
  args: { from: v.number(), to: v.number() },
  handler: (ctx, args) => runSystemCommand(ctx, 'log-report-list', args),
});

export const record = internalMutation({
  args: { reports: v.array(v.any()) },
  handler: (ctx, args) => runSystemCommand(ctx, 'log-report-record', args),
});

type StoredReport = {
  code: string;
  endAt: number;
  killed: number;
  ranked: boolean;
  totaled: boolean;
};

let client: { key: string; api: LogsApi } | null = null;

/** One client per deployment config, so its token is reused; null when it isn't set up. */
function logsApi(): LogsApi | null {
  const clientId = process.env.WARCRAFTLOGS_CLIENT_ID;
  const clientSecret = process.env.WARCRAFTLOGS_CLIENT_SECRET;
  const guildId = Number(process.env.WARCRAFTLOGS_GUILD_ID);
  if (!clientId || !clientSecret || !Number.isInteger(guildId) || guildId <= 0) return null;
  const key = `${gameFlavor()}:${guildId}:${clientId}`;
  if (client?.key !== key) {
    client = {
      key,
      api: createLogsApi({ clientId, clientSecret, guildId, flavor: gameFlavor() }),
    };
  }
  return client.api;
}

/** A recent report with what each raider did. Without it, the report is still worth keeping. */
async function withTotals(api: LogsApi, report: LogReport, now: number): Promise<LogReport> {
  if (report.endAt < now - TOTALS_WINDOW_MS) return report;
  try {
    const totals = await api.totals(report);
    if (!totals) console.warn(`raid logs: too few points left for ${report.code}'s totals`);
    return totals ? { ...report, totals } : report;
  } catch (reason) {
    console.error(`raid logs: no totals for ${report.code}: ${String(reason).slice(0, 500)}`);
    return report;
  }
}

/** The reports that could be read; one that couldn't is tried again next run. */
async function readReports(
  api: LogsApi,
  due: readonly { code: string; totaled: boolean }[],
  now: number,
): Promise<LogReport[]> {
  const answers = await Promise.allSettled(due.map(({ code }) => api.report(code)));
  const reports: LogReport[] = [];
  for (const [i, answer] of answers.entries()) {
    if (answer.status === 'rejected') console.error(`raid logs: ${String(answer.reason)}`);
    else if (answer.value) {
      // One at a time, so each sees the points the last one spent.
      reports.push(due[i]!.totaled ? answer.value : await withTotals(api, answer.value, now));
    }
  }
  return reports;
}

function tell(result: CommandResult<unknown>): void {
  if (!result.success) {
    console.error(`raid logs: record refused: ${result.error?.message}`);
    return;
  }
  const { recorded, refused } = result.data as {
    recorded: string[];
    refused: { code: unknown; issue: string }[];
  };
  console.log(`raid logs: ${recorded.length} recorded`);
  for (const { code, issue } of refused) {
    console.error(`raid logs: ${String(code)} refused: ${issue}`);
  }
}

export const sync = internalAction({
  args: { days: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, { days }) => {
    const api = logsApi();
    if (!api) return null;
    const now = Date.now();
    const stored = await ctx.runQuery(internal.raidLogs.known, {
      from: now - (days ?? SYNC_DAYS) * DAY,
      to: now,
    });
    const known = (stored.data ?? []) as StoredReport[];
    const have = new Map(
      known
        .filter((r) => r.ranked || !r.killed || r.endAt < now - RANK_WAIT)
        .filter((r) => r.totaled || r.endAt < now - TOTALS_WINDOW_MS)
        .map((r) => [r.code, r.endAt]),
    );
    const totaled = new Set(known.filter((r) => r.totaled).map((r) => `${r.code} ${r.endAt}`));
    const listed = await api.list({
      from: now - (days ?? SYNC_DAYS) * DAY,
      to: now,
    });
    // A report still being uploaded ends later every time. Newest first, so when the hour's points run
    // low it's old raids that wait for their totals, not this week's.
    const due = listed
      .filter((r) => have.get(r.code) !== r.endAt)
      .sort((a, b) => b.endAt - a.endAt)
      .slice(0, MAX_REPORTS)
      .map((r) => ({ ...r, totaled: totaled.has(`${r.code} ${r.endAt}`) }));
    for (let i = 0; i < due.length; i += LOG_REPORT_BATCH) {
      const reports = await readReports(api, due.slice(i, i + LOG_REPORT_BATCH), now);
      if (reports.length) tell(await ctx.runMutation(internal.raidLogs.record, { reports }));
    }
    return null;
  },
});
