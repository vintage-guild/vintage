import { type Interaction, InteractionType } from '@vintage/discord-kit';
import { error, success } from '@vintage/guild-kit';
import type { Member } from '@vintage/identity/contract';
import type { RaidEvent } from '@vintage/raids/contract';
import { describe, expect, it } from 'vitest';
import { handleLeadsInteraction, type LeadsPorts, ON_THE_WEBSITE } from '../src/discord-leads';

const LEADER: Member = {
  id: 'm_rook',
  guildId: 'g1',
  discordId: 'd_rook',
  displayName: 'Rook',
  rank: 'raid-leader',
  tier: 'leader',
  roleIds: [],
  rankSince: null,
  inServer: true,
  prefs: { dmOptOut: false },
  syncedAt: 0,
};

const RAIDER: Member = {
  ...LEADER,
  id: 'm_aeryn',
  discordId: 'd_aeryn',
  displayName: 'Aeryn',
  rank: 'raider',
  tier: 'raider',
};

const OFFICER: Member = {
  ...LEADER,
  id: 'm_strid',
  discordId: 'd_strid',
  displayName: 'Stridulent',
  rank: 'officer',
  tier: 'officer',
};

const EVENT: RaidEvent = {
  id: 'evt_mc',
  guildId: 'g1',
  scheduleId: null,
  name: 'Molten Core',
  instance: 'Molten Core',
  kind: 'raid',
  access: 'guild',
  size: 10,
  roleTargets: { tank: 2, healer: 2, melee: 3, ranged: 3 },
  startsAt: Date.UTC(2026, 11, 2, 20, 0),
  durationMinutes: 180,
  status: 'open',
  notes: null,
  lootMethodId: null,
  configVersion: 1,
  rosterApprovedAt: null,
  rosterApprovedBy: null,
};

function buttonClick(customId: string, discordId: string): Interaction {
  return {
    id: 'i1',
    application_id: 'app1',
    token: 'tok1',
    type: InteractionType.MESSAGE_COMPONENT,
    guild_id: 'dg1',
    member: { user: { id: discordId, username: discordId }, roles: [] },
    data: { custom_id: customId, component_type: 2 },
  };
}

function replyText(res: Awaited<ReturnType<typeof handleLeadsInteraction>>): string {
  if (!res || !('data' in res) || !res.data || !('content' in res.data)) return '';
  return res.data.content ?? '';
}

function makePorts(event: RaidEvent = EVENT): {
  ports: LeadsPorts;
  ran: { name: string; input: unknown }[];
  ticks: number;
} {
  const ran: { name: string; input: unknown }[] = [];
  let ticks = 0;
  const members = [LEADER, RAIDER, OFFICER];
  const ports: LeadsPorts = {
    discordGuildId: 'dg1',
    guildId: 'g1',
    memberByDiscordId: async (id) => members.find((m) => m.discordId === id) ?? null,
    event: async (id) => (id === event.id ? event : null),
    run: async (_caller, name, input) => {
      ran.push({ name, input });
      return success({});
    },
    afterChange: async () => {
      ticks += 1;
    },
  };
  return {
    ports,
    ran,
    get ticks() {
      return ticks;
    },
  };
}

describe('discord-leads buttons (party-approve; party-redraft and seat retired, #416)', () => {
  it('refuses non-leaders with "needs the Raid Leader rank" (J61, J64)', async () => {
    const ctx = makePorts();
    const res = await handleLeadsInteraction(
      buttonClick('party-approve:evt_mc', RAIDER.discordId),
      ctx.ports,
    );
    expect(replyText(res)).toContain('Raid Leader');
    expect(ctx.ran).toHaveLength(0);
  });

  it('approves drafted parties on party-approve and triggers a tick (J64)', async () => {
    const ctx = makePorts();
    const res = await handleLeadsInteraction(
      buttonClick('party-approve:evt_mc', LEADER.discordId),
      ctx.ports,
    );
    expect(ctx.ran).toEqual([{ name: 'roster-approve', input: { eventId: 'evt_mc' } }]);
    expect(ctx.ticks).toBe(1);
    expect(replyText(res)).toContain('Approved parties');
  });

  it('approves a week’s raid recap for an officer, not a raid leader', async () => {
    const click = async (discordId: string) => {
      const ctx = makePorts();
      const res = await handleLeadsInteraction(
        buttonClick('recap-approve:2026-12-31', discordId),
        ctx.ports,
      );
      return { said: replyText(res), ran: ctx.ran };
    };
    expect(await click(LEADER.discordId)).toEqual({
      said: 'That needs the Officer rank.',
      ran: [],
    });
    expect(await click(OFFICER.discordId)).toEqual({
      said: 'Recap approved.',
      ran: [{ name: 'coordinator-recap-approve', input: { week: '2026-12-31' } }],
    });
  });

  it('points Redraft and Seat buttons on older posts to the website, changing nothing', async () => {
    for (const id of ['party-redraft:evt_mc', 'seat:evt_mc:s_moon:tank:1']) {
      const ctx = makePorts();
      const res = await handleLeadsInteraction(buttonClick(id, LEADER.discordId), ctx.ports);
      expect(replyText(res)).toBe(ON_THE_WEBSITE);
      expect(ctx.ran).toHaveLength(0);
      expect(ctx.ticks).toBe(0);
    }
  });

  it('surfaces roster-approve rejection (e.g. ROSTER_OVERCOMMITTED) without triggering a tick (#345)', async () => {
    const ctx = makePorts();
    ctx.ports.run = async (_caller, name, input) => {
      ctx.ran.push({ name, input });
      return error('ROSTER_OVERCOMMITTED', 'Molten Core has 12 seated for 10 seats', {
        suggestion: 'Move 2 seated players to Standby first',
        retryable: false,
      });
    };
    const res = await handleLeadsInteraction(
      buttonClick('party-approve:evt_mc', LEADER.discordId),
      ctx.ports,
    );
    expect(replyText(res)).toContain('12 seated for 10 seats');
    expect(ctx.ticks).toBe(0);
  });
});
