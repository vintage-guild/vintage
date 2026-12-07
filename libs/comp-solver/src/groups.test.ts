import { describe, expect, it } from 'vitest';
import { type GroupMember, groupDraft } from './groups';

describe('groupDraft', () => {
  const m = (
    id: string,
    role: GroupMember['role'],
    more: Partial<GroupMember> = {},
  ): GroupMember => ({
    id,
    role,
    group: null,
    ...more,
  });
  const layout = (members: GroupMember[], raidSize: number) =>
    groupDraft(members, { raidSize }).groups.map((g) => g.ids.join(' '));

  it('puts tanks in Group 1, melee next, healers together with the Shadow Priest, ranged last', () => {
    const members = [
      m('r1', 'ranged'),
      m('h1', 'healer'),
      m('t1', 'tank'),
      m('m1', 'melee'),
      m('sp', 'ranged', { class: 'priest', spec: 'shadow' }),
      m('h2', 'healer'),
      m('t2', 'tank'),
      m('m2', 'melee'),
      m('m3', 'melee'),
      m('m4', 'melee'),
      m('h3', 'healer'),
      m('h4', 'healer'),
      m('r2', 'ranged'),
      m('r3', 'ranged'),
    ];
    expect(layout(members, 20)).toEqual(['t1 t2 m1 m2 m3', 'm4 r1 r2 r3', 'sp h1 h2 h3 h4', '']);
  });

  it('gives each healer group of up to four a Shadow Priest, and seats spare ones as ranged', () => {
    const healers = Array.from({ length: 6 }, (_, i) => m(`h${i + 1}`, 'healer'));
    const shadow = ['sp1', 'sp2', 'sp3'].map((id) =>
      m(id, 'ranged', { class: 'priest', spec: 'shadow' }),
    );
    expect(layout([...healers, ...shadow, m('t1', 'tank')], 20)).toEqual([
      't1 sp3',
      'sp1 h1 h2 h3 h4',
      'sp2 h5 h6',
      '',
    ]);
  });

  it('places a Shadow Priest healing for the night as a healer', () => {
    const draft = groupDraft(
      [m('t1', 'tank'), m('sp', 'healer', { class: 'priest', spec: 'shadow' }), m('h1', 'healer')],
      { raidSize: 10 },
    );
    expect(draft.groups.map((g) => g.ids)).toEqual([['t1'], ['sp', 'h1']]);
  });

  it('preserves leader-assigned groups', () => {
    const members: GroupMember[] = [
      { id: 't1', role: 'tank', group: null },
      { id: 't2', role: 'tank', group: 2 },
      { id: 'h1', role: 'healer', group: null },
      { id: 'h2', role: 'healer', group: null },
      { id: 'm1', role: 'melee', group: null },
      { id: 'r1', role: 'ranged', group: null },
    ];
    const draft = groupDraft(members, { raidSize: 10, groupSize: 5 });
    expect(draft.groups).toHaveLength(2);
    expect(draft.assignments.get('t2')).toBe(2);
    expect(draft.assignments.get('t1')).toBe(1);
    expect(draft.outOfRange).toEqual([]);
    expect(draft.overflow).toEqual([]);
  });

  it('preserves leader-assigned groups past groupCount in outOfRange and collects extra players in overflow', () => {
    // 20-player raid (4 groups of 5) with 22 seated players:
    // - 20 fill groups 1..4
    // - 1 is in Group 6 (outOfRange after shrinking 40 -> 20)
    // - 2 unassigned players exceed capacity (overflow)
    const members: GroupMember[] = [
      ...Array.from({ length: 20 }, (_, i) => ({
        id: `p${i}`,
        role: (i < 2 ? 'tank' : i < 6 ? 'healer' : 'melee') as GroupMember['role'],
        group: Math.floor(i / 5) + 1,
      })),
      { id: 'g6-a', role: 'ranged', group: 6 },
      { id: 'g6-b', role: 'healer', group: 6 },
      { id: 'extra-1', role: 'melee', group: null },
      { id: 'extra-2', role: 'ranged', group: null },
    ];
    const draft = groupDraft(members, { raidSize: 20, groupSize: 5 });
    expect(draft.groups).toHaveLength(4);
    expect(draft.groups.every((g) => g.ids.length === 5)).toBe(true);
    expect(draft.outOfRange).toEqual([{ group: 6, ids: ['g6-a', 'g6-b'] }]);
    expect(draft.assignments.get('g6-a')).toBe(6);
    expect(draft.overflow).toEqual(['extra-1', 'extra-2']);
  });

  it('keeps a sixth leader pick in their group and reports the group as over size', () => {
    const members = [
      ...Array.from({ length: 6 }, (_, i) => m(`g1-${i}`, 'melee', { group: 1 })),
      m('t1', 'tank'),
    ];
    const draft = groupDraft(members, { raidSize: 10, groupSize: 5 });
    expect(draft.groups[0]!.ids).toEqual(['g1-0', 'g1-1', 'g1-2', 'g1-3', 'g1-4', 'g1-5']);
    expect(draft.assignments.get('g1-5')).toBe(1);
    expect(draft.overSize).toEqual([1]);
    // Nobody unplaced is added to the over-full group.
    expect(draft.assignments.get('t1')).toBe(2);
  });

  it('reports no over-size groups when every group fits', () => {
    const draft = groupDraft([m('a', 'melee', { group: 1 }), m('b', 'tank')], { raidSize: 10 });
    expect(draft.overSize).toEqual([]);
  });
});
