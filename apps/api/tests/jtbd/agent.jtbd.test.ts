// JTBD: the guild agent (docs/jtbd/agent.md). A raider asks Random in Discord, confirms a change it
// prepared, an officer sees the notes that need them, and help fits each rank. Only the OpenAI turn is stood in for:
// agentUi.answer calls the same registry tools the agent would, as the asking member.

import { recordProgress } from '@vintage/agent/commands';
import { createFakeDecisions } from '@vintage/decisions/testing';
import type { Caller } from '@vintage/guild-kit';
import type { RaidEvent, Signup } from '@vintage/raids/contract';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHost, DAY, type Host, OPS_CHANNEL, ROLES, SIGNUP_CHANNEL } from './host';

// These tests cover the poll surfaces, so they run with Polls on; help-polls-off.test.ts covers
// the flag being off.
vi.mock('@vintage/features', () => ({ FEATURES: { polls: true }, featureOn: () => true }));

interface Guild {
  host: Host;
  officer: Caller;
  aeryn: Caller; // raider
  raid: RaidEvent;
}

const AERYN = '500000000000000003';

async function createGuild(): Promise<Guild> {
  const host = createHost();
  const officer = await host.discordMember('500000000000000001', 'Vex', [ROLES.officer]);
  const aeryn = await host.discordMember(AERYN, 'Aeryn', [ROLES.raider]);
  await host.ok(aeryn, 'character-add', {
    name: 'Aeryn',
    class: 'priest',
    spec: 'holy',
    isMain: true,
  });
  await host.configureCoordinator({ signupChannelId: SIGNUP_CHANNEL, opsChannelId: OPS_CHANNEL });
  const raid = await host.ok<RaidEvent>(officer, 'raid-create', {
    name: 'Molten Core',
    instance: 'Molten Core',
    size: 20,
    startsAt: host.clock.now() + 4 * DAY,
  });
  return { host, officer, aeryn, raid };
}

const content = (response: unknown) =>
  (response as { data?: { content?: string } } | null)?.data?.content ?? '';

describe('Guild agent', () => {
  let g: Guild;
  beforeEach(async () => {
    g = await createGuild();
  });

  it('J25 · Ask Random about the guild, privately', async () => {
    const deferred = await g.host.agentUi.ask(AERYN, 'when is the next raid?');
    // Private "thinking" reply now; the answer edits it when the turn ends.
    expect(deferred).toEqual({ type: 5, data: { flags: 64 } });
    const [queued] = g.host.agentUi.queued;
    expect(queued?.delivery).toEqual({
      kind: 'discord',
      applicationId: 'app',
      token: `token-${AERYN}`,
    });

    const reply = await g.host.agentUi.answer(
      queued!.runId,
      [{ tool: 'afd-call', args: { name: 'raid-list', input: {} } }],
      'Molten Core, in four days.',
    );
    expect(reply.content).toBe('Molten Core, in four days.');
    expect(reply.components).toEqual([]);

    // Only members ask, one question at a time, and within the caps.
    expect(content(await g.host.agentUi.ask('500000000000000099', 'hi'))).toMatch(
      /I don't know you yet/,
    );
    await g.host.ok(g.officer, 'agent-config-set', { memberDailyAsks: 1 });
    expect(content(await g.host.agentUi.ask(AERYN, 'and next week?'))).toMatch(
      /You have asked 1 questions today \(limit 1\)\. The limit resets at midnight UTC\./,
    );
  });

  it('J26 · Confirm a change Random prepared for me', async () => {
    await g.host.agentUi.ask(AERYN, 'mark me tentative for Molten Core');
    const { runId } = g.host.agentUi.queued[0]!;
    const characters = await g.host.ok<{ id: string }[]>(g.aeryn, 'character-list');
    const reply = await g.host.agentUi.answer(
      runId,
      [
        {
          tool: 'afd-call',
          args: {
            name: 'signup-set',
            input: { eventId: g.raid.id, characterId: characters[0]!.id, status: 'tentative' },
          },
        },
      ],
      'Press Confirm to mark you tentative.',
    );
    expect(reply.content).toMatch(/\*\*Change 1:\*\* signup-set: .*status tentative/);
    const row = reply.components?.[0] as { components: { custom_id: string }[] } | undefined;
    const [confirm, drop] = row?.components ?? [];
    expect(drop?.custom_id).toMatch(/^agent:no:/);

    // Nothing changed yet.
    const before = await g.host.ok<Signup | null>(g.aeryn, 'signup-get', { eventId: g.raid.id });
    expect(before).toBeNull();

    const execute = vi.spyOn(g.host.deps.agentRunner, 'run');
    // Someone else's click does nothing; Aeryn's runs it.
    const officerClick = await g.host.agentUi.click(
      '500000000000000001',
      confirm!.custom_id,
      reply.content!,
    );
    expect(officerClick).toMatchObject({ type: 4, data: { flags: 64 } });
    expect(content(officerClick)).toMatch(/No pending change/);
    const done = await g.host.agentUi.click(AERYN, confirm!.custom_id, reply.content!);
    expect(content(done)).toMatch(/Done\.$/);
    const after = await g.host.ok<Signup>(g.aeryn, 'signup-get', { eventId: g.raid.id });
    expect(after.status).toBe('tentative');

    // A replay displays the stored outcome without repeating the command.
    expect(content(await g.host.agentUi.click(AERYN, confirm!.custom_id, reply.content!))).toMatch(
      /Done\.$/,
    );
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it.each(['done', 'expired', 'failed'])(
    'J26 · keeps change 2 usable after change 1 is %s',
    async (outcome) => {
      const { agentUi, clock } = g.host;
      await agentUi.ask(AERYN, 'prepare two changes');
      const { runId } = agentUi.queued[0]!;
      const [main] = await g.host.ok<{ id: string }[]>(g.aeryn, 'character-list');
      const reply = await agentUi.answer(
        runId,
        ['Aeryn', 'Vela'].map((name, i) => ({
          tool: 'afd-call',
          args:
            i === 0 && outcome === 'expired'
              ? { name: 'character-remove', input: { characterId: main!.id } }
              : {
                  name: 'character-add',
                  input: {
                    name: i === 0 && outcome !== 'failed' ? 'Lumi' : name,
                    class: 'priest',
                    spec: 'holy',
                  },
                },
        })),
        'Two changes.',
      );
      const rows = reply.components as { components: { custom_id: string }[] }[];
      expect(rows).toHaveLength(2);
      if (outcome === 'expired') clock.advance(6 * 60_000);
      const first = await agentUi.click(AERYN, rows[0]!.components[0]!.custom_id, 'stale');
      expect(content(first)).toContain('Two changes.');
      const expected = {
        done: 'Done.',
        expired: 'Not done: expired',
        failed: 'Not done: Aeryn is already',
      };
      expect(content(first)).toContain(expected[outcome as keyof typeof expected]);
      const remaining = (first as { data: { components: typeof rows } }).data.components;
      expect(remaining).toEqual([rows[1]]);
      const last = await agentUi.click(
        AERYN,
        remaining[0]!.components[1]!.custom_id,
        content(first),
      );
      expect(content(last)).toContain('Dropped');
      expect(content(last)).toContain(outcome === 'done' ? 'Done.' : 'Not done:');
      expect(last).toMatchObject({ data: { components: [] } });
    },
  );

  it('J26 · removes an overdue sibling even before the expiry sweep', async () => {
    const { agentUi, clock } = g.host;
    await agentUi.ask(AERYN, 'prepare two changes');
    const { runId } = agentUi.queued[0]!;
    const reply = await agentUi.answer(
      runId,
      ['Lumi', 'Vela'].map((name) => ({
        tool: 'afd-call',
        args: { name: 'character-add', input: { name, class: 'priest', spec: 'holy' } },
      })),
      'Two changes.',
    );
    const [first] = reply.components as { components: { custom_id: string }[] }[];
    clock.advance(DAY);
    const expired = await agentUi.click(AERYN, first!.components[0]!.custom_id, reply.content!);
    expect(content(expired).match(/Not done: expired/g)).toHaveLength(2);
    expect(expired).toMatchObject({ data: { components: [] } });
  });

  it('J33 · Ask Random beside the work and confirm its changes', async () => {
    // The officers' side panel on the website: the question carries the page and the raid in
    // view; the panel reads the run as it works, confirms the prepared change, and can stop.
    const context = {
      page: 'Officers’ quarters · Tonight',
      selection: { kind: 'raid' as const, id: g.raid.id, label: 'Molten Core' },
    };
    const { runId } = await g.host.ok<{ runId: string }>(g.officer, 'agent-ask', {
      question: 'Approve the roster for this raid',
      thread: 'tab-1',
      context,
    });
    type View = {
      status: string;
      context: unknown;
      notes: string[];
      toolCalls: { command: string | null; summary: string | null }[];
      confirmations: { id: string; status: string }[];
      answer: string | null;
      cancelRequested: boolean;
    };
    const view = () => g.host.ok<View>(g.officer, 'agent-run-get', { runId });
    expect((await view()).context).toEqual(context);

    // While the turn runs, the panel shows the agent's note.
    const store = g.host.deps.agent;
    await store.updateRun(g.officer.guildId, runId, { status: 'running' });
    await recordProgress(store, g.officer.guildId, runId, {
      notes: ['I’ll prepare approving Molten Core.'],
      draft: null,
    });
    expect(await view()).toMatchObject({
      status: 'running',
      notes: ['I’ll prepare approving Molten Core.'],
    });

    // The turn ends with the approval prepared, not done: one row, one change to confirm.
    await g.host.agentUi.answer(
      runId,
      [{ tool: 'afd-call', args: { name: 'roster-approve', input: { eventId: g.raid.id } } }],
      'Press Confirm to approve the roster.',
    );
    const answered = await view();
    expect(answered.toolCalls).toMatchObject([
      { command: 'roster-approve', summary: 'roster-approve' },
    ]);
    expect(answered.confirmations).toMatchObject([{ status: 'pending' }]);
    const before = await g.host.ok<{ event: RaidEvent }>(g.officer, 'raid-get', {
      eventId: g.raid.id,
    });
    expect(before.event.status).toBe('open');

    // Confirm from the panel runs it.
    await g.host.ok(g.officer, 'agent-confirm', { confirmationId: answered.confirmations[0]!.id });
    const after = await g.host.ok<{ event: RaidEvent }>(g.officer, 'raid-get', {
      eventId: g.raid.id,
    });
    expect(after.event.rosterApprovedAt).not.toBeNull();
    expect(after.event.status).toBe('open');

    // A reload reads the conversation back by thread.
    const thread = await g.host.ok<{ id: string }[]>(g.officer, 'agent-runs', { thread: 'tab-1' });
    expect(thread.map((r) => r.id)).toEqual([runId]);

    // A second question, stopped while it works.
    const second = await g.host.ok<{ runId: string }>(g.officer, 'agent-ask', {
      question: 'Compare every raid this month',
      thread: 'tab-1',
    });
    await store.updateRun(g.officer.guildId, second.runId, { status: 'running' });
    expect(await g.host.ok(g.officer, 'agent-cancel', { runId: second.runId })).toMatchObject({
      status: 'stopping',
    });
    expect(
      await g.host.ok<View>(g.officer, 'agent-run-get', { runId: second.runId }),
    ).toMatchObject({ status: 'running', cancelRequested: true });
  });

  it('J27 · See the signup notes that need an officer', async () => {
    const characters = await g.host.ok<{ id: string }[]>(g.aeryn, 'character-list');
    await g.host.ok(g.aeryn, 'signup-set', {
      eventId: g.raid.id,
      characterId: characters[0]!.id,
      status: 'accepted',
      note: 'can I bring my alt Kol instead?',
    });
    g.host.agentUi.setDecisions(
      createFakeDecisions({
        kind_0: { choice: 'swap', confidence: 0.95 },
        officer_0: { predicate: 0.9 },
      }),
    );
    await g.host.tick();
    g.host.clock.advance(3.5 * DAY); // the raid is 4 days out; the digest goes 12h before
    await g.host.tick();
    const digest = g.host
      .sentTo(OPS_CHANNEL)
      .map((m) => m.message.content ?? '')
      .find((c) => c.includes('confirmed'));
    expect(digest).toMatch(
      /\*\*Needs an officer\*\* \(1\): Aeryn \(can I bring my alt Kol instead\?\)/,
    );
  });

  it('J77 · Find out what I can do, for my rank', async () => {
    const ROOK = '500000000000000002';
    await g.host.discordMember(ROOK, 'Rook', [ROLES.raidLeader]);
    const page = (response: unknown) =>
      (response as { data: { flags: number; embeds: { title: string; description: string }[] } })
        .data;

    // A raider: privately, what they can do first; one line on what raid leaders can do.
    const raider = page(await g.host.helpUi.slash(AERYN));
    expect(raider.flags).toBe(64);
    expect(raider.embeds[0]?.title).toBe('Random help');
    expect(raider.embeds[0]?.description).toContain('You can use `/vintage poll create`.');
    expect(raider.embeds[0]?.description).toContain(
      '-# Raid leaders and officers can: `/vintage event create`, `/vintage event pick-night`.',
    );
    const raiderEvents = page(await g.host.helpUi.slash(AERYN, { group: 'event' }));
    expect(raiderEvents.embeds[0]?.description).toContain('Your rank can’t use these yet.');

    // A raid leader: the event commands, their options, and examples.
    const leader = page(await g.host.helpUi.slash(ROOK, { topic: 'events' }));
    expect(leader.embeds[0]?.title).toBe('Random help: Events');
    expect(leader.embeds[0]?.description).toContain(
      '**`/vintage event create`** · Make a one-off event, open for signups',
    );
    expect(leader.embeds[0]?.description).toContain('**Examples**');

    // Someone Random doesn't know yet: the role-sync note and what anyone can do.
    const stranger = page(await g.host.helpUi.slash('500000000000000099'));
    expect(stranger.embeds[0]?.description).toMatch(/^-# I don't know you yet/);
    expect(stranger.embeds[0]?.description).toContain('You can use `/vintage apply`');

    // Asking in plain words: the agent reads the same page as the member.
    await g.host.agentUi.ask(AERYN, 'how do I make a dungeon run?');
    const { runId } = g.host.agentUi.queued[0]!;
    await g.host.agentUi.answer(
      runId,
      [{ tool: 'afd-call', args: { name: 'help-get', input: { topic: 'events' } } }],
      'Raid leaders and officers make events with /vintage event create.',
    );
    const read = await g.host.deps.agent.getToolResult('guild-test', runId, 'call-0');
    expect(read?.output).toContain('Your rank can’t use these yet.');
    expect(read?.output).toContain('Raid leaders and officers can: `/vintage event create`');
  });

  it('J79 · Sign up with a character, spec, or role by asking', async () => {
    const warrior = await g.host.ok<{ id: string; role: string; rolePicked: boolean }>(
      g.aeryn,
      'character-add',
      { name: 'Kael', class: 'warrior', spec: 'fury', isMain: false },
    );
    g.host.agentUi.setDecisions(
      createFakeDecisions({ route: { choice: 'own-change', confidence: 0.95 } }),
    );

    const deferred = await g.host.agentUi.ask(
      AERYN,
      'put me down as a tank on my warrior for Molten Core',
    );
    expect(deferred).toEqual({ type: 5, data: { flags: 64 } });
    const { runId } = g.host.agentUi.queued[0]!;

    // Both full discovery and filtered discovery include signup-suggest (read-only) and signup-set.
    const reply = await g.host.agentUi.answer(
      runId,
      [
        { tool: 'afd-discover', args: {} },
        { tool: 'afd-detail', args: { name: 'signup-set' } },
        { tool: 'afd-call', args: { name: 'signup-suggest', input: { eventId: g.raid.id } } },
        { tool: 'afd-call', args: { name: 'character-list', input: {} } },
        {
          tool: 'afd-call',
          args: {
            name: 'signup-set',
            input: {
              eventId: g.raid.id,
              characterId: warrior.id,
              status: 'accepted',
              spec: 'fury',
              role: 'tank',
            },
          },
        },
      ],
      'Press Confirm to sign up for Molten Core on Kael (Fury Warrior, tank).',
    );

    // signup-suggest is read-only and discoverable; signup-set exposes spec and role and confirms.
    const discovered = JSON.parse(
      (await g.host.deps.agent.getToolResult('guild-test', runId, 'call-0'))!.output,
    ) as { name: string; changesData: boolean }[];
    expect(discovered).toContainEqual(
      expect.objectContaining({ name: 'signup-suggest', changesData: false }),
    );
    expect(discovered).toContainEqual(
      expect.objectContaining({ name: 'signup-set', changesData: true }),
    );

    const detail = JSON.parse(
      (await g.host.deps.agent.getToolResult('guild-test', runId, 'call-1'))!.output,
    ) as { input: { properties: Record<string, unknown> } };
    expect(detail.input.properties).toHaveProperty('spec');
    expect(detail.input.properties).toHaveProperty('role');

    const suggested = JSON.parse(
      (await g.host.deps.agent.getToolResult('guild-test', runId, 'call-2'))!.output,
    ) as { success: boolean; data: { characterName: string; spec: string; role: string } };
    expect(suggested.success).toBe(true);
    expect(suggested.data).toMatchObject({ characterName: 'Aeryn', spec: 'holy', role: 'healer' });

    // Only signup-set created a confirmation; the reply names character, spec, and role.
    expect(reply.content).toContain('Kael (Fury Warrior, tank)');
    expect(reply.content).toMatch(
      /\*\*Change 1:\*\* signup-set: status accepted, spec fury, role tank/,
    );
    const confirmations = await g.host.deps.agent.listConfirmations('guild-test', runId);
    expect(confirmations).toHaveLength(1);
    expect(
      await g.host.ok<Signup | null>(g.aeryn, 'signup-get', { eventId: g.raid.id }),
    ).toBeNull();

    // Confirm runs signup-set with the alt, spec, and role; the saved character keeps its role.
    const row = reply.components?.[0] as { components: { custom_id: string }[] } | undefined;
    const confirm = row?.components?.[0];
    const done = await g.host.agentUi.click(AERYN, confirm!.custom_id, reply.content!);
    expect(content(done)).toMatch(/Done\.$/);

    const signup = await g.host.ok<Signup>(g.aeryn, 'signup-get', { eventId: g.raid.id });
    expect(signup).toMatchObject({
      characterId: warrior.id,
      characterName: 'Kael',
      spec: 'fury',
      role: 'tank',
      rolePicked: true,
      status: 'accepted',
    });
    const saved = await g.host.ok<{ id: string; role: string; rolePicked: boolean }[]>(
      g.aeryn,
      'character-list',
    );
    expect(saved.find((c) => c.id === warrior.id)).toMatchObject({
      role: 'melee',
      rolePicked: false,
    });
  });
});

describe('Raid insights', () => {
  const BRIN = '500000000000000004';
  const death = (player: string, t: number) => ({
    t,
    player,
    pull: 0,
    damage_last_10s: 9000,
    killing_blow: { source: 'Ragnaros', spell: 'Lava Burst', amount: 4000 },
    last_hits: [],
    own_casts_last_8s: [],
    environment: false,
  });
  const upload = {
    schema: 'farsight.run',
    version: 1,
    parser: { name: '@farsight/core', version: '0.1.0' },
    run: {
      run_key: 'WoWCombatLog-110526.txt:1793000000',
      file: 'WoWCombatLog-110526.txt',
      start_ts: 1793000000,
      end_ts: 1793003600,
      start_offset: 0,
      end_offset: 1,
      zone_id: 409,
      zone_name: 'Molten Core',
      difficulty: 0,
      is_instance: true,
      map_id: null,
      map_name: null,
      map_bounds: null,
      build: '1.60.1',
      project: '18',
      events: 1000,
      duration: 3600,
      in_combat: 2400,
      between_pulls: 1200,
      avg_gap: 30,
      longest_gap: null,
      tank: 'Tankard-Realm',
      roster: [
        { name: 'Tankard-Realm', done: 100, heal: 0, taken: 50000, deaths: 0 },
        { name: 'Aeryn-Realm', done: 10, heal: 90000, taken: 8000, deaths: 2 },
        { name: 'Brin-Realm', done: 60000, heal: 0, taken: 6000, deaths: 0 },
      ],
      pulls: [],
      deaths: [death('Aeryn-Realm', 125), death('Aeryn-Realm', 1810)],
      interrupts: [],
      kicks: [{ player: 'Brin-Realm', attempts: 6, landed: 2 }],
      abilities: [],
      mobs: [],
      encounters: [],
    },
  };

  it('J30 · Get a private note on what the log says I could do better', async () => {
    const { host, officer, aeryn } = await createGuild();
    const brin = await host.discordMember(BRIN, 'Brin', [ROLES.raider]);
    await host.ok(brin, 'character-add', {
      name: 'Brin',
      class: 'rogue',
      spec: 'combat',
      isMain: true,
    });

    const imported = await host.ok<{ runId: string; imported: boolean }>(aeryn, 'run-import', {
      upload,
    });
    expect(imported.imported).toBe(true);
    expect((await host.ok<{ imported: boolean }>(brin, 'run-import', { upload })).imported).toBe(
      false,
    );

    // Each raider sees only their own notes, with the evidence; the officer sees everyone's.
    type Got = { findings: { character: string; text: string; evidence: string }[] };
    const mine = await host.ok<Got>(aeryn, 'insights-get', {});
    expect(mine.findings.map((f) => f.character)).toEqual(['Aeryn', 'Aeryn']);
    expect(mine.findings.map((f) => f.evidence)).toContain('at 2:05, 30:10');
    const all = await host.ok<Got>(officer, 'insights-get', { runId: imported.runId });
    expect(new Set(all.findings.map((f) => f.character))).toEqual(new Set(['Aeryn', 'Brin']));

    // Only Aeryn opted in: the preview names her alone, and the run sends once.
    await host.ok(aeryn, 'insights-optin-set', { dms: true });
    const preview = await host.preview<{ wouldMessage: string[]; messages: { text: string }[] }>(
      officer,
      'insights-send',
      { runId: imported.runId },
    );
    expect(preview.wouldMessage).toEqual(['Aeryn']);
    expect(preview.messages[0]?.text).toMatch(/Lava Burst \(Ragnaros\) killed you 2 times/);
    expect(host.insightsSent).toEqual([]);
    await host.ok(officer, 'insights-send', { runId: imported.runId });
    expect(host.insightsSent).toEqual([imported.runId]);
    expect((await host.run(officer, 'insights-send', { runId: imported.runId })).error?.code).toBe(
      'ALREADY_SENT',
    );

    // An officer can remove a wrong import before sending; already-sent runs refuse unless allowSent.
    const wrong = await host.ok<{ runId: string; imported: boolean }>(aeryn, 'run-import', {
      upload: { ...upload, run: { ...upload.run, run_key: 'wrong-upload:1' } },
    });
    expect(wrong.imported).toBe(true);
    const delPreview = await host.preview<{
      willDelete: { id: string; runKey: string };
      alreadySent: boolean;
      warning: string | null;
    }>(officer, 'run-delete', { runId: wrong.runId });
    expect(delPreview.willDelete).toMatchObject({ id: wrong.runId, runKey: 'wrong-upload:1' });
    expect(delPreview.alreadySent).toBe(false);
    expect(delPreview.warning).toBeNull();
    await host.ok(officer, 'run-delete', { runId: wrong.runId });
    expect((await host.run(officer, 'insights-get', { runId: wrong.runId })).error?.code).toBe(
      'RUN_NOT_FOUND',
    );
    // The freed run_key can be re-imported, while the already-sent run refuses default delete.
    expect(
      (
        await host.ok<{ imported: boolean }>(aeryn, 'run-import', {
          upload: { ...upload, run: { ...upload.run, run_key: 'wrong-upload:1' } },
        })
      ).imported,
    ).toBe(true);
    expect((await host.run(officer, 'run-delete', { runId: imported.runId })).error?.code).toBe(
      'ALREADY_SENT',
    );
  });
});
