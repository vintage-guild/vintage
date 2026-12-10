// JTBD: opt-out attendance and the weekly plan post (second-guild plan, workstream D). One test per job in
// docs/jtbd/opt-out.md; the ids match. A guild where everyone of the raiding ranks is expected at
// every raid and only says when they're out, driven only through commands, ticks, and clicks.
import { decodeRaidExport, encodeBridge } from '@vintage/bridge-format';
import luaMade from '@vintage/bridge-format/fixtures/lua-made.json';
import { buttonLabels, messageText } from '@vintage/coordinator/testing';
import type { Caller } from '@vintage/guild-kit';
import type { RaidEvent, Signup } from '@vintage/raids/contract';
import { beforeEach, describe, expect, it } from 'vitest';
import { createHost, HOUR, type Host, OPS_CHANNEL, ROLES, SIGNUP_CHANNEL } from './host';

/** Wed 28 Oct 2026, 20:00 New York (EDT). */
const WED = Date.UTC(2026, 9, 29, 0);
/** Sat 24 Oct 2026, 12:00 New York: four days before the Wednesday raid. */
const SATURDAY_NOON = Date.UTC(2026, 9, 24, 16);

interface Guild {
  host: Host;
  ana: Caller; // officer
  rook: Caller; // raid leader
  aeryn: Caller; // raider
  bram: Caller; // raider
  cade: Caller; // raider
  dara: Caller; // raider, the night's bench
  pip: Caller; // member: not an expected rank
  chars: Record<string, string>;
}

async function createGuild(): Promise<Guild> {
  const host = createHost(SATURDAY_NOON);
  const join = (id: string, name: string, role: string) =>
    host.discordMember(`50000000000000000${id}`, name, [role]);
  const g = {
    host,
    ana: await join('1', 'Ana', ROLES.officer),
    rook: await join('2', 'Rook', ROLES.raidLeader),
    aeryn: await join('3', 'Aeryn', ROLES.raider),
    bram: await join('4', 'Bram', ROLES.raider),
    cade: await join('5', 'Cade', ROLES.raider),
    dara: await join('6', 'Dara', ROLES.raider),
    pip: await join('7', 'Pip', ROLES.member),
    chars: {} as Record<string, string>,
  };
  const add = async (who: Caller, key: string, name: string, cls: string, spec: string) => {
    g.chars[key] = (
      await host.ok<{ id: string }>(who, 'character-add', { name, class: cls, spec })
    ).id;
  };
  await add(g.ana, 'ana', 'Anarra', 'paladin', 'holy');
  await add(g.rook, 'rook', 'Rookwood', 'druid', 'feral-tank');
  await add(g.aeryn, 'aeryn', 'Aeryn', 'warrior', 'protection');
  await add(g.bram, 'bram', 'Bramble', 'priest', 'holy');
  await add(g.cade, 'cade', 'Cadence', 'mage', 'frost');
  await add(g.dara, 'dara', 'Daralis', 'rogue', 'combat');
  await add(g.pip, 'pip', 'Pipkin', 'hunter', 'marksmanship');
  return g;
}

/** An officer schedules Wednesday nights and turns opt-out attendance on, once. */
async function optOutNights(g: Guild): Promise<RaidEvent> {
  await g.host.ok(g.ana, 'schedule-create', {
    name: 'Raid night',
    instance: 'Molten Core',
    size: 40,
    weekdays: ['wed'],
    time: '20:00',
    timeZone: 'America/New_York',
  });
  await g.host.configureCoordinator({ attendance: 'opt-out', dmReminders: true });
  await g.host.tick();
  return (await g.host.ok<{ event: RaidEvent }[]>(g.aeryn, 'raid-list', {}))[0]!.event;
}

const inNames = async (g: Guild, eventId: string) =>
  (await g.host.ok<Signup[]>(g.aeryn, 'signup-list', { eventId }))
    .filter((s) => s.status === 'accepted' || s.status === 'late')
    .map((s) => s.characterName)
    .sort();

const content = (r: unknown) => (r as { data?: { content?: string } }).data?.content ?? '';

describe('JTBD: opt-out attendance', () => {
  let g: Guild;
  beforeEach(async () => {
    g = await createGuild();
  });

  it('J89 · in an opt-out guild the raiders are in without answering, and only who is out shows', async () => {
    const wed = await optOutNights(g);
    expect(
      (await g.host.ok<{ attendance: string }>(g.aeryn, 'coordinator-attendance-get', {}))
        .attendance,
    ).toBe('opt-out');

    // Nobody answered, and every expected rank is in on their main (Pip is a member: not
    // expected, so not counted).
    expect(await inNames(g, wed.id)).toEqual([
      'Aeryn',
      'Anarra',
      'Bramble',
      'Cadence',
      'Daralis',
      'Rookwood',
    ]);
    const card = () => g.host.sentTo(SIGNUP_CHANNEL)[0]!.message;
    expect(messageText(card())).toContain("Everyone's in unless they're out");
    expect(buttonLabels(card())).toEqual(["I'm in", 'Late', 'Tentative', "I'm out", 'Manage']);

    // Bram can't make it and says so from the post; the reply says Out.
    const out = await g.host.discordUi.click(g.bram.discordId!, `signup:${wed.id}:declined`);
    expect(content(out)).toMatch(/^\*\*Out\*\* for Raid night as \*\*Bramble\*\*/);

    // Cade posts an absence for the night, after being counted in: they're out too.
    await g.host.ok(g.cade, 'absence-add', { from: '2026-10-28', reason: 'work trip' });
    await g.host.tick();
    expect(await inNames(g, wed.id)).toEqual(['Aeryn', 'Anarra', 'Daralis', 'Rookwood']);
    const latest = g.host.editsTo(SIGNUP_CHANNEL).at(-1)!.message;
    expect(messageText(latest)).toContain('**4** in');
    expect(messageText(latest)).toContain('**Out** Bramble · Cade');

    // Bram changes their mind: I'm in takes it back.
    await g.host.discordUi.click(g.bram.discordId!, `signup:${wed.id}:accepted`);
    expect(await inNames(g, wed.id)).toContain('Bramble');

    // Nobody is chased: no reminders in the channel, no DMs, and no "Not answered" for officers.
    for (const before of [72, 24, 12]) {
      g.host.clock.advance(WED - before * HOUR - g.host.clock.now());
      await g.host.tick();
    }
    expect(g.host.sentTo(SIGNUP_CHANNEL)).toHaveLength(1); // the card, nothing else
    expect(g.host.discord.sent.filter((m) => m.kind === 'dm')).toEqual([]);
    const digest = g.host.sentTo(OPS_CHANNEL).find((m) => m.message.content?.includes('confirmed'));
    expect(digest?.message.content).toMatch(/5\/40 confirmed/);
    expect(digest?.message.content).not.toMatch(/Not answered|Everyone expected has answered/);
    expect(digest?.message.content).toMatch(/Absent \(1\): Cade \(work trip\)/);
  });

  it('J90 · officers set the night’s group and bench in an opt-out guild, and the bench is credited', async () => {
    const wed = await optOutNights(g);
    // Daralis was counted in without answering; the officers bench her for the night.
    const signups = await g.host.ok<Signup[]>(g.rook, 'signup-list', { eventId: wed.id });
    const daralis = signups.find((s) => s.characterName === 'Daralis')!;
    expect(daralis).toMatchObject({ status: 'accepted', implicit: true });
    await g.host.ok(g.rook, 'roster-bench', { signupId: daralis.id });
    // Benching is the officers' call: she stays in (Standby), counted, and the sync leaves it be.
    await g.host.tick();
    expect(
      (await g.host.ok<Signup[]>(g.rook, 'signup-list', { eventId: wed.id })).find(
        (s) => s.id === daralis.id,
      ),
    ).toMatchObject({ roster: 'benched', implicit: true });

    g.host.clock.advance(WED + 4 * HOUR - g.host.clock.now()); // the raid is over
    const base = decodeRaidExport(luaMade.strings['raid-export-night.v1']!);
    if (!base.ok) throw new Error(base.error.message);
    const encoded = encodeBridge({
      ...base.value,
      standby: [{ characterId: g.chars.dara!, name: 'Daralis', reason: 'standby' }],
    });
    if (!encoded.ok) throw new Error(encoded.error.message);
    expect(
      await g.host.run(g.ana, 'raid-export-record', {
        exportString: encoded.value,
        eventId: wed.id,
      }),
    ).toMatchObject({ success: true });
    const { attendance } = await g.host.ok<{
      attendance: { name: string; memberId: string | null; stoodBy?: boolean }[];
    }>(g.aeryn, 'attendance-list', { eventId: wed.id });
    // Standing by counts as full attendance (AGENTS.md, 2026-10-30).
    expect(attendance.find((a) => a.name === 'Daralis')).toMatchObject({
      memberId: g.dara.memberId,
      stoodBy: true,
    });
  });

  it('J91 · officers post the week’s plan with who’s out, once, and it stays current', async () => {
    const wed = await optOutNights(g);
    await g.host.configureCoordinator({
      attendance: 'opt-out',
      planPost: true,
      planPostDay: 'mon',
      planPostTime: '18:00',
      planPostTimeZone: 'America/New_York',
    });
    // Raiders don't write the plan; officers do, ahead of Monday's post.
    expect(
      await g.host.run(g.aeryn, 'coordinator-plan-set', { text: 'Wipe night', week: 'next' }),
    ).toMatchObject({ error: { code: 'COMMAND_NOT_FOUND' } });
    await g.host.ok(g.ana, 'coordinator-plan-set', {
      text: 'Wednesday: Molten Core full clear. Flasks on.',
      week: 'next',
    });
    await g.host.ok(g.cade, 'absence-add', { from: '2026-10-28', reason: 'work trip' });
    await g.host.tick();

    // The raid leader previews it; nothing is posted before Monday 18:00.
    const preview = await g.host.ok<{
      week: string;
      plan: { text: string } | null;
      raids: { eventId: string; out: string[] }[];
    }>(g.rook, 'coordinator-plan-preview', { week: 'next' });
    expect(preview).toMatchObject({
      week: '2026-10-26',
      plan: { text: 'Wednesday: Molten Core full clear. Flasks on.' },
      raids: [{ eventId: wed.id, out: ['Cade'] }],
    });
    const planPosts = () =>
      g.host
        .sentTo(SIGNUP_CHANNEL)
        .filter((m) => messageText(m.message).includes('Plan for the week of Oct 26'));
    expect(planPosts()).toEqual([]);

    // Monday 26 Oct, 18:00 New York: one post, however many ticks run.
    g.host.clock.advance(Date.UTC(2026, 9, 26, 22) - g.host.clock.now());
    await g.host.tick();
    await g.host.tick();
    expect(planPosts()).toHaveLength(1);
    const posted = messageText(planPosts()[0]!.message);
    expect(posted).toContain('Wednesday: Molten Core full clear. Flasks on.');
    expect(posted).toContain('**Out** Cade');

    // Bram says he's out: the same post is edited to name him too.
    await g.host.discordUi.click(g.bram.discordId!, `signup:${wed.id}:declined`);
    await g.host.tick();
    const edited = g.host
      .editsTo(SIGNUP_CHANNEL)
      .filter((m) => m.messageId === planPosts()[0]!.messageId);
    expect(messageText(edited.at(-1)!.message)).toContain('**Out** Bramble, Cade');
    expect(planPosts()).toHaveLength(1);
  });

  it('J92 · a leader takes someone off a raid in an opt-out guild, and it sticks until undone', async () => {
    const wed = await optOutNights(g);
    const signups = await g.host.ok<Signup[]>(g.rook, 'signup-list', { eventId: wed.id });
    // Cade said "I'm in" themselves; Bramble was counted in without answering.
    await g.host.discordUi.click(g.cade.discordId!, `signup:${wed.id}:accepted`);
    const cadence = (await g.host.ok<Signup[]>(g.rook, 'signup-list', { eventId: wed.id })).find(
      (s) => s.characterName === 'Cadence',
    )!;
    const bramble = signups.find((s) => s.characterName === 'Bramble')!;
    expect(bramble.implicit).toBe(true);

    // Rook takes both off the night; ticks no longer count them back in.
    for (const signup of [cadence, bramble]) {
      expect(await g.host.run(g.rook, 'roster-remove', { signupId: signup.id })).toMatchObject({
        success: true,
        data: { staysOff: true },
      });
    }
    await g.host.tick();
    await g.host.tick();
    expect(await inNames(g, wed.id)).toEqual(['Aeryn', 'Anarra', 'Daralis', 'Rookwood']);
    const { event } = await g.host.ok<{ event: RaidEvent }>(g.rook, 'raid-get', {
      eventId: wed.id,
    });
    expect(event.removedMembers?.map((r) => r.memberId).sort()).toEqual(
      [g.bram.memberId, g.cade.memberId].sort(),
    );
    const latest = g.host.editsTo(SIGNUP_CHANNEL).at(-1)!.message;
    expect(messageText(latest)).toContain('**Out** Bram · Cade');

    // Rook changes their mind about Bram: roster-restore, and the next tick counts him in.
    await g.host.ok(g.rook, 'roster-restore', { eventId: wed.id, memberId: g.bram.memberId });
    await g.host.tick();
    expect(await inNames(g, wed.id)).toContain('Bramble');
    // Cade answers "I'm in" again: their own answer wins, as always.
    await g.host.discordUi.click(g.cade.discordId!, `signup:${wed.id}:accepted`);
    await g.host.tick();
    expect(await inNames(g, wed.id)).toContain('Cadence');
  });
});
