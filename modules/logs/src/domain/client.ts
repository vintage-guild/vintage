// A small client for Warcraft Logs' v2 API. `fetch` is injected, so tests never touch the site. It
// signs in with the guild's own API client (client credentials), which reads public reports only.
import type { GameFlavor } from '@vintage/wow-data';
import { classSchema } from '@vintage/wow-data/schemas';
import { z } from 'zod';
import { LOG_KILLERS_MAX, type LogRaidTotals, type LogReport, logsSite } from '../contract';
import { bossOf } from './encounters';
import { reportTotals } from './totals';

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

const TIMEOUT_MS = 20_000;
/** A token is asked for again this long before it runs out. */
const TOKEN_MARGIN_MS = 60_000;
/** The most Warcraft Logs lists at once: far more than a guild uploads in the days a sync covers. */
const LIST_LIMIT = 100;
/** Later than any report's last fight, counted from its start. */
const WHOLE_REPORT_MS = 7 * 24 * 60 * 60 * 1000;

const LIST_QUERY = `query ($guild: Int!, $from: Float!, $to: Float!, $limit: Int!) {
  reportData { reports(guildID: $guild, startTime: $from, endTime: $to, limit: $limit) {
    data { code startTime endTime }
  } }
}`;
const REPORT_QUERY = `query ($code: String!, $all: Float!) {
  reportData { report(code: $code) {
    code title startTime endTime
    masterData { actors(type: "Player") { id name subType } }
    fights { id encounterID name kill fightPercentage inProgress completeRaid startTime endTime friendlyPlayers }
    deaths: table(dataType: Deaths, killType: Wipes, startTime: 0, endTime: $all, wipeCutoff: ${LOG_KILLERS_MAX})
    rankings(compare: Rankings, timeframe: Historical)
  } }
}`;

const POINTS_QUERY = 'query { rateLimitData { limitPerHour pointsSpentThisHour } }';
const pointsSchema = z.object({
  rateLimitData: z.object({ limitPerHour: z.number(), pointsSpentThisHour: z.number() }),
});
/** How much of an hour's points can be gone before totals wait for the next hour. */
const TOTALS_SHARE = 0.8;

/** The deaths table is untyped JSON on their side, so an odd one only costs the killing blows. */
const deathsSchema = z
  .object({
    data: z.object({
      entries: z.array(
        z.object({
          fight: z.number(),
          timestamp: z.number(),
          killingBlow: z.object({ name: z.string().nullish() }).nullish(),
        }),
      ),
    }),
  })
  .nullish()
  .catch(null);

/** Untyped too. Each role has its own list: healers by healing, the rest by damage. */
const rankedSchema = z.object({
  characters: z.array(
    z.object({
      name: z.string(),
      spec: z.string().nullish(),
      rankPercent: z.number().min(0).max(100).nullish().catch(null),
    }),
  ),
});
const rankingsSchema = z
  .object({
    data: z.array(
      z.object({ fightID: z.number(), roles: z.record(z.string(), rankedSchema).nullish() }),
    ),
  })
  .nullish()
  .catch(null);

const listSchema = z.object({
  reportData: z.object({
    reports: z.object({
      data: z.array(z.object({ code: z.string(), startTime: z.number(), endTime: z.number() })),
    }),
  }),
});
const reportSchema = z.object({
  reportData: z.object({
    report: z
      .object({
        code: z.string(),
        title: z.string().nullish(),
        startTime: z.number(),
        endTime: z.number(),
        masterData: z.object({
          actors: z.array(
            z.object({ id: z.number(), name: z.string(), subType: z.string().nullish() }),
          ),
        }),
        fights: z.array(
          z.object({
            id: z.number(),
            encounterID: z.number(),
            name: z.string().nullish(),
            kill: z.boolean().nullish(),
            fightPercentage: z.number().nullish(),
            inProgress: z.boolean().nullish(),
            completeRaid: z.boolean().nullish(),
            startTime: z.number(),
            endTime: z.number(),
            friendlyPlayers: z.array(z.number().nullable()).nullish(),
          }),
        ),
        deaths: deathsSchema,
        rankings: rankingsSchema,
      })
      .nullable(),
  }),
});
type RawReport = NonNullable<z.infer<typeof reportSchema>['reportData']['report']>;

/** Keeps the boss fights and who was in them. Fight times count from the report's start. */
export function toReport(raw: RawReport, flavor?: GameFlavor): LogReport {
  const actors = new Map(raw.masterData.actors.map((a) => [a.id, a]));
  const places = new Map<number, number>();
  const players: LogReport['players'] = [];
  const placeOf = (id: number): number[] => {
    const actor = actors.get(id);
    if (!actor) return [];
    let place = places.get(id);
    if (place === undefined) {
      place = players.length;
      places.set(id, place);
      // "DeathKnight", "Priest"
      const known = classSchema.safeParse(actor.subType?.toLowerCase());
      players.push({ name: actor.name, class: known.success ? known.data : null });
    }
    return [place];
  };
  const deaths = (raw.deaths?.data.entries ?? []).sort((a, b) => a.timestamp - b.timestamp);
  const killersIn = (fight: number) =>
    deaths
      .filter((d) => d.fight === fight)
      .slice(0, LOG_KILLERS_MAX)
      .flatMap((d) => d.killingBlow?.name || []);
  const parsesIn = (fight: number, there: readonly number[]) => {
    const ranked = raw.rankings?.data.find((r) => r.fightID === fight);
    return Object.values(ranked?.roles ?? {})
      .flatMap((role) => role.characters)
      .flatMap(({ name, spec, rankPercent }) => {
        const player = there.find((p) => players[p]?.name === name);
        // Rounded down, as the site shows it.
        return player === undefined || !spec || rankPercent == null
          ? []
          : [{ player, spec, percent: Math.floor(rankPercent) }];
      });
  };
  const fights = raw.fights
    // A null `kill` is trash, and a "complete raid" is the whole night over again.
    .filter((f) => f.encounterID > 0 && f.kill != null && !f.inProgress && !f.completeRaid)
    .map((f) => {
      const encounter = { encounterId: f.encounterID, name: f.name ?? '' };
      const there = (f.friendlyPlayers ?? []).flatMap((id) => (id === null ? [] : placeOf(id)));
      return {
        fight: f.id,
        ...encounter,
        ...bossOf(encounter, flavor),
        kill: f.kill === true,
        left: f.fightPercentage ?? null,
        killers: f.kill ? [] : killersIn(f.id),
        startAt: Math.round(raw.startTime + f.startTime),
        endAt: Math.round(raw.startTime + f.endTime),
        players: there,
        parses: f.kill ? parsesIn(f.id, there) : [],
      };
    })
    .sort((a, b) => a.startAt - b.startAt);
  return {
    code: raw.code,
    title: raw.title ?? '',
    startAt: Math.round(raw.startTime),
    endAt: Math.round(raw.endTime),
    players,
    fights,
  };
}

export interface LogsApi {
  /** The guild's public reports that started in the range. */
  list(range: { from: number; to: number }): Promise<{ code: string; endAt: number }[]>;
  /** One report's boss fights; null when it's gone or no longer public. */
  report(code: string): Promise<LogReport | null>;
  /**
   * What each raider did in a report; null while this hour's points run low, so reading reports
   * always has some left.
   */
  totals(report: LogReport): Promise<LogRaidTotals[] | null>;
}

export function createLogsApi(options: {
  clientId: string;
  clientSecret: string;
  /** The number in the guild's Warcraft Logs address (/guild/id/…). */
  guildId: number;
  flavor?: GameFlavor;
  fetch?: FetchLike;
  now?: () => number;
}): LogsApi {
  const { clientId, clientSecret, guildId, flavor } = options;
  const send = options.fetch ?? ((url, init) => fetch(url, init));
  const now = options.now ?? Date.now;
  const site = logsSite(flavor);
  // Forever signs in on its own site but serves GraphQL on Classic (forever.warcraftlogs.com/api/docs).
  const graphqlSite = flavor === 'retail' ? site : 'https://classic.warcraftlogs.com';
  let token: { value: string; until: number } | null = null;

  async function post(origin: string, path: string, headers: Record<string, string>, body: string) {
    const response = await send(`${origin}${path}`, {
      method: 'POST',
      headers: { accept: 'application/json', 'user-agent': 'vintage-guild', ...headers },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      // Only the status: an answer to a sign-in could repeat what was sent.
      const why =
        response.status === 401 ? ' (check the API client, or its rate limit opt-in)' : '';
      throw new Error(`Warcraft Logs answered ${response.status} to ${path}${why}`);
    }
    return await response.json();
  }

  async function bearer(): Promise<string> {
    if (token && now() < token.until) return token.value;
    const answer = z.object({ access_token: z.string().min(1), expires_in: z.number() }).parse(
      await post(
        site,
        '/oauth/token',
        {
          authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}`,
          'content-type': 'application/x-www-form-urlencoded',
        },
        'grant_type=client_credentials',
      ),
    );
    token = {
      value: answer.access_token,
      until: now() + answer.expires_in * 1000 - TOKEN_MARGIN_MS,
    };
    return token.value;
  }

  async function ask<T>(schema: z.ZodType<T>, query: string, variables: object): Promise<T> {
    const answer = (await post(
      graphqlSite,
      '/api/v2/client',
      { authorization: `Bearer ${await bearer()}`, 'content-type': 'application/json' },
      JSON.stringify({ query, variables }),
    )) as { data?: unknown; errors?: { message?: string }[] };
    if (answer.errors?.length) {
      throw new Error(`Warcraft Logs: ${answer.errors[0]?.message ?? 'refused the question'}`);
    }
    return schema.parse(answer.data);
  }

  return {
    async list({ from, to }) {
      const { reportData } = await ask(listSchema, LIST_QUERY, {
        guild: guildId,
        from,
        to,
        limit: LIST_LIMIT,
      });
      return reportData.reports.data.map((r) => ({ code: r.code, endAt: Math.round(r.endTime) }));
    },
    async report(code) {
      const { reportData } = await ask(reportSchema, REPORT_QUERY, {
        code,
        all: WHOLE_REPORT_MS,
      });
      return reportData.report && toReport(reportData.report, flavor);
    },
    async totals(report) {
      const { rateLimitData } = await ask(pointsSchema, POINTS_QUERY, {});
      const { limitPerHour, pointsSpentThisHour } = rateLimitData;
      if (pointsSpentThisHour > limitPerHour * TOTALS_SHARE) return null;
      return reportTotals((query, variables) => ask(z.unknown(), query, variables), report);
    },
  };
}
