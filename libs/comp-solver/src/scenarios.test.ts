// Comp-rules scenarios (#421 and the comp-rules plan): the guild's party priorities and boss
// needs (ranked sources, every party, tank only, professions, items, Standby pulls) checked
// against layouts a raid leader would build by hand. Each case says what it proves.
import { roleFor } from '@vintage/wow-data';
import { describe, expect, it } from 'vitest';
import { defaultTemplate } from './catalog';
import { type GroupDraftResult, type GroupMember, groupDraft } from './groups';
import { DEFAULT_PARTY_PRIORITIES, type Need, needRequirements, needsFor } from './needs';
import { needSchema } from './schemas';
import { solveComp } from './solve';
import type { CompSignup } from './types';

/** A member from "class/spec"; the role follows the spec unless given. */
function x(id: string, classSpec: string, more: Partial<GroupMember> = {}): GroupMember {
  const [cls, spec] = classSpec.split('/') as [string, string];
  const role = roleFor(cls as never, spec);
  if (!role) throw new Error(`bad spec ${classSpec}`);
  return { id, role, group: null, class: cls, spec, ...more };
}

const layout = (d: GroupDraftResult) => d.groups.map((g) => g.ids.join(' '));
/** Group -> who covers a need there (null: missing). */
const coverOf = (d: GroupDraftResult, need: string) =>
  Object.fromEntries(
    d.coverage
      .filter((c) => c.need === need)
      .map((c) => [c.group ?? 'raid', c.met ? c.by.join(' ') : null]),
  );
const groupOf = (d: GroupDraftResult, id: string) => d.assignments.get(id);
const healersIn = (d: GroupDraftResult, members: readonly GroupMember[], group: number) =>
  members.filter((m) => m.role === 'healer' && groupOf(d, m.id) === group).length;

const TREMOR: Need = {
  id: 'tremor',
  label: 'Tremor Totem',
  sources: [{ buff: 'tremor-totem' }],
  groups: 'every',
  seats: true,
};
const FIRE_RESISTANCE: Need = {
  id: 'fire-resistance',
  label: 'Fire Resistance',
  sources: [{ buff: 'fire-resistance-aura' }, { buff: 'fire-resistance-totem' }],
  groups: 'every',
  seats: true,
};

describe('comp-rules scenarios', () => {
  it('S1: a full 40 follows the guild defaults', () => {
    const members = [
      x('w1', 'warrior/protection'),
      x('w2', 'warrior/protection'),
      x('w3', 'warrior/protection'),
      x('dt', 'druid/feral-tank'),
      x('pr1', 'priest/holy'),
      x('pr2', 'priest/holy'),
      x('pr3', 'priest/holy'),
      x('dr1', 'druid/restoration'),
      x('dr2', 'druid/restoration'),
      x('sh1', 'shaman/restoration'),
      x('sh2', 'shaman/restoration'),
      x('pa1', 'paladin/holy'),
      x('pa2', 'paladin/holy'),
      x('pr4', 'priest/discipline'),
      x('ret', 'paladin/retribution'),
      x('en1', 'shaman/enhancement'),
      ...['wa1', 'wa2', 'wa3', 'wa4', 'wa5', 'wa6'].map((id) => x(id, 'warrior/fury')),
      ...['ro1', 'ro2', 'ro3'].map((id) => x(id, 'rogue/combat')),
      x('fd1', 'druid/feral'),
      x('sp1', 'priest/shadow'),
      ...['m1', 'm2', 'm3', 'm4', 'm5'].map((id) => x(id, 'mage/frost')),
      ...['wl1', 'wl2', 'wl3', 'wl4'].map((id) => x(id, 'warlock/destruction')),
      x('hu1', 'hunter/marksmanship'),
      x('hu2', 'hunter/marksmanship'),
      x('mk1', 'druid/balance'),
      x('el1', 'shaman/elemental'),
    ];
    expect(members).toHaveLength(40);
    const d = groupDraft(members, { raidSize: 40 });

    expect(d.overflow).toEqual([]);
    expect(d.overSize).toEqual([]);
    expect(d.assignments.size).toBe(40);
    for (const t of ['w1', 'w2', 'w3', 'dt']) expect(groupOf(d, t)).toBe(1);
    // The Ret Paladin joins the tanks and runs Retribution there.
    expect(coverOf(d, 'tank-aura')).toEqual({ 1: 'ret' });
    expect(d.coverage.find((c) => c.need === 'tank-aura')?.sources).toEqual(['retribution-aura']);
    // The Shadow Priest sits with a full healer group: four healers, since he takes the fifth seat.
    expect(healersIn(d, members, groupOf(d, 'sp1')!)).toBe(4);
    const healerGroups = [
      ...new Set(members.filter((m) => m.role === 'healer').map((m) => groupOf(d, m.id)!)),
    ];
    // Each main healer group (two or more healers) has a Shaman's Mana Spring and a Paladin's
    // Concentration.
    for (const g of healerGroups.filter((g) => healersIn(d, members, g) >= 2)) {
      expect(coverOf(d, 'mana-spring-totem')[g]).not.toBeNull();
      expect(coverOf(d, 'concentration-aura')[g]).not.toBeNull();
    }
    // The whole board: melee stay together, and the tenth healer, who spills into Group 7, gets
    // the Enhancement Shaman's Mana Spring.
    expect(layout(d)).toEqual([
      'w1 w2 w3 dt ret',
      'wa1 wa2 wa3 wa4 wa5',
      'wa6 ro1 ro2 ro3 fd1',
      'm1 m2 m3 m4 m5',
      'sh2 sp1 pa2 pr1 pr2',
      'pr3 dr1 dr2 sh1 pa1',
      'en1 pr4 wl1 wl2 wl3',
      'wl4 hu1 hu2 mk1 el1',
    ]);
  });

  it('S2: a Protection Paladin tank covers the tank group himself', () => {
    const members = [
      x('pt', 'paladin/protection'),
      x('w1', 'warrior/protection'),
      x('pr1', 'priest/holy'),
      x('dr1', 'druid/restoration'),
      x('pa1', 'paladin/holy'),
      x('ro1', 'rogue/combat'),
      x('m1', 'mage/frost'),
      x('m2', 'mage/frost'),
      x('wl1', 'warlock/destruction'),
      x('hu1', 'hunter/marksmanship'),
    ];
    const d = groupDraft(members, { raidSize: 10 });
    expect(layout(d)).toEqual(['pt w1 ro1 m1 m2', 'pr1 dr1 pa1 wl1 hu1']);
    expect(coverOf(d, 'tank-aura')).toEqual({ 1: 'pt' });
    // His one aura is Retribution, so Group 1 has no Concentration; the Holy Paladin's goes to
    // the healers.
    expect(coverOf(d, 'concentration-aura')).toEqual({ 2: 'pa1', 1: null });
  });

  const twenty = (healers: GroupMember[]) => [
    x('w1', 'warrior/protection'),
    x('w2', 'warrior/protection'),
    ...healers,
    x('wa1', 'warrior/fury'),
    x('wa2', 'warrior/fury'),
    x('ro1', 'rogue/combat'),
    x('ro2', 'rogue/combat'),
    x('ret', 'paladin/retribution'),
    ...['m1', 'm2', 'm3', 'm4'].map((id) => x(id, 'mage/frost')),
    ...['wl1', 'wl2', 'wl3'].map((id) => x(id, 'warlock/destruction')),
    x('hu1', 'hunter/marksmanship'),
    x('mk1', 'druid/balance'),
  ];

  it('S3: a lone Paladin goes to the tanks and runs Retribution, not Devotion', () => {
    const members = twenty([
      x('pr1', 'priest/holy'),
      x('pr2', 'priest/holy'),
      x('dr1', 'druid/restoration'),
      x('dr2', 'druid/restoration'),
    ]);
    const d = groupDraft(members, { raidSize: 20 });
    expect(layout(d)).toEqual([
      'ret w1 w2 wa1 wa2',
      'ro1 ro2 m1 m2 m3',
      'pr1 pr2 dr1 dr2 m4',
      'wl1 wl2 wl3 hu1 mk1',
    ]);
    expect(d.coverage.find((c) => c.need === 'tank-aura')?.sources).toEqual(['retribution-aura']);
    expect(coverOf(d, 'concentration-aura')[3]).toBeNull();
  });

  it('S4: with two Paladins, the Ret goes to the tanks and the Holy stays with the healers', () => {
    // Healers come before dps here, as roster-draft passes them: the Holy Paladin is first in
    // line, but moving the Ret costs less.
    const members = twenty([
      x('pr1', 'priest/holy'),
      x('pr2', 'priest/holy'),
      x('dr1', 'druid/restoration'),
      x('pa1', 'paladin/holy'),
    ]);
    const d = groupDraft(members, { raidSize: 20 });
    expect(layout(d)).toEqual([
      'ret w1 w2 wa1 wa2',
      'ro1 ro2 m1 m2 m3',
      'pr1 pr2 dr1 pa1 m4',
      'wl1 wl2 wl3 hu1 mk1',
    ]);
    expect(coverOf(d, 'tank-aura')).toEqual({ 1: 'ret' });
    expect(coverOf(d, 'concentration-aura')[3]).toBe('pa1');
  });

  it('S5: a fear boss spreads one Shaman to every group for Tremor', () => {
    const members = twenty([
      x('sh1', 'shaman/restoration'),
      x('sh2', 'shaman/restoration'),
      x('pr1', 'priest/holy'),
      x('dr1', 'druid/restoration'),
    ]).map((m) =>
      m.id === 'm4'
        ? x('el1', 'shaman/elemental')
        : m.id === 'wa2'
          ? x('en1', 'shaman/enhancement')
          : m,
    );
    const d = groupDraft(members, { raidSize: 20, needs: needsFor([TREMOR]) });
    const tremor = d.coverage.filter((c) => c.need === 'tremor');
    expect(tremor.map((c) => c.group)).toEqual([1, 2, 3, 4]);
    expect(tremor.every((c) => c.met)).toBe(true);
    expect(new Set(tremor.flatMap((c) => c.by)).size).toBe(4);
    // Mana Spring still reaches the healers: a Resto Shaman is the healer group's Tremor too.
    const healerGroup = groupOf(d, 'pr1')!;
    expect(coverOf(d, 'mana-spring-totem')[healerGroup]).toMatch(/^sh/);
  });

  const fireRaid = () => [
    x('pt', 'paladin/protection'),
    x('w1', 'warrior/protection'),
    x('pa1', 'paladin/holy'),
    x('sh1', 'shaman/restoration'),
    x('pr1', 'priest/holy'),
    x('dr1', 'druid/restoration'),
    ...['wa1', 'wa2', 'wa3', 'wa4'].map((id) => x(id, 'warrior/fury')),
    x('ro1', 'rogue/combat'),
    x('ro2', 'rogue/combat'),
    x('el1', 'shaman/elemental'),
    ...['m1', 'm2', 'm3', 'm4'].map((id) => x(id, 'mage/frost')),
    x('wl1', 'warlock/destruction'),
    x('wl2', 'warlock/destruction'),
    x('hu1', 'hunter/marksmanship'),
  ];
  /** Groups by role alone: fire resistance reaches the raid, so nobody moves for it. */
  const fireLayout = [
    'pt w1 wa1 wa2 wa3',
    'wa4 ro1 ro2 el1 m1',
    'pa1 sh1 pr1 dr1 m2',
    'm3 m4 wl1 wl2 hu1',
  ];

  it('S6: one Paladin’s Fire Resistance Aura covers the whole raid, and nobody moves for it', () => {
    const d = groupDraft(fireRaid(), { raidSize: 20, needs: needsFor([FIRE_RESISTANCE]) });
    expect(layout(d)).toEqual(fireLayout);
    const fire = d.coverage.filter((c) => c.need === 'fire-resistance');
    // The Holy Paladin runs it, so the Prot Paladin's one aura stays Retribution for the tanks.
    expect(fire.map((c) => [c.group, c.by[0], c.sources[0]])).toEqual([
      [1, 'pa1', 'fire-resistance-aura'],
      [2, 'pa1', 'fire-resistance-aura'],
      [3, 'pa1', 'fire-resistance-aura'],
      [4, 'pa1', 'fire-resistance-aura'],
    ]);
    expect(coverOf(d, 'tank-aura')).toEqual({ 1: 'pt' });
    // The Resto Shaman stays with the healers for Mana Spring; the cost is their Concentration.
    expect(coverOf(d, 'mana-spring-totem')).toEqual({ 3: 'sh1' });
    expect(coverOf(d, 'concentration-aura')[3]).toBeNull();
  });

  it('S6b: ranked the totem first, a Shaman covers fire and both Paladins keep their auras', () => {
    const totemFirst: Need = {
      ...FIRE_RESISTANCE,
      sources: [{ buff: 'fire-resistance-totem' }, { buff: 'fire-resistance-aura' }],
    };
    const d = groupDraft(fireRaid(), { raidSize: 20, needs: needsFor([totemFirst]) });
    expect(layout(d)).toEqual(fireLayout);
    // Any Shaman reaches the whole raid; el1 is the first one in raid order.
    expect(coverOf(d, 'fire-resistance')).toEqual({ 1: 'el1', 2: 'el1', 3: 'el1', 4: 'el1' });
    expect(coverOf(d, 'tank-aura')).toEqual({ 1: 'pt' });
    expect(coverOf(d, 'concentration-aura')[3]).toBe('pa1');
  });

  it('S6c: Tremor reaches only its party, so every group still needs its own Shaman', () => {
    const d = groupDraft(fireRaid(), { raidSize: 20, needs: needsFor([TREMOR]) });
    const tremor = d.coverage.filter((c) => c.need === 'tremor');
    expect(tremor.map((c) => c.raidWide)).toEqual([false, false, false, false]);
    // Two Shamans for four groups: two are covered, two say what's missing.
    expect(tremor.filter((c) => c.met)).toHaveLength(2);
  });

  it('S7: a tank-only need moves a Warlock in for Blood Pact', () => {
    const bloodPact: Need = {
      id: 'blood-pact',
      label: 'Blood Pact',
      sources: [{ buff: 'blood-pact' }],
      groups: ['tank'],
    };
    const members = [
      x('w1', 'warrior/protection'),
      x('w2', 'warrior/protection'),
      x('pr1', 'priest/holy'),
      x('dr1', 'druid/restoration'),
      x('ro1', 'rogue/combat'),
      x('m1', 'mage/frost'),
      x('m2', 'mage/frost'),
      x('wl1', 'warlock/destruction'),
      x('wl2', 'warlock/destruction'),
      x('hu1', 'hunter/marksmanship'),
    ];
    const d = groupDraft(members, { raidSize: 10, needs: [bloodPact] });
    expect(layout(d)).toEqual(['wl1 w1 w2 ro1 m1', 'pr1 dr1 m2 wl2 hu1']);
    expect(coverOf(d, 'blood-pact')).toEqual({ 1: 'wl1' });
  });

  it('S11: leader picks stay put, still count as cover, and are never moved', () => {
    const members = [
      x('pt', 'paladin/protection', { group: 1 }),
      x('sp1', 'priest/shadow', { group: 4 }),
      x('w1', 'warrior/protection'),
      x('pr1', 'priest/holy'),
      x('pr2', 'priest/holy'),
      x('dr1', 'druid/restoration'),
      x('ret', 'paladin/retribution'),
      x('ro1', 'rogue/combat'),
      x('m1', 'mage/frost'),
    ];
    const d = groupDraft(members, { raidSize: 20 });
    expect(groupOf(d, 'pt')).toBe(1);
    expect(groupOf(d, 'sp1')).toBe(4);
    // The leader's Prot Paladin covers the tanks, so the Ret isn't needed there; he brings
    // Concentration to the healers instead.
    expect(coverOf(d, 'tank-aura')).toEqual({ 1: 'pt' });
    expect(groupOf(d, 'ret')).toBe(groupOf(d, 'pr1'));
    // The Shadow Priest the leader put in Group 4 isn't pulled to the healers.
    expect(coverOf(d, 'vampiric-embrace')[groupOf(d, 'pr1')!]).toBeNull();
  });

  it('S12: a group a leader overfilled takes no one moved in (#410)', () => {
    const bloodPact: Need = {
      id: 'blood-pact',
      label: 'Blood Pact',
      sources: [{ buff: 'blood-pact' }],
      groups: ['tank'],
    };
    const members = [
      ...['t1', 't2', 't3', 't4', 't5', 't6'].map((id) =>
        x(id, 'warrior/protection', { group: 1 }),
      ),
      x('wl1', 'warlock/destruction'),
    ];
    const d = groupDraft(members, { raidSize: 10, needs: [bloodPact] });
    expect(d.overSize).toEqual([1]);
    expect(groupOf(d, 'wl1')).toBe(2);
    expect(coverOf(d, 'blood-pact')).toEqual({ 1: null });
  });

  it('S13: the same members give the same groups every time', () => {
    const members = twenty([
      x('sh1', 'shaman/restoration'),
      x('pa1', 'paladin/holy'),
      x('pr1', 'priest/holy'),
      x('dr1', 'druid/restoration'),
    ]);
    const a = groupDraft(members, { raidSize: 20, needs: needsFor([TREMOR, FIRE_RESISTANCE]) });
    const b = groupDraft(members, { raidSize: 20, needs: needsFor([TREMOR, FIRE_RESISTANCE]) });
    expect(layout(a)).toEqual(layout(b));
    expect(a.coverage).toEqual(b.coverage);
  });

  it('S14: a 10 with one Shaman and one Shadow Priest puts both with the healers', () => {
    const members = [
      x('w1', 'warrior/protection'),
      x('w2', 'warrior/protection'),
      x('en1', 'shaman/enhancement'),
      x('ro1', 'rogue/combat'),
      x('pr1', 'priest/holy'),
      x('pr2', 'priest/holy'),
      x('dr1', 'druid/restoration'),
      x('sp1', 'priest/shadow'),
      x('m1', 'mage/frost'),
      x('wl1', 'warlock/destruction'),
    ];
    const d = groupDraft(members, { raidSize: 10 });
    expect(layout(d)).toEqual(['w1 w2 ro1 m1 wl1', 'en1 sp1 pr1 pr2 dr1']);
    expect(coverOf(d, 'mana-spring-totem')).toEqual({ 2: 'en1' });
    // Mana Tide needs a Resto Shaman; there isn't one.
    expect(coverOf(d, 'mana-tide-totem')).toEqual({ 2: null });
  });

  it('places by role only with no needs', () => {
    const members = [
      x('w1', 'warrior/protection'),
      x('sp1', 'priest/shadow'),
      x('pr1', 'priest/holy'),
    ];
    const bare = groupDraft(members, { raidSize: 10, needs: [] });
    expect(layout(bare)).toEqual(['w1 sp1', 'pr1']);
    expect(bare.coverage).toEqual([]);
    expect(layout(groupDraft(members, { raidSize: 10 }))).toEqual(['w1', 'sp1 pr1']);
  });

  it('defaults are the plan’s order: healers’ buffs, then the tank aura, then Concentration', () => {
    expect(DEFAULT_PARTY_PRIORITIES.map((n) => n.id)).toEqual([
      'mana-spring-totem',
      'mana-tide-totem',
      'vampiric-embrace',
      'dark-inspiration',
      'tank-aura',
      'concentration-aura',
    ]);
  });
});

describe('boss needs seat providers, pulling from Standby', () => {
  const s = (
    id: string,
    classSpec: string,
    status: CompSignup['status'] = 'accepted',
    more: Partial<CompSignup> = {},
  ): CompSignup => {
    const [cls, spec] = classSpec.split('/') as [CompSignup['class'], string];
    return { id, name: id, class: cls, spec, status, signedUpAt: 0, ...more };
  };
  const base = (): CompSignup[] => [
    s('w1', 'warrior/protection'),
    s('w2', 'warrior/protection'),
    s('w3', 'warrior/protection'),
    s('pr1', 'priest/holy'),
    s('pr2', 'priest/holy'),
    s('dr1', 'druid/restoration'),
    s('dr2', 'druid/restoration'),
    s('pa1', 'paladin/holy'),
    ...['m1', 'm2', 'm3', 'm4'].map((id) => s(id, 'mage/frost')),
    ...['ro1', 'ro2', 'ro3', 'ro4'].map((id) => s(id, 'rogue/combat')),
    ...['wl1', 'wl2'].map((id) => s(id, 'warlock/destruction')),
  ];
  const solve = (signups: CompSignup[], needs: Need[], pullStandby = true) => {
    const template = defaultTemplate(20);
    return solveComp({
      raidSize: 20,
      template: {
        ...template,
        requirements: [
          ...(template.requirements ?? []),
          ...needRequirements(needs, { raidSize: 20 }),
        ],
      },
      signups,
      goingOnly: true,
      pullStandby,
    });
  };
  const picked = (r: ReturnType<typeof solve>) => r.selected.map((d) => d.signup.id);

  it('S8: Tremor in every group pulls a Shaman who picked Standby, never a leader’s bench', () => {
    const signups = [
      ...base(),
      s('sh1', 'shaman/restoration'),
      s('sh2', 'shaman/enhancement'),
      s('sh3', 'shaman/elemental'),
      s('sb-self', 'shaman/elemental', 'bench'),
      s('sb-leader', 'shaman/elemental', 'bench', { benchedByLeader: true }),
      s('maybe', 'shaman/elemental', 'tentative'),
      s('away', 'shaman/elemental', 'declined'),
    ];
    const r = solve(signups, [TREMOR]);
    expect(picked(r)).toContain('sb-self');
    expect(r.selected.find((d) => d.signup.id === 'sb-self')?.reason).toBe(
      'provides Tremor Totem (pulled from Standby)',
    );
    expect(picked(r)).not.toContain('sb-leader');
    expect(r.bench.find((d) => d.signup.id === 'sb-leader')?.code).toBe('standby');
    expect(r.excluded.map((e) => e.signup.id).sort()).toEqual(['away', 'maybe']);
    expect(r.gaps.filter((g) => g.kind === 'requirement')).toEqual([]);
  });

  it('S8b: without the pull, the same raid reports the Tremor gap', () => {
    const signups = [
      ...base(),
      s('sh1', 'shaman/restoration'),
      s('sh2', 'shaman/enhancement'),
      s('sh3', 'shaman/elemental'),
      s('sb-self', 'shaman/elemental', 'bench'),
    ];
    const r = solve(signups, [TREMOR], false);
    expect(picked(r)).not.toContain('sb-self');
    expect(r.gaps).toContainEqual(
      expect.objectContaining({ kind: 'requirement', id: 'tremor', need: 4, have: 3, missing: 1 }),
    );
  });

  it('S8d: a standing raid buff never pulls from Standby, only a boss need does', () => {
    const signups = [
      ...base().filter((x) => x.class !== 'druid'),
      s('dr-sb', 'druid/restoration', 'bench'),
    ];
    const r = solve(signups, []);
    expect(picked(r)).not.toContain('dr-sb');
    expect(r.gaps).toContainEqual(expect.objectContaining({ id: 'mark-of-the-wild' }));
  });

  it('S8c: four going Shamans cover it; nobody is pulled', () => {
    const signups = [
      ...base(),
      ...['sh1', 'sh2', 'sh3', 'sh4'].map((id) => s(id, 'shaman/elemental')),
      s('sb-self', 'shaman/elemental', 'bench'),
    ];
    expect(picked(solve(signups, [TREMOR]))).not.toContain('sb-self');
  });

  const ENGINEER: Need = {
    id: 'engineer',
    label: 'an Engineer',
    sources: [{ profession: 'engineering' }],
    groups: 'raid',
    seats: true,
  };

  it('S9: a profession need seats an Engineer, from Standby when nobody going has it', () => {
    const going = solve(
      [...base(), s('eng', 'rogue/combat', 'accepted', { professions: ['engineering'] })],
      [ENGINEER],
    );
    expect(going.selected.find((d) => d.signup.id === 'eng')?.code).toBe('requirement');

    const pulled = solve(
      [...base(), s('eng', 'mage/fire', 'bench', { professions: ['engineering', 'tailoring'] })],
      [ENGINEER],
    );
    expect(pulled.selected.find((d) => d.signup.id === 'eng')?.reason).toBe(
      'provides an Engineer (pulled from Standby)',
    );

    const draft = groupDraft(
      [x('w1', 'warrior/protection'), x('eng', 'mage/fire', { professions: ['engineering'] })],
      { raidSize: 10, needs: [ENGINEER] },
    );
    expect(coverOf(draft, 'engineer')).toEqual({ raid: 'eng' });
  });

  it('S10: an item need asks for two sets of fire resistance gear', () => {
    const gear: Need = {
      id: 'fire-gear',
      label: 'fire resistance gear',
      sources: [{ item: 'fire-resistance-set' }],
      groups: 'raid',
      count: 2,
      seats: true,
    };
    const signups = [
      ...base(),
      s('fr1', 'warrior/protection', 'accepted', { items: ['fire-resistance-set'] }),
      s('fr2', 'warrior/fury', 'bench', { items: ['fire-resistance-set'] }),
    ];
    const r = solve(signups, [gear]);
    expect(picked(r)).toEqual(expect.arrayContaining(['fr1', 'fr2']));
    const short = solve(signups, [gear], false);
    expect(short.gaps).toContainEqual(
      expect.objectContaining({
        kind: 'requirement',
        id: 'fire-gear',
        reason: 'need 1 more fire resistance gear',
      }),
    );
    const draft = groupDraft(
      [
        x('fr1', 'warrior/protection', { items: ['fire-resistance-set'] }),
        x('m1', 'mage/frost'),
        x('fr2', 'warrior/fury', { items: ['fire-resistance-set'] }),
      ],
      { raidSize: 10, needs: [gear] },
    );
    expect(draft.coverage).toEqual([
      expect.objectContaining({
        need: 'fire-gear',
        group: null,
        by: ['fr1', 'fr2'],
        want: 2,
        met: true,
      }),
    ]);
  });

  it('turns "every" into one provider per group unless it reaches the raid', () => {
    const reqs = needRequirements(
      [
        TREMOR,
        FIRE_RESISTANCE,
        { ...FIRE_RESISTANCE, id: 'fire-tanks', groups: ['tank'] },
        { id: 'x', label: 'X', sources: [{ buff: 'battle-shout' }], groups: 'raid' },
      ],
      { raidSize: 40 },
    );
    expect(reqs.map((r) => [r.id, r.count])).toEqual([
      ['tremor', 8],
      ['fire-resistance', 1],
      ['fire-tanks', 1],
    ]);
    expect(reqs[1]!.providers).toEqual([{ class: 'paladin' }, { class: 'shaman' }]);
  });

  it('refuses a profession need scoped to groups, and an unknown buff', () => {
    const scoped = { ...ENGINEER, groups: ['tank'] };
    expect(needSchema.safeParse(scoped).success).toBe(false);
    expect(needSchema.safeParse(ENGINEER).success).toBe(true);
    expect(() =>
      groupDraft([x('w1', 'warrior/protection')], {
        raidSize: 10,
        needs: [{ id: 'bad', label: 'Bad', sources: [{ buff: 'no-such-buff' }], groups: 'every' }],
      }),
    ).toThrow('unknown buff: no-such-buff');
  });
});
