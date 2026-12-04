// Generate groups with comp rules (#421): the guild's party priorities, boss needs that pull from
// Standby, roster specs (#411), and holdings, run through draftRoster and roster-draft.
import type { Need } from '@vintage/comp-solver';
import { fixedClock, makeCaller, TEST_GUILD_ID, testRegistry } from '@vintage/testing';
import { roleFor, type WowClass } from '@vintage/wow-data';
import { describe, expect, it } from 'vitest';
import { raidsCommands } from '../src/commands';
import { holdingsFor } from '../src/commands/roster';
import {
  draftRoster,
  needsFor,
  professionId,
  professionsByCharacterFrom,
  type RaidEvent,
  type Signup,
} from '../src/contract';
import type { RaidsDeps } from '../src/store';
import { createMemoryRaidsArmory, createMemoryRaidsDeps } from '../src/testing';

const G = TEST_GUILD_ID;

function signup(id: string, classSpec: string, more: Partial<Signup> = {}): Signup {
  const [cls, spec] = classSpec.split('/') as [WowClass, string];
  return {
    id,
    guildId: G,
    eventId: 'e1',
    memberId: `m-${id}`,
    characterId: `c-${id}`,
    characterName: id,
    class: cls,
    spec,
    role: roleFor(cls, spec)!,
    alsoRoles: [],
    status: 'accepted',
    lateMinutes: null,
    note: null,
    signedUpAt: 0,
    updatedAt: 0,
    updatedBy: null,
    roster: 'pending',
    group: null,
    queued: false,
    promotedAt: null,
    ...more,
  };
}

const RAID_20: Pick<RaidEvent, 'kind' | 'size' | 'roleTargets'> = {
  kind: 'raid',
  size: 20,
  roleTargets: null,
};
const noRanks = new Map();

/** Seventeen going, with the raid buffs (a Druid, a Priest, a Mage) but no Shaman. */
const going17 = (): Signup[] => [
  signup('w1', 'warrior/protection'),
  signup('w2', 'warrior/protection'),
  signup('w3', 'warrior/protection'),
  signup('pr1', 'priest/holy'),
  signup('pr2', 'priest/holy'),
  signup('dr1', 'druid/restoration'),
  signup('pa1', 'paladin/holy'),
  ...['m1', 'm2', 'm3', 'm4'].map((id) => signup(id, 'mage/frost')),
  ...['ro1', 'ro2', 'ro3'].map((id) => signup(id, 'rogue/combat')),
  ...['wl1', 'wl2', 'wl3'].map((id) => signup(id, 'warlock/destruction')),
];

const TREMOR: Need = {
  id: 'tremor',
  label: 'Tremor Totem',
  sources: [{ buff: 'tremor-totem' }],
  groups: 'every',
  seats: true,
};

describe('draftRoster (#421)', () => {
  it('pulls a Shaman who picked Standby for a fear boss, never one a leader benched', () => {
    const signups = [
      ...going17(),
      signup('sh1', 'shaman/restoration'),
      signup('sh2', 'shaman/enhancement'),
      signup('sh3', 'shaman/elemental'),
      signup('sb-self', 'shaman/elemental', { status: 'bench' }),
      signup('sb-leader', 'shaman/elemental', { roster: 'benched' }),
      signup('maybe', 'shaman/elemental', { status: 'tentative' }),
      signup('late', 'shaman/elemental', { status: 'declined' }),
    ];
    const { comp, selected, draft } = draftRoster(RAID_20, signups, noRanks, {
      needs: needsFor([TREMOR]),
    });
    const ids = selected.map((s) => s.id);
    expect(ids).toContain('sb-self');
    expect(ids).not.toContain('sb-leader');
    expect(ids).not.toContain('maybe');
    expect(ids).toHaveLength(20);
    expect(comp.selected.find((d) => d.signup.id === 'sb-self')?.reason).toBe(
      'provides Tremor Totem (pulled from Standby)',
    );
    const tremor = draft.coverage.filter((c) => c.need === 'tremor');
    expect(tremor.map((c) => c.group)).toEqual([1, 2, 3, 4]);
    expect(tremor.every((c) => c.met)).toBe(true);
    expect(draft.assignments.get('sb-self')).toBeGreaterThan(0);
  });

  it('pulls nobody with only the guild defaults', () => {
    const signups = [...going17(), signup('sb-self', 'shaman/elemental', { status: 'bench' })];
    const { selected } = draftRoster(RAID_20, signups, noRanks);
    expect(selected.map((s) => s.id)).not.toContain('sb-self');
  });

  it('pulls an Engineer from Standby by what their character has', () => {
    const engineer: Need = {
      id: 'engineer',
      label: 'an Engineer',
      sources: [{ profession: 'engineering' }],
      groups: 'raid',
      seats: true,
    };
    const signups = [...going17(), signup('eng', 'rogue/combat', { status: 'bench' })];
    const holdings = (s: Signup) => (s.id === 'eng' ? { professions: ['engineering'] } : undefined);
    const { selected, draft } = draftRoster(RAID_20, signups, noRanks, {
      needs: needsFor([engineer]),
      holdings,
    });
    expect(selected.map((s) => s.id)).toContain('eng');
    expect(draft.coverage.find((c) => c.need === 'engineer')).toMatchObject({
      group: null,
      by: ['eng'],
      met: true,
    });
  });

  it('places by the roster spec: a Shaman a leader switched to Restoration brings Mana Tide', () => {
    const signups = [
      signup('w1', 'warrior/protection'),
      signup('pr1', 'priest/holy'),
      signup('dr1', 'druid/restoration'),
      signup('sh', 'shaman/enhancement', { rosterSpec: 'restoration', rosterRole: 'healer' }),
      signup('m1', 'mage/frost'),
      signup('ro1', 'rogue/combat'),
    ];
    const { draft } = draftRoster({ kind: 'raid', size: 10, roleTargets: null }, signups, noRanks);
    const healerGroup = draft.assignments.get('pr1');
    expect(draft.assignments.get('sh')).toBe(healerGroup);
    expect(draft.coverage.find((c) => c.need === 'mana-tide-totem')).toMatchObject({
      group: healerGroup,
      by: ['sh'],
      met: true,
    });
  });

  it('gives the same groups whatever order the signups come in', () => {
    const signups = [
      ...going17(),
      signup('sh1', 'shaman/restoration'),
      signup('sp1', 'priest/shadow'),
      signup('ret', 'paladin/retribution'),
    ];
    const a = draftRoster(RAID_20, signups, noRanks).draft;
    const b = draftRoster(RAID_20, [...signups].reverse(), noRanks).draft;
    expect(b.groups).toEqual(a.groups);
    expect(b.coverage).toEqual(a.coverage);
  });
});

describe('roster-draft with the guild defaults', () => {
  it('seats the Shadow Priest with the healers and the Ret Paladin with the tanks, and says what is missing', async () => {
    const clock = fixedClock();
    const registry = testRegistry<RaidsDeps>([...raidsCommands], clock);
    const deps = createMemoryRaidsDeps([], []);
    const leader = makeCaller('leader', { memberId: 'leader-1' });
    const created = await registry.execute(
      {
        name: 'raid-create',
        input: {
          name: 'MC',
          instance: 'Molten Core',
          size: 10,
          startsAt: clock.now() + 86_400_000,
        },
        caller: leader,
      },
      deps,
    );
    const raid = created.data as RaidEvent;
    const signups = [
      signup('w1', 'warrior/protection'),
      signup('w2', 'warrior/protection'),
      signup('pr1', 'priest/holy'),
      signup('dr1', 'druid/restoration'),
      signup('sp1', 'priest/shadow'),
      signup('ret', 'paladin/retribution'),
      signup('ro1', 'rogue/combat'),
      signup('m1', 'mage/frost'),
      signup('m2', 'mage/frost'),
      signup('wl1', 'warlock/destruction'),
    ].map((s) => ({ ...s, eventId: raid.id }));
    for (const s of signups) deps.raids.signups.set(s.id, s);

    const result = await registry.execute(
      { name: 'roster-draft', input: { eventId: raid.id }, caller: leader },
      deps,
    );
    expect(result).toMatchObject({ success: true, data: { seated: 10, placed: 10, left: 0 } });
    const groupOf = (id: string) => deps.raids.signups.get(id)?.group;
    expect(groupOf('w1')).toBe(1);
    expect(groupOf('ret')).toBe(1);
    expect(groupOf('sp1')).toBe(groupOf('pr1'));
    expect(groupOf('dr1')).toBe(groupOf('pr1'));
    // No Shaman tonight: the healers have no Mana Spring.
    expect((result.data as { missing: unknown[] }).missing).toContainEqual({
      need: 'mana-spring-totem',
      label: 'Mana Spring Totem',
      group: groupOf('pr1'),
    });
    // No need asks for a profession, so the armory roster isn't read.
    expect(deps.raidArmory.reads).toBe(0);
  });
});

describe('professions from the armory roster (#421)', () => {
  const ENGINEER: Need = {
    id: 'engineer',
    label: 'an Engineer',
    sources: [{ profession: 'engineering' }],
    groups: 'raid',
    seats: true,
  };
  const leader = makeCaller('leader', { memberId: 'leader-1' });

  it('names professions the way needs do, and skips roster entries matched to nobody', () => {
    expect(professionId('Engineering')).toBe('engineering');
    expect(professionId(' First  Aid ')).toBe('first-aid');
    const byCharacter = professionsByCharacterFrom([
      { characterId: 'c-1', professions: [{ name: 'Engineering' }, { name: 'Mining' }] },
      { characterId: null, professions: [{ name: 'Alchemy' }] },
      { characterId: 'c-2', professions: [] },
    ]);
    expect([...byCharacter]).toEqual([
      ['c-1', ['engineering', 'mining']],
      ['c-2', []],
    ]);
  });

  it('reads the roster only when a need asks for a profession', async () => {
    const deps = createMemoryRaidsDeps();
    expect(await holdingsFor(deps, leader, needsFor())).toBeUndefined();
    expect(deps.raidArmory.reads).toBe(0);

    const { raidArmory: _, ...withoutArmory } = deps;
    expect(await holdingsFor(withoutArmory, leader, needsFor([ENGINEER]))).toBeUndefined();

    const holdings = await holdingsFor(deps, leader, needsFor([ENGINEER]));
    expect(deps.raidArmory.reads).toBe(1);
    expect(holdings?.(signup('x', 'rogue/combat'))).toBeUndefined();
  });

  it('pulls a Standby Engineer the armory roster knows, by their character', async () => {
    const deps = createMemoryRaidsDeps();
    deps.raidArmory = createMemoryRaidsArmory({ 'c-eng': ['engineering', 'mining'] });
    const signups = [...going17(), signup('eng', 'rogue/combat', { status: 'bench' })];
    const needs = needsFor([ENGINEER]);
    const holdings = await holdingsFor(deps, leader, needs);
    const { selected, draft } = draftRoster(RAID_20, signups, noRanks, {
      needs,
      ...(holdings ? { holdings } : {}),
    });
    expect(selected.map((s) => s.id)).toContain('eng');
    expect(draft.coverage.find((c) => c.need === 'engineer')).toMatchObject({
      by: ['eng'],
      met: true,
    });
  });
});
