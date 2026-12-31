// Raid groups for the weekly recap: the main raid, its two halves on a split 10-player night, and
// the OnO raid. A half mixes most of its people each week but keeps its tanks and healers, so each
// recorded raid goes to the group whose core turned up. Pure: no store.
import type { RaidEvent } from '../contract';

export const RAID_GROUP_NAME_MAX = 40;
/** A core is a group's regular tanks and healers. */
export const RAID_GROUP_CORE_MAX = 15;

export interface RaidGroup {
  id: string;
  guildId: string;
  name: string;
  /** One Night Only: its raids go under the OnO Raiders heading, never the main raid's. */
  ono: boolean;
  /** The recurring raids this group runs. Empty: its raids are found by its core alone. */
  scheduleIds: string[];
  /** Member ids who are always in this group. Empty: everyone in its recurring raids. */
  coreMemberIds: string[];
  createdBy: string;
  createdAt: number;
  updatedAt: number;
}

/** An officer's pick of the group that ran a raid, or one half of a split one. */
export interface RaidGroupPick {
  /** Null for the whole raid. */
  subRaid: number | null;
  groupId: string;
}

/** Names compare without case or extra spaces. */
export const raidGroupKey = (name: string): string =>
  name.trim().toLowerCase().replace(/\s+/g, ' ');

/** One recorded raid, or one half of a split one, and the members who were in it. */
export interface GroupedRun {
  subRaid: number | null;
  memberIds: readonly string[];
}

export interface RunGroup {
  subRaid: number | null;
  /** Null when no group fits, or two fit equally well: an officer picks. */
  group: RaidGroup | null;
  /** Every group it could be is an OnO group, so it's an OnO raid even before a pick. */
  ono: boolean;
}

const coreThere = (group: RaidGroup, run: GroupedRun): number => {
  const there = new Set(run.memberIds);
  return group.coreMemberIds.filter((id) => there.has(id)).length;
};

interface Score {
  run: GroupedRun;
  group: RaidGroup;
  count: number;
}

/** The highest score that no other run or group ties, or null. */
function clearest(scores: readonly Score[]): Score | null {
  const best = Math.max(0, ...scores.map((s) => s.count));
  const top = scores.filter((s) => s.count === best);
  return (
    top.find((s) => !top.some((o) => o !== s && (o.run === s.run || o.group === s.group))) ?? null
  );
}

/** Each half to the group with the most of its core there; no group gets two halves. */
function matchHalves(scores: readonly Score[], taken: Set<string>): Map<GroupedRun, RaidGroup> {
  const found = new Map<GroupedRun, RaidGroup>();
  for (;;) {
    const next = clearest(scores.filter((s) => !found.has(s.run) && !taken.has(s.group.id)));
    if (!next) return found;
    found.set(next.run, next.group);
    taken.add(next.group.id);
  }
}

/**
 * Which group ran each part of a raid. An officer's pick wins. A whole raid goes to its schedule's
 * one group with no core, else to the group with the most of its core there. A half always goes by
 * core; a tie, or a half no core turned up for, is left for an officer.
 */
export function groupRuns(
  event: Pick<RaidEvent, 'scheduleId' | 'raidGroupPicks'>,
  runs: readonly GroupedRun[],
  groups: readonly RaidGroup[],
): RunGroup[] {
  const scheduled = groups.filter(
    (g) => event.scheduleId !== null && g.scheduleIds.includes(event.scheduleId),
  );
  const candidates = scheduled.length ? scheduled : groups;
  const withCore = candidates.filter((g) => g.coreMemberIds.length > 0);
  const everyone = scheduled.filter((g) => g.coreMemberIds.length === 0);
  const only = everyone.length === 1 ? (everyone[0] ?? null) : null;

  const picked = new Map<GroupedRun, RaidGroup>();
  for (const run of runs) {
    const pick = event.raidGroupPicks?.find((p) => p.subRaid === run.subRaid);
    const group = pick && groups.find((g) => g.id === pick.groupId);
    if (group) picked.set(run, group);
  }
  const scoresOf = (run: GroupedRun): Score[] =>
    withCore
      .map((group) => ({ run, group, count: coreThere(group, run) }))
      // A raid on no group's schedule needs half a core, so a pick-up night isn't claimed.
      .filter(({ group, count }) =>
        scheduled.length ? count > 0 : count * 2 >= group.coreMemberIds.length,
      );
  const halves = matchHalves(
    runs.filter((run) => run.subRaid !== null && !picked.has(run)).flatMap(scoresOf),
    new Set([...picked].filter(([run]) => run.subRaid !== null).map(([, group]) => group.id)),
  );
  const groupOf = (run: GroupedRun): RaidGroup | null => {
    const pick = picked.get(run);
    if (pick) return pick;
    if (run.subRaid === null) return only ?? clearest(scoresOf(run))?.group ?? null;
    return halves.get(run) ?? (withCore.length ? null : only);
  };
  const allOno = scheduled.length > 0 && scheduled.every((g) => g.ono);
  return runs.map((run) => {
    const group = groupOf(run);
    return { subRaid: run.subRaid, group, ono: group ? group.ono : allOno };
  });
}
