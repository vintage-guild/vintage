// `/recap/example`: one week's recap with its log results, for raiders to comment on until the site
// reads logs itself. Nothing links to it. Delete this and `content/recap-example.ts` after that.
import {
  EXAMPLE_LOGS,
  EXAMPLE_ONYXIA,
  EXAMPLE_ONYXIA_ITEMS,
  type ExampleLog,
} from './content/recap-example';
import type { RecapPageData, RecapPageRaid } from './pages/recap';

export { EXAMPLE_WEEK } from './content/recap-example';

/** A raid with the example's log results. Parses are left out once the team has changed. */
function logged(raid: RecapPageRaid, log: ExampleLog): RecapPageRaid {
  const same = raid.team.map((p) => p.class).join() === log.classes.join();
  return {
    ...raid,
    unlogged: false,
    bosses: log.bosses,
    lessons: log.lessons,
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

/** The week as the site has it, with the results of any raid whose log it hasn't read. */
export function withExampleLogs(week: RecapPageData): RecapPageData {
  const makeUps = new Set(week.raids.filter(isMakeUp).map((r) => r.eventId));
  const data = {
    ...week,
    raids: week.raids.filter((r) => !isMakeUp(r)),
    bis: week.bis.filter((win) => !win.run || !makeUps.has(win.run.eventId)),
  };
  const raids = data.raids.map((raid) => {
    const log = EXAMPLE_LOGS.find((l) => l.place === raid.place && l.half === raid.half);
    return log && raid.unlogged ? logged(raid, log) : raid;
  });
  const first = raids.findIndex((r) => r.half !== null);
  const halves = data.raids.filter((r) => r.half !== null);
  if (!halves[0] || raids.some((r) => r.art === 'onyxias-lair')) return { ...data, raids };
  const onyxia = logged(
    {
      ...halves[0],
      name: 'Onyxia’s Lair',
      place: 'Onyxia’s Lair',
      half: null,
      subRaid: null,
      art: 'onyxias-lair',
      team: halves.flatMap((r) => r.team).sort((a, b) => a.name.localeCompare(b.name)),
    },
    EXAMPLE_ONYXIA,
  );
  raids.splice(first, 0, onyxia);
  const bis = data.bis.map((win) =>
    win.run || win.ono || !EXAMPLE_ONYXIA_ITEMS.includes(win.itemId)
      ? win
      : { ...win, run: { eventId: onyxia.eventId, subRaid: null, place: onyxia.place } },
  );
  return { ...data, raids, bis };
}
