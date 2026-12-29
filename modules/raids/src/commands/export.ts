// raid-export-check reads an addon export string and matches it to a raid without recording it;
// raid-export-record stores the same match: attendance in raids, drops in loot (#29). Both run
// the same way on the website, in Discord, and over /mcp.
import { decodeRaidExport, type RaidExport } from '@vintage/bridge-format';
import { type Caller, type CommandResult, error, success } from '@vintage/guild-kit';
import { raidsFor } from '@vintage/progress/contract';
import { z } from 'zod';
import {
  type ExportCheck,
  type ExportKill,
  kindOf,
  type LedgerKill,
  type RaidEvent,
  type Signup,
  signupsInSubRaid,
} from '../contract';
import { checkExport, expectedSignups, summarize } from '../domain/export-check';
import {
  attendanceFrom,
  attendeesOf,
  awardsFrom,
  dropsFrom,
  exportKey,
  killsFrom,
  tallyBosses,
} from '../domain/export-record';
import { command, type RaidsDeps } from '../store';
import { eventNotFound, flavorOf, isLive } from './shared';

/** The bridge format's own cap on a pasted string (DEFAULT_DECODE_LIMITS.maxEncodedLength). */
const MAX_EXPORT_LENGTH = 1_000_000;

const exportInput = z.object({
  exportString: z.string().min(1).max(MAX_EXPORT_LENGTH),
  eventId: z.string().min(1).optional(),
  /** Which sub-raid (#418) this export is for; required once the raid is split. */
  subRaid: z.number().int().min(1).optional(),
});

interface ReadExport {
  exported: RaidExport;
  event: RaidEvent | null;
  signups: Signup[];
  /** The sub-raid (#418) this export was read for; null for an unsplit raid. */
  subRaid: number | null;
  check: ExportCheck;
}

const subRaidRequired = (event: RaidEvent) =>
  error('SUBRAID_REQUIRED', `${event.name} is split; say which sub-raid this export is for`, {
    suggestion: `Pass subRaid from 1 to ${event.subRaidCount}`,
    retryable: false,
  });

const subRaidOutOfRange = (event: RaidEvent) =>
  error('SUBRAID_NOT_FOUND', `${event.name} has no such sub-raid`, {
    suggestion: `Pass subRaid from 1 to ${event.subRaidCount}`,
    retryable: false,
  });

/**
 * The sub-raid (#418) this export is for: null when the raid isn't split (any given subRaid is
 * ignored), required and range-checked once it is.
 */
function resolveSubRaid(
  event: RaidEvent,
  subRaid: number | undefined,
): number | null | CommandResult {
  if (!event.subRaidCount) return null;
  if (subRaid === undefined) return subRaidRequired(event);
  if (subRaid > event.subRaidCount) return subRaidOutOfRange(event);
  return subRaid;
}

/** The caller's eventId wins; otherwise the export's own, when it's for this guild. */
async function resolveEvent(
  exported: RaidExport,
  eventId: string | undefined,
  guildId: string,
  deps: RaidsDeps,
): Promise<RaidEvent | null | CommandResult> {
  const sameGuild = exported.guildId === undefined || exported.guildId === guildId;
  const wanted = eventId ?? (sameGuild ? exported.eventId : undefined);
  const event = wanted ? await deps.raids.getEvent(guildId, wanted) : null;
  return eventId && !event ? eventNotFound() : event;
}

/** Who's expected, scoped to `subRaid` (#418) when the raid is split and a sub-raid was resolved. */
function expectedForSubRaid(
  event: RaidEvent,
  signups: Signup[],
  subRaid: number | null,
): Signup[] | undefined {
  if (event.size === null || subRaid === null) return undefined;
  return signupsInSubRaid(
    expectedSignups(signups),
    event.size,
    event.subRaidCount ?? null,
    subRaid,
  );
}

/** Decodes the export and matches it: the caller's raid wins, else the export's own in this guild. */
async function readExport(
  { exportString, eventId, subRaid: subRaidInput }: z.output<typeof exportInput>,
  guildId: string,
  deps: RaidsDeps,
): Promise<ReadExport | CommandResult> {
  const decoded = decodeRaidExport(exportString);
  if (!decoded.ok) {
    const { code, message, suggestion, details } = decoded.error;
    return error(code, message, {
      suggestion,
      retryable: false,
      ...(details ? { details } : {}),
    });
  }
  const exported = decoded.value;

  const event = await resolveEvent(exported, eventId, guildId, deps);
  if (event !== null && 'success' in event) return event;
  const resolvedSubRaid = event ? resolveSubRaid(event, subRaidInput) : null;
  if (typeof resolvedSubRaid !== 'number' && resolvedSubRaid !== null) return resolvedSubRaid;
  const subRaid = resolvedSubRaid;

  const signups = event ? await deps.raids.listSignups(guildId, event.id) : [];
  const expected = event ? expectedForSubRaid(event, signups, subRaid) : undefined;
  const check = checkExport(exported, event, signups, {
    guildId,
    eventSource: event ? (eventId ? 'input' : 'export') : null,
    ...(expected ? { expected } : {}),
  });
  return { exported, event, signups, subRaid, check };
}

const failed = (read: ReadExport | CommandResult): read is CommandResult => 'success' in read;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** "2 kills for the progress ledger; 1 kill matched no boss (Ragnaros)", or '' for none. */
function ledgerPreview(kills: ExportKill[]): string {
  const unmatched = kills.filter((k) => k.bossId === null).map((k) => k.name);
  const parts: string[] = [];
  const matched = kills.length - unmatched.length;
  if (matched) parts.push(`${plural(matched, 'kill')} for the progress ledger`);
  if (unmatched.length) {
    parts.push(`${plural(unmatched.length, 'kill')} matched no boss (${unmatched.join(', ')})`);
  }
  return parts.join('; ');
}

/** "2 first kills on the ledger; 1 kill matched no boss (Ragnaros)", or '' for none. */
function ledgerNote(ledger: LedgerKill[]): string {
  const named = (outcome: LedgerKill['outcome']) =>
    ledger.filter((k) => k.outcome === outcome).map((k) => k.name);
  const parts: string[] = [];
  const first = named('first');
  if (first.length) parts.push(`${plural(first.length, 'first kill')} on the ledger`);
  const again = named('again').length;
  if (again) parts.push(`${plural(again, 'kill')} logged behind earlier first kills`);
  const unmatched = named('unmatched');
  if (unmatched.length) {
    parts.push(`${plural(unmatched.length, 'kill')} matched no boss (${unmatched.join(', ')})`);
  }
  const refused = ledger.filter((k) => k.outcome === 'refused');
  if (refused.length) {
    parts.push(
      `${plural(refused.length, 'kill')} not recorded (${refused.map((k) => `${k.name}: ${k.detail}`).join(', ')})`,
    );
  }
  return parts.join('; ');
}

/** Puts each matched kill on the progress ledger through kill-record, as the officer recording. */
async function recordKills(
  kills: ExportKill[],
  event: RaidEvent,
  caller: Caller,
  deps: RaidsDeps,
): Promise<LedgerKill[]> {
  const ledger: LedgerKill[] = [];
  for (const kill of kills) {
    if (kill.raidId === null || kill.bossId === null) {
      ledger.push({ ...kill, outcome: 'unmatched', detail: null });
      continue;
    }
    const result = await deps.raidProgress.recordKill(caller, {
      raidId: kill.raidId,
      bossId: kill.bossId,
      // A retail raid's kills count on its difficulty's ledger (until the addon records it, B6).
      ...(event.difficulty ? { difficulty: event.difficulty } : {}),
      killedAt: kill.killedAt,
      note: `From the addon export for ${event.name}`.slice(0, 200),
    });
    if (!result.success) {
      ledger.push({ ...kill, outcome: 'refused', detail: result.error?.message ?? null });
      continue;
    }
    const { first, duplicate } = result.data!;
    const outcome = duplicate ? 'duplicate' : first ? 'first' : 'again';
    ledger.push({ ...kill, outcome, detail: null });
  }
  return ledger;
}

export const raidExportCheck = command({
  name: 'raid-export-check',
  description:
    'Read a raid export string from the Vintage addon and match it to the raid: who was seen in ' +
    'each snapshot, the loot, who was not signed up, and who signed up but was not seen. ' +
    'Records nothing. Pass eventId to check it against a raid the export does not name. Pass ' +
    'subRaid (#418) once the raid is split, to check it against that sub-raid’s own roster.',
  tier: 'leader',
  input: exportInput,
  handler: async (input, { guildId, deps }) => {
    const read = await readExport(input, guildId, deps);
    if (failed(read)) return read;
    return success(read.check, { reasoning: summarize(read.check) });
  },
});

const notMatched = () =>
  error('RAID_NOT_MATCHED', 'This export doesn’t name a raid in this guild', {
    suggestion: 'Pass the eventId of the raid it belongs to (raid-list shows recent raids)',
    retryable: false,
  });

/** Every other sub-raid (#418) already has its own record; true for an unsplit raid. */
async function othersRecorded(
  event: RaidEvent,
  subRaid: number | null,
  guildId: string,
  deps: RaidsDeps,
): Promise<boolean> {
  if (subRaid === null) return true;
  const others = Array.from({ length: event.subRaidCount ?? 0 }, (_, i) => i + 1).filter(
    (n) => n !== subRaid,
  );
  const records = await Promise.all(others.map((n) => deps.raids.getRecord(guildId, event.id, n)));
  return records.every((r) => r !== null);
}

/** "3 loot council awards (1 unverified)", or '' for none. */
function awardsNote(awards: { verified: boolean }[]): string {
  if (!awards.length) return '';
  const unverified = awards.filter((a) => !a.verified).length;
  return (
    `, ${plural(awards.length, 'loot council award')}` +
    (unverified ? ` (${unverified} unverified)` : '')
  );
}

/** "12 attended, 2 drops; replaces the export recorded before; completes MC nights". */
function describeRecord(
  eventName: string,
  attendedCount: number,
  dropCount: number,
  awards: { verified: boolean }[],
  replacesPrevious: boolean,
  completes: boolean,
): string {
  return (
    `${attendedCount} attended, ${plural(dropCount, 'drop')}${awardsNote(awards)}` +
    (replacesPrevious ? '; replaces the export recorded before' : '') +
    (completes ? `; completes ${eventName}` : '')
  );
}

/** Why an export can't be recorded against this raid, or null when it can. */
function refusal(event: RaidEvent, exported: RaidExport, at: number): CommandResult | null {
  if (event.status === 'cancelled') {
    return error('RAID_CANCELLED', `${event.name} was cancelled`, {
      suggestion: 'Pass the eventId of the raid the export belongs to',
      retryable: false,
    });
  }
  if (event.startsAt > at) {
    return error('RAID_NOT_STARTED', `${event.name} hasn't started yet`, {
      suggestion: 'Record the export after the raid, or pass the eventId of the raid it was',
      retryable: false,
    });
  }
  if (!exported.attendance.length) {
    return error('EXPORT_EMPTY', 'This export has no attendance snapshots', {
      suggestion: 'Take at least one attendance snapshot in the addon, then export again',
      retryable: false,
    });
  }
  return null;
}

export const raidExportRecord = command({
  name: 'raid-export-record',
  description:
    'Record a raid export string from the Vintage addon: who attended (anyone in a snapshot) and ' +
    'what dropped, under the raid’s loot method, and the loot council’s awards when the export ' +
    'carries them (RCLootCouncil’s, for loot-history; an award the game saw no drop for is kept ' +
    'as unverified). Completes the raid if it isn’t already. For a ' +
    'raid, each boss killed goes on the progress ledger (kill-record), matched by encounter id or ' +
    'name; a kill that matches no boss is listed. Shows the check first; confirm to record. A different ' +
    'export for the same raid replaces the earlier one; the same export again changes nothing. ' +
    'Pass eventId when the export names no raid. Pass subRaid (#418) once the raid is split; each ' +
    'sub-raid keeps its own record, so recording one never replaces another’s, and the event ' +
    'completes only once every sub-raid is recorded.',
  tier: 'officer',
  destructive: true,
  input: exportInput,
  handler: async (input, { caller, guildId, deps, dryRun, now }) => {
    const read = await readExport(input, guildId, deps);
    if (failed(read)) return read;
    const { exported, event, signups, subRaid, check } = read;

    if (!event) return notMatched();
    const refused = refusal(event, exported, now());
    if (refused) return refused;

    const raid = { id: event.id, name: event.name, startsAt: event.startsAt, status: event.status };
    const previous = await deps.raids.getRecord(guildId, event.id, subRaid);
    const key = exportKey(exported);
    const subRaidLabel = subRaid !== null ? ` (Raid ${subRaid} of ${event.subRaidCount})` : '';
    if (previous?.exportKey === key) {
      return success(
        { event: raid, unchanged: true, record: previous },
        {
          reasoning: `${event.name}${subRaidLabel} already has this export recorded; nothing changed`,
        },
      );
    }

    const recordedAt = now();
    const attendance = attendanceFrom(exported, check, signups);
    const drops = dropsFrom(check, event, signups, recordedAt);
    const awards = awardsFrom(check, signups, recordedAt);
    // Split (#418): the event completes only once every sub-raid is recorded, this one included.
    const completes = isLive(event) && (await othersRecorded(event, subRaid, guildId, deps));
    // Only raids have a progress ledger; a dungeon's bosses aren't on it.
    const raids = raidsFor(flavorOf(deps));
    const kills = kindOf(event) === 'raid' ? killsFrom(check, raids) : [];
    const what = describeRecord(
      event.name,
      attendance.length,
      drops.length,
      awards,
      previous !== null,
      completes,
    );
    if (dryRun) {
      const ledger = ledgerPreview(kills);
      return success(
        {
          event: raid,
          unchanged: false,
          replaces: previous,
          completes,
          attendance,
          drops,
          awards,
          kills,
          check,
        },
        {
          reasoning: `Records ${event.name}${subRaidLabel}: ${what}${ledger ? `; ${ledger}` : ''}`,
        },
      );
    }

    const record = await deps.raids.putRecord(
      {
        guildId,
        eventId: event.id,
        subRaid,
        exportKey: key,
        exporter: exported.exporter,
        exportedAt: exported.exportedAt * 1000,
        addonVersion: exported.addonVersion,
        snapshots: exported.attendance.length,
        attended: attendance.length,
        drops: drops.length,
        recordedAt,
        recordedBy: caller.memberId ?? caller.surface,
        bosses: tallyBosses(exported, check, raids, event),
      },
      attendance.map((a) => ({ ...a, subRaid })),
    );
    // Like the record and attendance, a split raid's drops are replaced per sub-raid (#430).
    await deps.raidLoot.replaceDrops(guildId, event.id, drops, subRaid);
    // Replaced the same way, so a second paste never doubles them; an export without awards
    // clears what an earlier one of this raid brought in.
    await deps.raidLoot.replaceImportedAwards(guildId, event.id, awards, subRaid);
    const ledger = await recordKills(kills, event, caller, deps);
    const attendees = attendeesOf(attendance);
    if (completes) {
      await deps.raids.updateEvent(guildId, event.id, { status: 'completed' });
      await deps.events.emit(guildId, 'raid-completed', {
        eventId: event.id,
        scheduleId: event.scheduleId,
        startsAt: event.startsAt,
        attendees,
      });
    }
    const note = ledgerNote(ledger);
    await deps.events.emit(guildId, 'raid-recorded', {
      eventId: event.id,
      attendees,
      drops: drops.length,
      replaced: previous !== null,
    });
    return success(
      {
        event: { ...raid, status: completes ? ('completed' as const) : event.status },
        unchanged: false,
        record,
        attendance,
        drops,
        awards,
        ledger,
        warnings: check.warnings,
      },
      { reasoning: `Recorded ${event.name}${subRaidLabel}: ${what}${note ? `; ${note}` : ''}` },
    );
  },
});

export const attendanceList = command({
  name: 'attendance-list',
  description:
    'Who attended a raid, as recorded from the addon export (raid-export-record): each person ' +
    'seen, how many snapshots they were in and which, and their signup when they had one. ' +
    'Empty until an officer records the raid. `records` lists one entry per sub-raid (#418) ' +
    'once it’s split, else the one record also given as `record`.',
  tier: 'recruit',
  input: z.object({ eventId: z.string().min(1) }),
  handler: async ({ eventId }, { guildId, deps }) => {
    const event = await deps.raids.getEvent(guildId, eventId);
    if (!event) return eventNotFound();
    const records = await deps.raids.listRecords(guildId, eventId);
    const record = records.find((r) => (r.subRaid ?? null) === null) ?? null;
    const attendance = records.length ? await deps.raids.listAttendance(guildId, eventId) : [];
    return success(
      { eventId, record, records, attendance },
      {
        reasoning: records.length
          ? `${event.name}: ${attendance.length} attended`
          : `${event.name} has no recorded attendance yet`,
      },
    );
  },
});
