import { DEFAULT_TIMINGS, type RaidEvent, type Signup } from '@vintage/raids/contract';
import { describe, expect, it } from 'vitest';
import {
  assessmentFacts,
  assessmentRule,
  assessmentSlot,
  buildAssessment,
  parseRaiseNeedCustomId,
  raiseNeedCustomId,
  renderAssessment,
  roleClasses,
} from '../src/domain/assessment';
import type { TickEvent, TickMember } from '../src/store';

const MONDAY_17 = Date.UTC(2026, 10, 2, 17); // Mon 2 Nov 2026

const event = (id: string, startsAt: number): RaidEvent => ({
  id,
  guildId: 'g',
  scheduleId: null,
  name: 'Molten Core',
  instance: 'Molten Core',
  kind: 'raid',
  access: 'guild',
  size: 10,
  startsAt,
  durationMinutes: 180,
  status: 'open',
  roleTargets: null,
  lootMethodId: null,
  notes: null,
  rosterApprovedAt: null,
  rosterApprovedBy: null,
  configVersion: 1,
});

const signup = (memberId: string, role: Signup['role'], cls: Signup['class']): Signup => ({
  id: `s-${memberId}`,
  guildId: 'g',
  eventId: 'r1',
  memberId,
  characterId: `c-${memberId}`,
  characterName: memberId,
  class: cls,
  spec: 'x',
  role,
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
});

const members: TickMember[] = ['a', 'b', 'c'].map((id) => ({
  memberId: id,
  discordId: `d-${id}`,
  displayName: id,
  rank: 'raider',
  dmOptOut: false,
}));

const tick = (signups: Signup[]): TickEvent => ({
  event: event('r1', MONDAY_17 + 3 * 24 * 3600 * 1000),
  timings: DEFAULT_TIMINGS,
  signups,
});

describe('the weekly slot', () => {
  it('is Monday 16:00 UTC, keyed by that date', () => {
    expect(new Date(assessmentSlot(MONDAY_17)).toISOString()).toBe('2026-11-02T16:00:00.000Z');
    expect(assessmentRule(MONDAY_17)).toBe('assessment-2026-11-02');
    expect(assessmentRule(Date.UTC(2026, 10, 2, 15))).toBeNull();
    expect(assessmentRule(Date.UTC(2026, 10, 8, 23))).toBe('assessment-2026-11-02'); // Sunday
    expect(assessmentRule(Date.UTC(2026, 10, 9, 16))).toBe('assessment-2026-11-09');
  });
});

describe('roleClasses', () => {
  it('derives the tank and healer classes from the game’s specs', () => {
    // WoW: Forever's lists and order as they were written by hand before the flavor registry.
    expect(roleClasses()).toEqual({
      tank: ['warrior', 'druid', 'paladin'],
      healer: ['priest', 'shaman', 'druid', 'paladin'],
    });
    expect(roleClasses('retail')).toEqual({
      tank: ['warrior', 'druid', 'paladin', 'deathknight', 'demonhunter', 'monk'],
      healer: ['priest', 'shaman', 'druid', 'paladin', 'evoker', 'monk'],
    });
  });
});

describe('buildAssessment', () => {
  it('suggests raising the classes that can fill a tank or healer gap, listed ones first', () => {
    // A ten-person raid with three DPS: short on tanks and healers.
    const a = buildAssessment(
      [
        tick([
          signup('a', 'melee', 'rogue'),
          signup('b', 'ranged', 'mage'),
          signup('c', 'ranged', 'warlock'),
        ]),
      ],
      members,
      [
        { wowClass: 'shaman', role: 'healer', specs: 'restoration', need: 'medium' },
        { wowClass: 'warrior', role: 'tank', specs: 'protection', need: 'high' },
        { wowClass: 'druid', role: 'healer', specs: 'restoration', need: 'high' },
      ],
    );
    expect(a.gaps.map((g) => g.role)).toEqual(expect.arrayContaining(['tank', 'healer']));
    const classes = a.suggestions.map((s) => s.wowClass);
    expect(classes).not.toContain('warrior'); // already high
    expect(classes.indexOf('shaman')).toBeLessThan(classes.indexOf('priest')); // listed first
    expect(classes.length).toBeLessThanOrEqual(5);
    // A druid healer is already high, but a druid tank isn't listed: it's still suggested.
    const druid = a.suggestions.filter((s) => s.wowClass === 'druid');
    expect(druid.map((s) => [s.role, s.from])).toEqual([['tank', null]]);
  });

  it('reads a class’s any-role line as its need for each role', () => {
    const a = buildAssessment([tick([signup('a', 'melee', 'rogue')])], members, [
      { wowClass: 'paladin', role: 'any', specs: 'any', need: 'high' },
    ]);
    expect(a.suggestions.some((s) => s.wowClass === 'paladin')).toBe(false);
  });

  it('suggests nothing when there are no tank or healer gaps', () => {
    const a = buildAssessment([], members, []);
    expect(a).toMatchObject({ gaps: [], suggestions: [], raids: 0 });
    expect(assessmentFacts(a)).toMatch(
      /No role gaps in the coming raids\.\nRecruiting now: nothing listed/,
    );
  });
});

describe('renderAssessment', () => {
  const a = buildAssessment([tick([signup('a', 'melee', 'rogue')])], members, [
    { wowClass: 'priest', role: 'healer', specs: 'holy', need: 'medium' },
  ]);

  it('uses the facts when there is no wording, with one button per suggestion', () => {
    const message = renderAssessment(a, null);
    expect(message.content).toBe(assessmentFacts(a));
    const row = message.components?.[0] as { components: { custom_id: string }[] } | undefined;
    const ids = (row?.components ?? []).map((c) => c.custom_id);
    expect(ids).toContain(raiseNeedCustomId('priest', 'healer'));
    expect(parseRaiseNeedCustomId(ids[0]!)).toEqual({
      wowClass: a.suggestions[0]?.wowClass,
      role: a.suggestions[0]?.role,
    });
    // A button posted before roles existed names only the class.
    expect(parseRaiseNeedCustomId('recruit:hi:priest')).toEqual({
      wowClass: 'priest',
      role: 'any',
    });
    expect(parseRaiseNeedCustomId('poll:v:1')).toBeNull();
  });

  it('puts the wording in front when there is some, and keeps the buttons', () => {
    const message = renderAssessment(a, 'Healers are thin this week.');
    expect(message.content).toBe('**Weekly roster check**\nHealers are thin this week.');
    expect(message.components).toHaveLength(1);
  });
});

describe('a retail guild (B5, #507)', () => {
  const mythic: TickEvent = {
    ...tick([signup('a', 'melee', 'rogue'), signup('b', 'ranged', 'mage')]),
    event: { ...event('r1', MONDAY_17 + 3 * 24 * 3600 * 1000), size: 20, difficulty: 'mythic' },
    flavor: 'retail',
  };
  const highTanks = (['warrior', 'druid', 'paladin'] as const).map((wowClass) => ({
    wowClass,
    role: 'tank' as const,
    specs: '',
    need: 'high' as const,
  }));

  it("reads a Mythic raid's retail targets: 2 tanks and 4 healers, not Forever's 3 and 5", () => {
    const a = buildAssessment([mythic], members, highTanks, 'retail');
    expect(a.gaps.map((g) => [g.role, g.have, g.target])).toEqual([
      ['tank', 0, 2],
      ['healer', 0, 4],
      ['dps', 2, 14],
    ]);
    const forever = buildAssessment([{ ...mythic, flavor: undefined }], members, highTanks);
    expect(forever.gaps.find((g) => g.role === 'tank')?.target).toBe(3);
  });

  it('writes Death Knight and Demon Hunter as the game does, in the facts and the buttons', () => {
    const a = buildAssessment([mythic], members, highTanks, 'retail');
    expect(a.suggestions[0]).toMatchObject({ wowClass: 'deathknight', role: 'tank' });
    const facts = assessmentFacts(a);
    expect(facts).toContain('raise Death Knight tank, Demon Hunter tank');
    expect(facts).not.toMatch(/Deathknight|Demonhunter/);
    const row = renderAssessment(a, null).components?.[0] as
      | { components: { label: string }[] }
      | undefined;
    expect(row?.components[0]?.label).toBe('Raise Death Knight tank to high');
    const listed = assessmentFacts({
      ...a,
      needs: [{ wowClass: 'deathknight', role: 'tank', specs: 'blood', need: 'medium' }],
    });
    expect(listed).toContain('Recruiting now: Death Knight tank (blood) medium');
  });
});
