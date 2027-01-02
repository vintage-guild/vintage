import { success } from '@vintage/guild-kit';
import { classSchema } from '@vintage/wow-data/schemas';
import { z } from 'zod';
import { LOG_KILLERS_MAX, LOG_REPORT_BATCH, type LogReport, logReportUrl } from '../contract';
import { command } from '../store';

const DAY = 24 * 60 * 60 * 1000;
const DEFAULT_DAYS = 14;
const time = z.number().int().positive();

export const logReportList = command({
  name: 'log-report-list',
  description:
    "The guild's Warcraft Logs reports, newest first: each with its link, when it ran, how many " +
    'bosses died, the wipes, how many people were in it, and whether it has parses and each raider’s totals yet. from, to: epoch ms; the last ' +
    `${DEFAULT_DAYS} days by default. The raid recap fills in raids without an addon export from these.`,
  tier: 'leader',
  input: z.object({ from: time.optional(), to: time.optional() }),
  handler: async ({ from, to }, { guildId, deps, now }) => {
    const until = to ?? now();
    const reports = await deps.logs.listReports(guildId, {
      from: from ?? until - DEFAULT_DAYS * DAY,
      to: until,
    });
    return success(
      reports.reverse().map(({ code, title, startAt, endAt, players, fights, totals }) => ({
        code,
        title,
        url: logReportUrl(code, deps.gameFlavor),
        startAt,
        endAt,
        killed: new Set(fights.filter((f) => f.kill).map((f) => f.encounterId)).size,
        wipes: fights.filter((f) => !f.kill).length,
        players: players.length,
        ranked: fights.some((f) => f.parses.length > 0),
        totaled: totals !== undefined,
      })),
      { reasoning: `${reports.length} report${reports.length === 1 ? '' : 's'}` },
    );
  },
});

const slug = z.string().min(1).max(60).nullable();
const amount = z.number().min(0);
const raiderTotalsSchema = z.object({
  player: z.number().int().min(0),
  bossDamage: amount,
  addDamage: amount,
  healing: amount,
  damageTaken: amount,
  avoidable: amount.nullable(),
  casts: amount,
  potions: amount,
  healingItems: amount,
  bombs: amount,
  consumables: amount,
  consumablesAtOnce: amount,
  deaths: amount,
  earlyDeaths: amount,
  dispels: amount,
  interrupts: amount,
  dealtToRaiders: amount.nullable(),
  takenFromRaiders: amount.nullable(),
});
const reportSchema = z
  .object({
    code: z.string().regex(/^[A-Za-z0-9]{8,40}$/),
    title: z.string().max(300),
    startAt: time,
    endAt: time,
    players: z
      .array(z.object({ name: z.string().min(1).max(60), class: classSchema.nullable() }))
      .max(200),
    fights: z
      .array(
        z.object({
          fight: z.number().int().positive(),
          encounterId: z.number().int().positive(),
          name: z.string().max(160),
          raidId: slug,
          bossId: slug,
          kill: z.boolean(),
          left: z.number().min(0).max(100).nullable(),
          killers: z.array(z.string().max(160)).max(LOG_KILLERS_MAX),
          parses: z
            .array(
              z.object({
                player: z.number().int().min(0),
                spec: z.string().max(60),
                percent: z.number().min(0).max(100),
              }),
            )
            .max(100),
          startAt: time,
          endAt: time,
          players: z.array(z.number().int().min(0)).max(100),
        }),
      )
      .max(300),
    totals: z
      .array(
        z.object({
          raidId: z.string().min(1).max(60),
          raiders: z.array(raiderTotalsSchema).max(200),
        }),
      )
      .max(10)
      .optional(),
  })
  .refine(
    (r) =>
      [
        ...r.fights.flatMap((f) => [...f.players, ...f.parses.map((p) => p.player)]),
        ...(r.totals ?? []).flatMap((t) => t.raiders.map((raider) => raider.player)),
      ].every((p) => p < r.players.length),
    {
      message: 'a fight names someone who isn’t in the report',
    },
  );

export const logReportRecord = command({
  name: 'log-report-record',
  description:
    "Store reports read from the guild's Warcraft Logs page, replacing any with the same code. " +
    'Run by the logs sync.',
  tier: 'officer',
  systemOnly: true,
  mutation: true,
  // Each report is checked on its own, so an odd one doesn't cost the rest.
  input: z.object({ reports: z.array(z.unknown()).max(LOG_REPORT_BATCH) }),
  handler: async ({ reports }, { guildId, deps }) => {
    const valid: LogReport[] = [];
    const refused: { code: unknown; issue: string }[] = [];
    for (const raw of reports) {
      const parsed = reportSchema.safeParse(raw);
      if (parsed.success) valid.push(parsed.data);
      else {
        const issue = parsed.error.issues[0];
        refused.push({
          code: (raw as { code?: unknown } | null)?.code,
          issue: `${issue?.path.join('.') || 'report'}: ${issue?.message ?? 'invalid'}`,
        });
      }
    }
    if (valid.length) await deps.logs.putReports(guildId, valid);
    return success({ recorded: valid.map((r) => r.code), refused });
  },
});
