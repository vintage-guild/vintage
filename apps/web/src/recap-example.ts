// `/recap/example`: one week's recap with its log results, for raiders to comment on until the site
// reads logs itself. Nothing links to it. Delete this and `content/recap-example.ts` after that.
import {
  EXAMPLE_LOGS,
  EXAMPLE_ONYXIA,
  EXAMPLE_ONYXIA_GUESTS,
  EXAMPLE_ONYXIA_ITEMS,
  type ExampleLog,
} from './content/recap-example';
import type { RecapPageData, RecapPageRaid, RosterName } from './pages/recap';

export { EXAMPLE_WEEK } from './content/recap-example';

/** A raid with the example's log results. Parses are left out once the team has changed. */
function logged(raid: RecapPageRaid, log: ExampleLog): RecapPageRaid {
  const same = raid.team.map((p) => p.class).join() === log.classes.join();
  return {
    ...raid,
    unlogged: false,
    bosses: log.bosses,
    lessons: log.lessons,
    standouts: same
      ? log.standouts.map((standout) => ({
          ...standout,
          scores: standout.scores.map(({ value, seats }) => ({
            value,
            who: seats.flatMap((seat) => raid.team[seat] ?? []),
          })),
        }))
      : [],
    highlights: {
      lines: log.lines,
      times: log.times,
      parses: log.parses.flatMap(({ seat, bests }) => {
        const raider = raid.team[seat];
        const [top, ...others] = bests.map((best) => ({ ...best, url: null }));
        return same && raider && top ? [{ ...raider, ...top, others }] : [];
      }),
    },
  };
}

/** Monday's make-up in Barrow Deeps. The guild master left it and its loot out of the example. */
const isMakeUp = (r: RecapPageRaid) => r.place === 'Barrow Deeps' && r.half === null;

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

/** The week as the site has it, with the results of any raid whose log it hasn't read. */
export function withExampleLogs(
  week: RecapPageData,
  roster: readonly RosterName[] = [],
): RecapPageData {
  const makeUps = new Set(week.raids.filter(isMakeUp).map((r) => r.eventId));
  const data = {
    ...week,
    raids: week.raids.filter((r) => !isMakeUp(r)),
    bis: week.bis.filter((win) => !win.run || !makeUps.has(win.run.eventId)),
    disenchanted: week.disenchanted?.filter((d) => !d.eventId || !makeUps.has(d.eventId)),
  };
  const raids = data.raids.map((raid) => {
    const log = EXAMPLE_LOGS.find((l) => l.place === raid.place && l.half === raid.half);
    return log && raid.unlogged ? logged(raid, log) : raid;
  });
  const first = raids.findIndex((r) => r.half !== null);
  const halves = data.raids.filter((r) => r.half !== null);
  if (!halves[0] || raids.some((r) => r.art === 'onyxias-lair')) return { ...data, raids };
  const halvesThere = logged(
    {
      ...halves[0],
      name: 'Onyxia’s Lair',
      place: 'Onyxia’s Lair',
      half: null,
      subRaid: null,
      art: 'onyxias-lair',
      team: halves.flatMap((r) => r.team).sort(byName),
    },
    EXAMPLE_ONYXIA,
  );
  const guests = roster
    .filter((r) => EXAMPLE_ONYXIA_GUESTS.includes(r.id))
    .map((r) => ({
      name: `${r.name} ${r.surname}`.trim(),
      class: r.className?.toLowerCase() ?? null,
    }));
  // Added last, since the example's places are counted in the two halves.
  const onyxia = { ...halvesThere, team: [...halvesThere.team, ...guests].sort(byName) };
  raids.splice(first, 0, onyxia);
  const bis = data.bis.map((win) =>
    win.run || !EXAMPLE_ONYXIA_ITEMS.includes(win.itemId)
      ? win
      : {
          ...win,
          ono: false,
          run: { eventId: onyxia.eventId, subRaid: null, place: onyxia.place },
        },
  );
  return { ...data, raids, bis };
}
