import type { LogRaiderTotals } from '@vintage/logs/contract';
import { describe, expect, it } from 'vitest';
import { pickStandouts, type StandoutRaider } from '../src/domain/recap-standouts';

/** Ten raiders who all did about the same, and whatever the test says they did differently. */
function raid(
  different: Record<number, Partial<StandoutRaider>> = {},
  all: Partial<StandoutRaider> = {},
): StandoutRaider[] {
  return Array.from({ length: 10 }, (_, i) => ({
    name: `r${i}`,
    fights: 10,
    player: i,
    bossDamage: 1_000_000 + i * 10_000,
    addDamage: 200_000 + i * 1000,
    healing: 10_000 + i,
    damageTaken: 50_000 + i,
    avoidable: 4000 + i * 100,
    casts: 1000 + i * 10,
    potions: 3,
    healingItems: 1,
    bombs: 1,
    consumables: 9,
    consumablesAtOnce: 4,
    deaths: 3 + i,
    earlyDeaths: 2,
    dispels: 0,
    interrupts: 0,
    dealtToRaiders: null,
    takenFromRaiders: null,
    ...all,
    ...different[i],
  }));
}
const pick = (raiders: StandoutRaider[], before: LogRaiderTotals[] = []) =>
  pickStandouts(raiders, before, (name) => ({
    name,
    class: null,
    memberId: null,
    discordId: null,
    displayName: null,
  })).map(({ title, detail, scores }) => ({
    title,
    detail,
    scores: scores.map((s) => [s.value, ...s.who.map((w) => w.name)]),
  }));
const titled = (title: string, raiders: StandoutRaider[]) =>
  pick(raiders).find((c) => c.title === title);

describe('standouts', () => {
  it('has Cockroach on every raid and no more than eight cards', () => {
    const cards = pick(raid({ 1: { casts: 9000 }, 2: { potions: 30 }, 3: { bombs: 30 } }));
    expect(cards.length).toBeLessThanOrEqual(8);
    expect(cards.find((c) => c.title === 'Cockroach')).toEqual({
      title: 'Cockroach',
      detail: 'Fewest deaths. Average for the raid was 8.',
      scores: [['3', 'r0']],
    });
    expect(pick([])).toEqual([]);
  });

  it('has no card for the main tank taking the most damage', () => {
    const same = raid({ 4: { damageTaken: 5_000_000 } });
    expect(pick(same)).toEqual(pick(raid()));
  });

  it('never counts the same potions or bombs on two cards', () => {
    const counted = [
      'Most bombs',
      'Most potions and runes',
      'Most healing potions and healthstones',
    ];
    const titles = (different: Partial<StandoutRaider>) =>
      pick(raid({ 1: different })).map((c) => c.title);
    for (const different of [
      { consumables: 60, potions: 20 },
      { consumables: 30, potions: 30 },
      { consumables: 60, healingItems: 20 },
      { consumables: 60, bombs: 20 },
    ]) {
      const shown = titles(different);
      expect(shown.some((t) => t.startsWith('Most') && /consumables|potions|bombs/.test(t))).toBe(
        true,
      );
      if (shown.includes('Most consumables used')) {
        expect(shown.filter((t) => counted.includes(t))).toEqual([]);
      }
    }
    expect(titles({ consumables: 60 })).toContain('Most consumables used');
  });

  it('breaks a big Cockroach tie by damage taken, and skips who left early', () => {
    const tied = raid({ 4: { damageTaken: 10 }, 5: { damageTaken: 1, fights: 3 } }, { deaths: 0 });
    expect(titled('Cockroach', tied)).toEqual({
      title: 'Cockroach',
      detail: '9 raiders never died. Least damage taken breaks the tie.',
      scores: [['0', 'r4']],
    });
  });

  it('gives the next two numbers for what few raiders do, and never a zero', () => {
    const dispels = (...n: number[]) =>
      titled('Most dispels', raid(Object.fromEntries(n.map((d, i) => [i, { dispels: d }]))));
    expect(dispels(97, 66, 62)?.detail).toBe('Next were 66 and 62.');
    expect(dispels(20)?.detail).toBe('Nobody else had any.');
    expect(dispels(11, 10, 2)).toMatchObject({
      detail: 'Next was 2.',
      scores: [
        ['11', 'r0'],
        ['10', 'r1'],
      ],
    });
  });

  it('leaves out a number most of the raid shares', () => {
    expect(titled('Most consumables at once', raid())).toBeUndefined();
  });

  it('gives a raider two cards at most, besides Cockroach', () => {
    const cards = pick(
      raid({ 0: { casts: 9000, bombs: 40, interrupts: 40, addDamage: 9_000_000, deaths: 0 } }),
    );
    const on = cards.filter((c) => c.scores.some(([, ...who]) => who.includes('r0')));
    expect(on.map((c) => c.title)).toContain('Cockroach');
    expect(on).toHaveLength(3);
  });

  it('shows both mind control cards whenever there was any', () => {
    const cards = pick(
      raid(
        {
          1: { dealtToRaiders: 18_100 },
          2: { dealtToRaiders: 16_000, takenFromRaiders: 5697 },
          3: { takenFromRaiders: 32_800 },
        },
        { dealtToRaiders: 0, takenFromRaiders: 0 },
      ),
    );
    expect(cards.find((c) => c.title === 'Friendly fire')).toEqual({
      title: 'Friendly fire',
      detail: 'Most damage to other raiders during mind control. Next was 16k.',
      scores: [['18.1k', 'r1']],
    });
    expect(cards.find((c) => c.title === 'Raid Piñata')).toMatchObject({
      detail: 'Most damage taken from other raiders during mind control. Next was 5.7k.',
    });
    expect(pick(raid()).map((c) => c.title)).not.toContain('Friendly fire');
  });

  it('celebrates staying clean only when few did', () => {
    const clean = { avoidable: 0, deaths: 0 };
    expect(titled('No avoidable hits or deaths', raid({ 0: clean, 1: clean }))).toEqual({
      title: 'No avoidable hits or deaths',
      detail: 'Average for the raid was 3.6k damage.',
      scores: [['0', 'r0', 'r1']],
    });
    expect(titled('No avoidable hits or deaths', raid({}, clean))).toBeUndefined();
  });
});
