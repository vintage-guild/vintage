import { DEFAULT_TIMINGS, type RaidEvent, type Signup } from '@vintage/raids/contract';
import { describe, expect, it } from 'vitest';
import { renderPartyDraft } from '../src/domain/card';
import {
  diffEventChanges,
  renderDropoutAlert,
  renderLockOpenSeats,
  snapshotForEvent,
} from '../src/domain/changes';
import { planTick } from '../src/domain/plan';
import type { TickEvent, TickMember } from '../src/store';
import {
  buttonLabels,
  createFakeDiscord,
  createFakePolls,
  createFakeRaids,
  createMemoryCoordinatorStore,
  createStateSource,
  messageText,
} from '../src/testing';
import { runTick } from '../src/tick';

const HOUR = 60 * 60 * 1000;
const RAID_START = Date.UTC(2026, 11, 2, 20, 0);

function makeEvent(overrides: Partial<RaidEvent> = {}): RaidEvent {
  return {
    id: 'evt_mc',
    guildId: 'g1',
    scheduleId: null,
    name: 'Raid night',
    instance: 'Molten Core',
    kind: 'raid',
    access: 'guild',
    size: 10,
    roleTargets: { tank: 2, healer: 2, melee: 3, ranged: 3 },
    startsAt: RAID_START,
    durationMinutes: 180,
    status: 'open',
    notes: null,
    lootMethodId: null,
    configVersion: 1,
    rosterApprovedAt: null,
    rosterApprovedBy: null,
    ...overrides,
  };
}

function makeSignup(overrides: Partial<Signup> & { id: string; memberId: string }): Signup {
  return {
    guildId: 'g1',
    eventId: 'evt_mc',
    characterId: `c_${overrides.id}`,
    characterName: overrides.id,
    class: 'warrior',
    spec: 'protection',
    role: 'tank',
    rolePicked: false,
    alsoRoles: [],
    status: 'accepted',
    lateMinutes: null,
    note: null,
    signedUpAt: RAID_START - 48 * HOUR,
    updatedAt: RAID_START - 48 * HOUR,
    updatedBy: overrides.memberId,
    roster: 'pending',
    group: null,
    queued: false,
    promotedAt: null,
    ...overrides,
  };
}

const MEMBERS: TickMember[] = [
  {
    memberId: 'm_rook',
    discordId: 'd_rook',
    displayName: 'Rook',
    rank: 'raid-leader',
    dmOptOut: false,
  },
  {
    memberId: 'm_aeryn',
    discordId: 'd_aeryn',
    displayName: 'Aeryn',
    rank: 'raider',
    dmOptOut: false,
  },
  {
    memberId: 'm_thorgrim',
    discordId: 'd_thor',
    displayName: 'Thorgrim',
    rank: 'raider',
    dmOptOut: false,
  },
  {
    memberId: 'm_ironhide',
    discordId: 'd_iron',
    displayName: 'Ironhide',
    rank: 'flex-raider',
    dmOptOut: false,
  },
  {
    memberId: 'm_moon',
    discordId: 'd_moon',
    displayName: 'Moonglade',
    rank: 'raider',
    dmOptOut: false,
  },
  {
    memberId: 'm_gorrak',
    discordId: 'd_gor',
    displayName: 'Gorrak',
    rank: 'raider',
    dmOptOut: false,
  },
  { memberId: 'm_pip', discordId: 'd_pip', displayName: 'Pip', rank: 'member', dmOptOut: false },
  {
    memberId: 'm_kestrel',
    discordId: 'd_kes',
    displayName: 'Kestrel',
    rank: 'friend',
    dmOptOut: false,
  },
];

describe('#leads post-digest change feed (changes.ts + runTick)', () => {
  it('formats feral-tank as Feral (tank) Druid in signup and switch lines', () => {
    const before: TickEvent = { event: makeEvent(), timings: DEFAULT_TIMINGS, signups: [] };
    const now = RAID_START - 20 * HOUR;
    const oak = makeSignup({
      id: 'Oak',
      memberId: 'm_oak',
      class: 'druid',
      spec: 'feral-tank',
      role: 'tank',
      status: 'bench',
      updatedAt: now,
    });
    const previous = snapshotForEvent('g1', before, MEMBERS, now - HOUR);
    const diff = diffEventChanges('g1', { ...before, signups: [oak] }, MEMBERS, previous, now);
    expect(diff.lines).toEqual(['**Oak** signed up: Feral (tank) Druid, on Standby.']);

    const feral = makeSignup({
      id: 'Oak',
      memberId: 'm_oak',
      class: 'druid',
      spec: 'feral',
      role: 'melee',
    });
    const snapshot = snapshotForEvent('g1', { ...before, signups: [feral] }, MEMBERS, now - HOUR);
    const switched: TickEvent = { ...before, signups: [{ ...oak, status: 'accepted' }] };
    expect(diffEventChanges('g1', switched, MEMBERS, snapshot, now).lines).toEqual([
      '**Oak** switched to Feral (tank) Druid, tank.',
    ]);
  });

  it('suppresses group-only moves and batches new signups, late, tentative, and switches, but not leader seats', () => {
    const event = makeEvent();
    const initialSignups: Signup[] = [
      makeSignup({
        id: 's_aeryn',
        memberId: 'm_aeryn',
        characterName: 'Aeryn',
        group: 1,
        roster: 'rostered',
      }),
      makeSignup({
        id: 's_gorrak',
        memberId: 'm_gorrak',
        characterName: 'Gorrak',
        class: 'rogue',
        spec: 'combat',
        role: 'melee',
      }),
      makeSignup({
        id: 's_pip',
        memberId: 'm_pip',
        characterName: 'Pip',
        class: 'mage',
        spec: 'frost',
        role: 'ranged',
      }),
      makeSignup({
        id: 's_moon',
        memberId: 'm_moon',
        characterName: 'Moonglade',
        class: 'druid',
        spec: 'balance',
        role: 'ranged',
      }),
      makeSignup({
        id: 's_iron',
        memberId: 'm_ironhide',
        characterName: 'Ironhide',
        status: 'bench',
      }),
    ];
    const tickBefore: TickEvent = { event, timings: DEFAULT_TIMINGS, signups: initialSignups };
    const previous = snapshotForEvent('g1', tickBefore, MEMBERS, RAID_START - 24 * HOUR);

    const updatedSignups: Signup[] = [
      // Group-only move (1 -> 2): must NOT produce a change line.
      { ...initialSignups[0]!, group: 2, updatedAt: RAID_START - 20 * HOUR, updatedBy: 'm_rook' },
      // Gorrak changes to Late 15m.
      { ...initialSignups[1]!, status: 'late', lateMinutes: 15, updatedAt: RAID_START - 20 * HOUR },
      // Pip changes to Tentative with reason (no longer seated).
      {
        ...initialSignups[2]!,
        status: 'tentative',
        note: 'depends on work',
        updatedAt: RAID_START - 20 * HOUR,
      },
      // Moonglade switches character + spec + role.
      {
        ...initialSignups[3]!,
        characterName: 'Grovewyn',
        spec: 'restoration',
        role: 'healer',
        updatedAt: RAID_START - 20 * HOUR,
      },
      // Rook seats Ironhide.
      {
        ...initialSignups[4]!,
        status: 'accepted',
        roster: 'rostered',
        group: 1,
        updatedAt: RAID_START - 20 * HOUR,
        updatedBy: 'm_rook',
      },
      // Kestrel (Friend) signs up on Standby.
      makeSignup({
        id: 's_kestrel',
        memberId: 'm_kestrel',
        characterName: 'Kestrel',
        class: 'priest',
        spec: 'holy',
        role: 'healer',
        status: 'bench',
        updatedAt: RAID_START - 20 * HOUR,
      }),
    ];

    const diff = diffEventChanges(
      'g1',
      { event, timings: DEFAULT_TIMINGS, signups: updatedSignups },
      MEMBERS,
      previous,
      RAID_START - 20 * HOUR,
    );

    // Pip was seated and went tentative -> dropout; Aeryn group-only move -> ignored.
    expect(diff.dropouts.map((d) => d.characterName)).toEqual(['Pip']);
    expect(diff.lines).toEqual([
      '**Gorrak** is now Late, 15 minutes.',
      '**Moonglade** switched to Grovewyn (Restoration Druid, healer).',
      '**Kestrel** signed up (Friend): Holy Priest, on Standby.',
    ]);
  });

  it('keeps a leader benching someone or taking them out of the groups quiet, and neither is a dropout', () => {
    const event = makeEvent({ rosterApprovedAt: RAID_START - 30 * HOUR });
    const seated = (id: string, memberId: string, characterName: string) =>
      makeSignup({ id, memberId, characterName, roster: 'rostered', group: 1 });
    const before = [
      seated('s_aeryn', 'm_aeryn', 'Aeryn'),
      seated('s_gorrak', 'm_gorrak', 'Gorrak'),
    ];
    const previous = snapshotForEvent(
      'g1',
      { event, timings: DEFAULT_TIMINGS, signups: before },
      MEMBERS,
      RAID_START - 24 * HOUR,
    );
    const by = { updatedAt: RAID_START - 20 * HOUR, updatedBy: 'm_rook' };
    const after: Signup[] = [
      { ...before[0]!, roster: 'benched', group: null, ...by },
      { ...before[1]!, roster: 'pending', group: null, ...by },
    ];
    const diff = diffEventChanges(
      'g1',
      { event, timings: DEFAULT_TIMINGS, signups: after },
      MEMBERS,
      previous,
      RAID_START - 20 * HOUR,
    );
    expect(diff.dropouts).toEqual([]);
    expect(diff.lines).toEqual([]);
    expect(diff.quietRows.map((r) => [r.characterName, r.seated])).toEqual([['Aeryn', false]]);
  });

  it('alerts leaders when a seated opt-out signup is replaced by an absence', async () => {
    const event = makeEvent({ rosterApprovedAt: 5, rosterApprovedBy: 'm_rook' });
    const seated = makeSignup({
      id: 'Aeryn',
      memberId: 'm_aeryn',
      implicit: true,
      roster: 'rostered',
      group: 1,
    });
    const standby = makeSignup({
      id: 'Thorgrim',
      memberId: 'm_thorgrim',
      status: 'bench',
      roster: 'benched',
    });
    const before = { event, timings: DEFAULT_TIMINGS, signups: [seated, standby] };
    const previous = snapshotForEvent('g1', before, MEMBERS, 10);
    const after = {
      ...before,
      signups: [standby],
      away: [{ memberId: 'm_aeryn', displayName: 'Aeryn', reason: 'work', summary: 'Nov 11' }],
    };
    const diff = diffEventChanges('g1', after, MEMBERS, previous, 20);
    expect(diff.dropouts).toMatchObject([{ memberId: 'm_aeryn', reason: 'work', group: 1 }]);
    expect(diff.lines).toEqual([]);
    expect(messageText(renderDropoutAlert(after, diff.dropouts[0]!, MEMBERS))).toContain(
      'Thorgrim',
    );
    const store = createMemoryCoordinatorStore();
    const now = RAID_START - 10 * HOUR;
    const config = await store.setConfig(
      'g1',
      { attendance: 'opt-out', signupChannelId: 'cards', leadsChannelId: 'leads' },
      0,
    );
    const digest = await store.claimAction(
      { guildId: 'g1', eventId: event.id, rule: 'digest', target: 'leads' },
      10,
      0,
    );
    const sent = await store.completeAction('g1', digest!.action.id, { status: 'sent' }, 10);
    const state = {
      guildId: 'g1',
      config,
      events: [after],
      members: MEMBERS,
      announced: previous,
      actions: [
        sent,
        { ...sent, id: 'card', rule: 'post', target: 'cards', discordMessageId: 'msg' },
      ],
    };
    const rule = (at: number) =>
      planTick(state, at, () => '').find((a) => a.kind === 'dropout')?.rule;
    expect(rule(now)).toBeDefined();
    expect(rule(now + 1)).toBe(rule(now));
  });

  it('records an automatic seat without a post, so a later decline is a dropout', () => {
    const event = makeEvent({ kind: 'other', size: 1, roleTargets: null });
    const seated = makeSignup({
      id: 'Aeryn',
      memberId: 'm_aeryn',
      roster: 'rostered',
      group: 1,
      rosterDrafted: true,
    });
    const waiting = makeSignup({
      id: 'Thorgrim',
      memberId: 'm_thorgrim',
      updatedBy: 'm_rook',
      updatedAt: 0,
    });
    const before = { event, timings: DEFAULT_TIMINGS, signups: [seated, waiting] };
    const previous = snapshotForEvent('g1', before, MEMBERS, 1);
    const after: TickEvent = {
      ...before,
      signups: [
        makeSignup({ id: 'Aeryn', memberId: 'm_aeryn', status: 'declined', updatedAt: 5 }),
        waiting,
      ],
    };
    expect(previous.find((row) => row.signupId === waiting.id)?.seated).toBe(false);
    expect(
      snapshotForEvent('g1', after, MEMBERS, 6).find((row) => row.signupId === waiting.id)?.seated,
    ).toBe(true);
    const diff = diffEventChanges('g1', after, MEMBERS, previous, 6);
    const next = {
      ...after,
      signups: [
        after.signups[0]!,
        { ...waiting, status: 'declined' as const, updatedBy: waiting.memberId, updatedAt: 7 },
      ],
    };
    const announced = [...previous, ...diff.changedRows, ...diff.quietRows];
    expect(diffEventChanges('g1', next, MEMBERS, announced, 8).dropouts).toMatchObject([
      { memberId: waiting.memberId },
    ]);
    expect(diff.lines).toEqual([]);
  });

  it('keeps leader edits quiet but posts the same change from the player', () => {
    const event = makeEvent();
    const aeryn = makeSignup({ id: 'Aeryn', memberId: 'm_aeryn' });
    const thorgrim = makeSignup({ id: 'Thorgrim', memberId: 'm_thorgrim' });
    const tickOf = (signups: Signup[]): TickEvent => ({
      event,
      timings: DEFAULT_TIMINGS,
      signups,
    });
    const previous = snapshotForEvent('g1', tickOf([aeryn, thorgrim]), MEMBERS, 1);
    const diffOf = (signups: Signup[]) =>
      diffEventChanges('g1', tickOf(signups), MEMBERS, previous, RAID_START);
    const edit = (updatedBy: string, change: Partial<Signup>) =>
      diffOf([{ ...aeryn, ...change, updatedBy, updatedAt: RAID_START }, thorgrim]);

    for (const change of [
      { status: 'late', lateMinutes: 15 },
      { status: 'bench' },
      { status: 'declined' },
      { spec: 'fury', role: 'melee' },
    ] satisfies Partial<Signup>[]) {
      const leader = edit('m_rook', change);
      expect(leader.lines).toEqual([]);
      expect(leader.dropouts).toEqual([]);
      expect(leader.quietRows.map((r) => r.memberId)).toContain('m_aeryn');
      const player = edit('m_aeryn', change);
      expect(player.lines.length + player.dropouts.length).toBe(1);
    }

    const removed = diffOf([thorgrim]);
    expect(removed.lines).toEqual([]);
    expect(removed.dropouts).toEqual([]);
    expect(removed.quietRows).toMatchObject([{ memberId: 'm_aeryn', signupId: null }]);
  });

  it('posts nothing for a leader bench across ticks, then posts the player going Late', async () => {
    const store = createMemoryCoordinatorStore();
    await store.setConfig('g1', { signupChannelId: 'ch_signups', leadsChannelId: 'ch_leads' }, 0);
    const discord = createFakeDiscord();
    const event = makeEvent();
    const signups = [
      makeSignup({ id: 'Aeryn', memberId: 'm_aeryn' }),
      makeSignup({ id: 'Thorgrim', memberId: 'm_thorgrim' }),
    ];
    const source = createStateSource(
      () => ({
        guildId: 'g1',
        events: [{ event, timings: DEFAULT_TIMINGS, signups }],
        members: MEMBERS,
      }),
      store,
    );
    const ports = {
      store,
      source,
      raids: createFakeRaids(),
      discord,
      polls: createFakePolls(),
    };
    const leadPosts = () => discord.sent.filter((m) => m.to === 'ch_leads' && m.kind === 'post');
    await runTick(ports, 'g1', RAID_START - 48 * HOUR);
    await runTick(ports, 'g1', RAID_START - 12 * HOUR);
    const before = leadPosts().length;

    const at = RAID_START - 11 * HOUR;
    signups[0] = { ...signups[0]!, roster: 'benched', updatedAt: at, updatedBy: 'm_rook' };
    const benched = await runTick(ports, 'g1', at);
    expect(benched.outcomes.filter((o) => o.rule === 'quiet-changes')).toHaveLength(1);
    const again = await runTick(ports, 'g1', at + 1);
    expect(again.outcomes.filter((o) => o.rule === 'quiet-changes')).toHaveLength(0);
    expect(leadPosts()).toHaveLength(before);

    signups[1] = { ...signups[1]!, status: 'late', lateMinutes: 15, updatedAt: at + 2 };
    await runTick(ports, 'g1', at + 2);
    expect(
      leadPosts()
        .slice(before)
        .map((m) => messageText(m.message)),
    ).toEqual([expect.stringContaining('**Thorgrim** is now Late, 15 minutes.')]);
  });

  it('renders a seated dropout alert naming Standby and seated flex, seated on the website (J61, #416)', () => {
    const event = makeEvent({ roleTargets: { tank: 4, healer: 2, melee: 2, ranged: 2 } });
    const sAeryn = makeSignup({
      id: 's_aeryn',
      memberId: 'm_aeryn',
      characterName: 'Aeryn',
      role: 'tank',
      group: 1,
      roster: 'rostered',
    });
    const sThorgrim = makeSignup({
      id: 's_thor',
      memberId: 'm_thorgrim',
      characterName: 'Thorgrim',
      class: 'warrior',
      spec: 'fury',
      role: 'melee',
      alsoRoles: ['tank'],
      roster: 'rostered',
      group: 2,
    });
    const sIronhide = makeSignup({
      id: 's_iron',
      memberId: 'm_ironhide',
      characterName: 'Ironhide',
      role: 'tank',
      status: 'bench',
    });
    const sMoonglade = makeSignup({
      id: 's_moon',
      memberId: 'm_moon',
      characterName: 'Moonglade',
      class: 'druid',
      spec: 'restoration',
      role: 'healer',
      alsoRoles: ['tank'],
      status: 'bench',
    });

    const before: TickEvent = {
      event,
      timings: DEFAULT_TIMINGS,
      signups: [sAeryn, sThorgrim, sIronhide, sMoonglade],
    };
    const previous = snapshotForEvent('g1', before, MEMBERS, RAID_START - 24 * HOUR);
    const after: TickEvent = {
      event,
      timings: DEFAULT_TIMINGS,
      signups: [
        { ...sAeryn, status: 'declined', note: 'family thing', updatedAt: RAID_START - 20 * HOUR },
        sThorgrim,
        sIronhide,
        sMoonglade,
      ],
    };

    const diff = diffEventChanges('g1', after, MEMBERS, previous, RAID_START - 20 * HOUR);
    expect(diff.dropouts).toHaveLength(1);
    const msg = renderDropoutAlert(after, diff.dropouts[0]!, MEMBERS);
    const text = messageText(msg);

    expect(text).toContain('**Aeryn** dropped out of Raid night · Molten Core');
    expect(text).toContain('Tanks 0/4 now.');
    expect(text).toContain('-# family thing');
    expect(text).toContain(
      'Standby who could tank: Ironhide (flex raider), Moonglade (can also tank).',
    );
    expect(text).toContain('Already seated who can tank: Thorgrim.');
    // Seating is on the website now: no Seat buttons, a pointer instead.
    expect(msg.components).toBeUndefined();
    expect(text).toContain("Seat someone from Officers' quarters' Tonight tab on the website.");
  });

  it('stays quiet before digest, seeds announcedState at digest, and posts changes once after digest (J69)', async () => {
    const store = createMemoryCoordinatorStore();
    await store.setConfig(
      'g1',
      { signupChannelId: 'ch_signups', leadsChannelId: 'ch_leads', opsChannelId: 'ch_ops' },
      0,
    );
    const discord = createFakeDiscord();
    const raids = createFakeRaids();
    const polls = createFakePolls();
    const event = makeEvent();
    const signups: Signup[] = [
      makeSignup({ id: 's_aeryn', memberId: 'm_aeryn', characterName: 'Aeryn', group: 1 }),
    ];
    const source = createStateSource(
      () => ({
        guildId: 'g1',
        events: [{ event, timings: DEFAULT_TIMINGS, signups }],
        members: MEMBERS,
      }),
      store,
    );
    const ports = { store, source, raids, discord, polls };

    // T-48h: post goes up, no digest, no change feed.
    await runTick(ports, 'g1', RAID_START - 48 * HOUR);
    signups.push(
      makeSignup({
        id: 's_gorrak',
        memberId: 'm_gorrak',
        characterName: 'Gorrak',
        class: 'rogue',
        spec: 'combat',
        role: 'melee',
      }),
    );
    await runTick(ports, 'g1', RAID_START - 40 * HOUR);
    expect(discord.sent.filter((m) => m.to === 'ch_leads')).toHaveLength(0);

    // T-12h: digest + party-draft post, seeding announcedState (2 members + 1 __raid__ meta row).
    await runTick(ports, 'g1', RAID_START - 12 * HOUR);
    const leadsAtDigest = discord.sent.filter((m) => m.to === 'ch_leads');
    expect(leadsAtDigest.length).toBeGreaterThanOrEqual(1);
    expect(store.announcedState.size).toBe(3);

    // T-10h: Gorrak changes to Late 15m -> one change-feed post in #leads.
    signups[1] = {
      ...signups[1]!,
      status: 'late',
      lateMinutes: 15,
      updatedAt: RAID_START - 10 * HOUR,
    };
    const leadsPosts = () => discord.sent.filter((m) => m.to === 'ch_leads' && m.kind === 'post');
    const beforeCount = leadsPosts().length;
    await runTick(ports, 'g1', RAID_START - 10 * HOUR);
    const afterLeads = leadsPosts();
    expect(afterLeads.length).toBe(beforeCount + 1);
    expect(messageText(afterLeads.at(-1)!.message)).toContain(
      '**Gorrak** is now Late, 15 minutes.',
    );

    // T-19h: No new changes -> nothing posted again.
    await runTick(ports, 'g1', RAID_START - 9 * HOUR);
    expect(leadsPosts().length).toBe(afterLeads.length);
  });

  it('posts lock-time open-seat suggestions to #leads once, seated on the website (#324, #416)', async () => {
    const store = createMemoryCoordinatorStore();
    await store.setConfig(
      'g1',
      { signupChannelId: 'ch_signups', leadsChannelId: 'ch_leads', opsChannelId: 'ch_ops' },
      0,
    );
    const discord = createFakeDiscord();
    const event = makeEvent({
      size: 10,
      roleTargets: { tank: 2, healer: 2, melee: 3, ranged: 3 },
      rosterApprovedAt: RAID_START - 10 * HOUR,
      rosterApprovedBy: 'm_rook',
    });
    const raids = createFakeRaids();
    const polls = createFakePolls();
    const signups: Signup[] = [
      makeSignup({
        id: 's_aeryn',
        memberId: 'm_aeryn',
        characterName: 'Aeryn',
        role: 'tank',
        roster: 'rostered',
        group: 1,
      }),
      makeSignup({
        id: 's_thor',
        memberId: 'm_thorgrim',
        characterName: 'Thorgrim',
        class: 'warrior',
        spec: 'fury',
        role: 'melee',
        alsoRoles: ['tank'],
        roster: 'rostered',
        group: 1,
      }),
      makeSignup({
        id: 's_iron',
        memberId: 'm_ironhide',
        characterName: 'Ironhide',
        role: 'tank',
        status: 'bench',
      }),
      makeSignup({
        id: 's_moon',
        memberId: 'm_moon',
        characterName: 'Moonglade',
        class: 'druid',
        spec: 'restoration',
        role: 'healer',
        alsoRoles: ['tank'],
        status: 'bench',
      }),
    ];

    const preview = renderLockOpenSeats({ event, timings: DEFAULT_TIMINGS, signups }, MEMBERS);
    const previewText = messageText(preview);
    expect(previewText).toContain('locked with **8 open seats** (2/10)');
    expect(previewText).toContain(
      'Standby who could tank: Ironhide (flex raider), Moonglade (can also tank).',
    );
    expect(previewText).toContain('Already seated who can tank: Thorgrim.');
    expect(preview.components).toBeUndefined();
    expect(previewText).toContain('Tonight tab on the website');

    const source = createStateSource(
      () => ({
        guildId: 'g1',
        events: [{ event, timings: DEFAULT_TIMINGS, signups }],
        members: MEMBERS,
      }),
      store,
    );
    const ports = { store, source, raids, discord, polls };

    await runTick(ports, 'g1', RAID_START - 48 * HOUR);
    await runTick(ports, 'g1', RAID_START - 2 * HOUR);
    const openSeatPosts = () =>
      discord.sent.filter(
        (m) => m.to === 'ch_leads' && m.kind === 'post' && m.message.content?.includes('open seat'),
      );
    expect(openSeatPosts()).toHaveLength(1);
    expect(buttonLabels(openSeatPosts()[0]!.message)).toEqual([]);

    // Re-running after lock does not duplicate the open-seat post.
    await runTick(ports, 'g1', RAID_START - 1 * HOUR);
    expect(openSeatPosts()).toHaveLength(1);
  });

  it('announces size/comp edits in #leads, warns when an approved raid shrinks below seated count, and suggests Standby when it grows', async () => {
    const store = createMemoryCoordinatorStore();
    await store.setConfig(
      'g1',
      { signupChannelId: 'ch_signups', leadsChannelId: 'ch_leads', opsChannelId: 'ch_ops' },
      0,
    );
    const discord = createFakeDiscord();
    const raids = createFakeRaids();
    const polls = createFakePolls();
    let event = makeEvent({
      size: 20,
      roleTargets: { tank: 2, healer: 4, melee: 7, ranged: 7 },
      rosterApprovedAt: RAID_START - 26 * HOUR,
      rosterApprovedBy: 'm_rook',
    });
    // 12 seated players (including two in group 4) + 1 Standby player.
    const seatSpec = (i: number): Pick<Signup, 'class' | 'spec' | 'role'> =>
      i < 2
        ? { class: 'warrior', spec: 'protection', role: 'tank' }
        : i < 5
          ? { class: 'priest', spec: 'holy', role: 'healer' }
          : { class: 'rogue', spec: 'combat', role: 'melee' };
    const seatedSignups: Signup[] = Array.from({ length: 12 }, (_, i) =>
      makeSignup({
        id: `s_seat_${i}`,
        memberId: `m_seat_${i}`,
        characterName: `Seated${i}`,
        ...seatSpec(i),
        roster: 'rostered',
        group: i < 10 ? Math.floor(i / 5) + 1 : 4,
      }),
    );
    const standbySignup = makeSignup({
      id: 's_iron',
      memberId: 'm_ironhide',
      characterName: 'Ironhide',
      role: 'tank',
      status: 'bench',
      roster: 'benched',
    });
    const signups = [...seatedSignups, standbySignup];
    const allMembers: TickMember[] = [
      ...MEMBERS,
      ...seatedSignups.map((s) => ({
        memberId: s.memberId,
        discordId: `d_${s.id}`,
        displayName: s.characterName,
        rank: 'raider' as const,
        dmOptOut: false,
      })),
    ];
    const source = createStateSource(
      () => ({
        guildId: 'g1',
        events: [{ event, timings: DEFAULT_TIMINGS, signups }],
        members: allMembers,
      }),
      store,
    );
    const ports = { store, source, raids, discord, polls };

    await runTick(ports, 'g1', RAID_START - 48 * HOUR);
    await runTick(ports, 'g1', RAID_START - 12 * HOUR); // seeds __raid__ metadata

    // Rook shrinks approved 20 -> 10 with 12 seated and updates healers target.
    event = {
      ...event,
      size: 10,
      roleTargets: { tank: 2, healer: 3, melee: 3, ranged: 2 },
      updatedAt: RAID_START - 10 * HOUR,
      updatedBy: 'm_rook',
    };
    await runTick(ports, 'g1', RAID_START - 10 * HOUR);
    const leadsPosts = () => discord.sent.filter((m) => m.to === 'ch_leads' && m.kind === 'post');
    const shrinkPost = messageText(leadsPosts().at(-1)!.message);
    expect(shrinkPost).toContain(
      '**Rook** set Raid night to 10 people, Healers 3, Melee 3, Ranged 2.',
    );
    expect(shrinkPost).toContain('Raid night is now 10 people with 12 seated. Move 2 to Standby.');

    // Public party post is held while overcommitted (never updated with > event.size seated).
    const overSizePublicEdit = discord.sent
      .filter((m) => m.to === 'ch_signups' && m.kind === 'edit')
      .map((m) => messageText(m.message))
      .find((t) => t.includes('Group 4 (over size)'));
    expect(overSizePublicEdit).toBeUndefined();

    // Meanwhile the #leads draft preserves Group 4 as "(over size)" without dropping anyone.
    const leadsDraft = renderPartyDraft({ event, timings: DEFAULT_TIMINGS, signups }, allMembers);
    expect(messageText(leadsDraft)).toContain('Group 4 (over size)');

    // Rook grows approved raid 10 -> 20 -> opens seats and names Standby in #leads.
    event = {
      ...event,
      size: 20,
      roleTargets: { tank: 3, healer: 4, melee: 7, ranged: 6 },
      updatedAt: RAID_START - 8 * HOUR,
      updatedBy: 'm_rook',
    };
    await runTick(ports, 'g1', RAID_START - 8 * HOUR);
    const grewPost = discord.sent.find(
      (m) =>
        m.to === 'ch_leads' &&
        m.kind === 'post' &&
        m.message.content?.includes('now has **8 open seats**'),
    );
    expect(grewPost).toBeDefined();
    expect(messageText(grewPost!.message)).toContain('Ironhide');
    expect(buttonLabels(grewPost!.message)).toEqual([]);
  });

  it('keeps 24h change and dropout alerts active in #leads past lock while the raid awaits approval (#345)', async () => {
    const store = createMemoryCoordinatorStore();
    await store.setConfig(
      'g1',
      { signupChannelId: 'ch_signups', leadsChannelId: 'ch_leads', opsChannelId: 'ch_ops' },
      0,
    );
    const discord = createFakeDiscord();
    const event = makeEvent({ size: 2, roleTargets: { tank: 1, healer: 1, melee: 0, ranged: 0 } });
    const raids = createFakeRaids();
    const polls = createFakePolls();
    const signups: Signup[] = [
      makeSignup({
        id: 's_aeryn',
        memberId: 'm_aeryn',
        characterName: 'Aeryn',
        role: 'tank',
        status: 'accepted',
      }),
      makeSignup({
        id: 's_moon',
        memberId: 'm_moon',
        characterName: 'Moonglade',
        class: 'druid',
        spec: 'restoration',
        role: 'healer',
        status: 'accepted',
      }),
      makeSignup({
        id: 's_gorrak',
        memberId: 'm_gorrak',
        characterName: 'Gorrak',
        class: 'rogue',
        spec: 'combat',
        role: 'melee',
        status: 'accepted',
      }),
    ];
    const source = createStateSource(
      () => ({
        guildId: 'g1',
        events: [{ event, timings: DEFAULT_TIMINGS, signups }],
        members: MEMBERS,
      }),
      store,
    );
    const ports = { store, source, raids, discord, polls };

    await runTick(ports, 'g1', RAID_START - 48 * HOUR);
    await runTick(ports, 'g1', RAID_START - 12 * HOUR); // digest + party-draft
    await runTick(ports, 'g1', RAID_START - 2 * HOUR); // unapproved: stays open, final roster held
    expect(event.status).toBe('open');

    // While awaiting approval past lock, Aeryn (seated tank) drops out and Moonglade goes Late 15m.
    signups[0] = {
      ...signups[0]!,
      status: 'declined',
      note: 'power out',
      updatedAt: RAID_START - 1 * HOUR,
    };
    signups[1] = {
      ...signups[1]!,
      status: 'late',
      lateMinutes: 15,
      updatedAt: RAID_START - 1 * HOUR,
    };
    const beforeLeads = discord.sent.filter((m) => m.to === 'ch_leads' && m.kind === 'post').length;
    await runTick(ports, 'g1', RAID_START - 1 * HOUR);
    const newLeads = discord.sent
      .filter((m) => m.to === 'ch_leads' && m.kind === 'post')
      .slice(beforeLeads)
      .map((m) => messageText(m.message));
    expect(newLeads.some((t) => t.includes('**Aeryn** dropped out'))).toBe(true);
    expect(newLeads.some((t) => t.includes('**Moonglade** is now Late, 15 minutes.'))).toBe(true);
  });
});

describe('a retail guild’s change lines (B5, #507)', () => {
  it('writes Blood Death Knight, and counts a Mythic raid’s tanks against 2', () => {
    const event = makeEvent({ size: 20, roleTargets: null, difficulty: 'mythic' });
    const tank = makeSignup({
      id: 's_vex',
      memberId: 'm_vex',
      characterName: 'Vex',
      class: 'deathknight',
      spec: 'blood',
      roster: 'rostered',
      group: 1,
    });
    const before: TickEvent = {
      event,
      timings: DEFAULT_TIMINGS,
      signups: [tank],
      flavor: 'retail',
    };
    const previous = snapshotForEvent('g1', before, MEMBERS, RAID_START - 24 * HOUR);
    const joined = makeSignup({
      id: 's_hex',
      memberId: 'm_hex',
      characterName: 'Hex',
      class: 'demonhunter',
      spec: 'vengeance',
      status: 'bench',
      updatedAt: RAID_START - 20 * HOUR,
    });
    const gone = { ...tank, status: 'declined' as const, updatedAt: RAID_START - 20 * HOUR };
    const after: TickEvent = { ...before, signups: [gone, joined] };
    const diff = diffEventChanges('g1', after, MEMBERS, previous, RAID_START - 20 * HOUR);
    expect(diff.lines).toEqual(['**Hex** signed up: Vengeance Demon Hunter, on Standby.']);
    expect(diff.dropouts.map((d) => d.characterName)).toEqual(['Vex']);
    const text = messageText(renderDropoutAlert(after, diff.dropouts[0]!, MEMBERS));
    expect(text).toContain('Tanks 0/2 now.');
    // The same raid on WoW: Forever plays to its own 20-player comp: 3 tanks.
    const forever = messageText(
      renderDropoutAlert({ ...after, flavor: undefined }, diff.dropouts[0]!, MEMBERS),
    );
    expect(forever).toContain('Tanks 0/3 now.');

    const switched: TickEvent = {
      ...before,
      signups: [{ ...tank, spec: 'frost', role: 'melee', updatedAt: RAID_START - 20 * HOUR }],
    };
    const lines = diffEventChanges('g1', switched, MEMBERS, previous, RAID_START - 20 * HOUR).lines;
    expect(lines).toEqual(['**Vex** switched to Frost Death Knight, melee.']);
  });
});
