import { describe, expect, it } from 'vitest';
import { EXAMPLE_LOGS, EXAMPLE_ONYXIA, EXAMPLE_ONYXIA_GUESTS } from './content/recap-example';
import type { RecapPageData, RecapPageRaid } from './pages/recap';
import { withExampleLogs } from './recap-example';

const [hyjal, team1, team2] = EXAMPLE_LOGS;

/** A team with the classes the example counted. */
const teamFor = (log: { classes: string[] }) =>
  log.classes.map((cls, i) => ({ name: `Raider ${String(i).padStart(2, '0')}`, class: cls }));

const raid = (over: Partial<RecapPageRaid>): RecapPageRaid => ({
  eventId: 'e',
  subRaid: null,
  place: 'Hyjal Summit',
  name: 'Raid night',
  half: null,
  unlogged: true,
  startsAt: 0,
  group: null,
  ono: false,
  bosses: null,
  art: null,
  team: [],
  logUrl: null,
  highlights: { lines: [], times: [], parses: [] },
  lessons: [],
  ...over,
});

const week = (): RecapPageData => ({
  week: '2027-01-01',
  dates: 'Dec 25 to Jan 1',
  postsAt: 0,
  posted: false,
  raids: [
    raid({ team: teamFor(hyjal!) }),
    raid({
      eventId: 's',
      place: 'Barrow Deeps',
      half: 'Team 1',
      subRaid: 1,
      team: teamFor(team1!),
    }),
    raid({
      eventId: 's',
      place: 'Barrow Deeps',
      half: 'Team 2',
      subRaid: 2,
      team: teamFor(team2!),
    }),
  ],
  firstKills: [],
  bis: [279033, 1].map((itemId) => ({
    winner: 'Raider 01',
    class: null,
    ono: false,
    itemId,
    itemName: 'Helm',
    quality: null,
    iconUrl: null,
    run: null,
  })),
  others: [],
});

describe('the example recap', () => {
  it('adds the log results to the week’s raids, and Onyxia with her loot', () => {
    const { raids, bis } = withExampleLogs(week());
    expect(raids.map((r) => [r.place, r.half, r.unlogged])).toEqual([
      ['Hyjal Summit', null, false],
      ['Onyxia’s Lair', null, false],
      ['Barrow Deeps', 'Team 1', false],
      ['Barrow Deeps', 'Team 2', false],
    ]);
    expect(raids[0]!.highlights.parses).toHaveLength(hyjal!.parses.length);
    expect(bis.map((w) => w.run?.place ?? null)).toEqual(['Onyxia’s Lair', null]);
  });

  it('has the OnO Raiders who came to Onyxia, and their loot, with everyone else', () => {
    const won = week();
    won.bis[0]!.ono = true;
    const roster = [EXAMPLE_ONYXIA_GUESTS[0]!, 'other'].map((id) => ({
      id,
      name: id === 'other' ? 'Nobody' : 'Abel',
      surname: 'Vale',
      className: 'Druid',
      profileUrl: null,
    }));
    const { raids, bis } = withExampleLogs(won, roster);
    expect(raids[1]!.team[0]).toEqual({ name: 'Abel Vale', class: 'druid' });
    expect(raids[1]!.team).toHaveLength(team1!.classes.length + team2!.classes.length + 1);
    expect(bis[0]).toMatchObject({ ono: false, run: { place: 'Onyxia’s Lair' } });
  });

  it('never gives a parse to someone else when the team has changed', () => {
    const moved = week();
    moved.raids[0]!.team.push({ name: 'Zed', class: null });
    moved.raids[2]!.team.reverse();
    const { raids } = withExampleLogs(moved);
    expect([raids[0], raids[3]].map((r) => r!.highlights.parses)).toEqual([[], []]);
    expect([raids[0], raids[3]].map((r) => r!.standouts)).toEqual([[], []]);
  });

  it('has four to eight standouts a raid, with a raider for every one that isn’t a count', () => {
    for (const { standouts, classes } of [...EXAMPLE_LOGS, EXAMPLE_ONYXIA]) {
      expect(standouts.length).toBeLessThanOrEqual(8);
      expect(standouts.length).toBeGreaterThanOrEqual(4);
      expect(standouts.filter((s) => s.title === 'Cockroach')).toHaveLength(1);
      for (const { seats, value } of standouts.flatMap((s) => s.scores)) {
        expect(seats.length > 0).toBe(!value.includes(' of '));
        expect(seats.every((seat) => seat < classes.length)).toBe(true);
      }
    }
    const [first] = withExampleLogs(week()).raids[0]!.standouts!;
    expect(first!.scores).toEqual(
      hyjal!.standouts[0]!.scores.map(({ value, seats }) => ({
        value,
        who: seats.map((seat) => teamFor(hyjal!)[seat]),
      })),
    );
  });

  it('gives each number its own raider when a standout has more than one', () => {
    const several = [...EXAMPLE_LOGS, EXAMPLE_ONYXIA]
      .flatMap((log) => log.standouts)
      .filter((s) => s.scores.length > 1);
    expect(several.map((s) => s.title)).toEqual(['Most interrupts', 'Most dispels']);
    for (const { scores } of several) expect(scores.map((s) => s.seats.length)).toEqual([1, 1]);
  });

  it('leaves out the Barrow Deeps make-up and its loot', () => {
    const extra = week();
    extra.raids.push(raid({ eventId: 'm', place: 'Barrow Deeps' }));
    extra.bis.push({
      ...extra.bis[1]!,
      run: { eventId: 'm', subRaid: null, place: 'Barrow Deeps' },
    });
    extra.disenchanted = [
      { eventId: 'm', ono: false },
      { eventId: 's', ono: false },
    ];
    expect(withExampleLogs(extra)).toEqual({
      ...withExampleLogs(week()),
      disenchanted: [{ eventId: 's', ono: false }],
    });
  });

  it('only adds standouts once the site has read the logs', () => {
    const read = week();
    for (const r of read.raids) r.unlogged = false;
    const guest = { name: 'Abel Vale', class: 'druid' };
    const [hyjalRaid, half1, half2] = read.raids;
    const onyxia = raid({
      place: "Onyxia's Lair",
      art: 'onyxias-lair',
      unlogged: false,
      team: [guest, ...half1!.team, ...half2!.team],
    });
    read.raids = [hyjalRaid!, onyxia, half1!, half2!];
    const example = withExampleLogs(week()).raids;
    const { raids } = withExampleLogs(read);
    expect(raids.map(({ standouts, ...rest }) => rest)).toEqual(read.raids);
    for (const i of [0, 2, 3]) expect(raids[i]!.standouts).toEqual(example[i]!.standouts);
    expect(raids.map((r) => r.standouts!.length)).toEqual(example.map((r) => r.standouts!.length));
  });

  it('holds no names or report links', () => {
    for (const log of [...EXAMPLE_LOGS, EXAMPLE_ONYXIA]) {
      for (const p of log.parses) expect(Object.keys(p)).toEqual(['seat', 'bests']);
      expect(JSON.stringify(log)).not.toContain('http');
    }
  });
});
