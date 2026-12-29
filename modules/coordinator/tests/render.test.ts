import { decodeRaidImport } from '@vintage/bridge-format';
import { DEFAULT_TIMINGS, type RaidEvent, type Signup } from '@vintage/raids/contract';
import type { WowClass } from '@vintage/wow-data';
import { describe, expect, it } from 'vitest';
import {
  benchReason,
  buildImportString,
  dmDetail,
  finalRoster,
  reminderDetail,
  renderImportFile,
  renderImportString,
  renderReminder,
  tidyDetail,
} from '../src/domain/render';
import type { TickEvent, TickMember } from '../src/store';

const NOW = Date.UTC(2026, 9, 29);

const event: RaidEvent = {
  id: 'raid-1',
  guildId: 'guild-test',
  scheduleId: null,
  name: 'Onyxia',
  instance: "Onyxia's Lair",
  kind: 'raid',
  access: 'guild',
  size: 10,
  startsAt: NOW + 50 * 3600 * 1000,
  durationMinutes: 120,
  status: 'open',
  roleTargets: null,
  lootMethodId: null,
  notes: null,
  rosterApprovedAt: null,
  rosterApprovedBy: null,
  configVersion: 1,
};

let n = 0;
function signup(cls: WowClass, spec: string, role: Signup['role'], patch: Partial<Signup> = {}) {
  n += 1;
  return {
    id: `signup-${n}`,
    guildId: 'guild-test',
    eventId: 'raid-1',
    memberId: `member-${n}`,
    characterId: `char-${n}`,
    characterName: `Raider${String.fromCharCode(96 + n)}`,
    class: cls,
    spec,
    role,
    alsoRoles: [],
    status: 'accepted',
    lateMinutes: null,
    note: null,
    signedUpAt: NOW - (100 - n) * 60_000,
    updatedAt: NOW,
    updatedBy: null,
    roster: 'pending',
    group: null,
    queued: false,
    promotedAt: null,
    ...patch,
  } satisfies Signup;
}

describe('benchReason', () => {
  it('reads a Standby answer as standby and anything else as benched', () => {
    const s = signup('mage', 'frost', 'ranged');
    expect(benchReason({ ...s, status: 'bench' })).toBe('standby');
    expect(benchReason({ ...s, status: 'bench', roster: 'benched' })).toBe('standby');
    expect(benchReason({ ...s, queued: true })).toBe('benched');
    expect(benchReason({ ...s, queued: true, roster: 'benched' })).toBe('benched');
    expect(benchReason({ ...s, roster: 'benched' })).toBe('benched');
    expect(benchReason({ ...s, status: 'tentative' })).toBe('benched');
  });
});

describe('buildImportString', () => {
  it("carries the comp's bench when no leader roster is set", () => {
    const signups = [
      signup('warrior', 'protection', 'tank'),
      signup('warrior', 'protection', 'tank'),
      signup('priest', 'holy', 'healer'),
      signup('priest', 'holy', 'healer'),
      signup('druid', 'restoration', 'healer'),
      ...Array.from({ length: 5 }, () => signup('mage', 'frost', 'ranged')),
      signup('rogue', 'combat', 'melee'),
      signup('warlock', 'affliction', 'ranged', { status: 'bench' }),
    ];
    const tick: TickEvent = { event, timings: DEFAULT_TIMINGS, signups };
    const { characters, encoded } = buildImportString(tick, [], 'guild-test', NOW);
    expect(characters).toBe(10);
    expect(encoded.ok).toBe(true);
    const decoded = decodeRaidImport(encoded.ok ? encoded.value : '');
    if (!decoded.ok) throw new Error(decoded.error.message);
    const overflow = signups.at(-2)!;
    const standby = signups.at(-1)!;
    expect(decoded.value.bench).toEqual([
      expect.objectContaining({ characterId: overflow.characterId, reason: 'benched' }),
      expect.objectContaining({
        characterId: standby.characterId,
        name: standby.characterName,
        class: 'warlock',
        spec: 'affliction',
        role: 'ranged',
        reason: 'standby',
      }),
    ]);
    const rostered = new Set(decoded.value.roster.map((r) => r.characterId));
    expect(decoded.value.bench?.some((b) => rostered.has(b.characterId))).toBe(false);
  });

  it('posts the string without its bench when only that fits one Discord message', () => {
    // Character ids as long and random as Convex ids, so the string compresses like a real one.
    const id = (i: number) => {
      let x = Math.imul(i + 1, 2_654_435_761) >>> 0 || 1;
      let out = '';
      while (out.length < 32) {
        x ^= x << 13;
        x ^= x >>> 17;
        x ^= x << 5;
        x >>>= 0;
        out += (x % 36).toString(36);
      }
      return out;
    };
    const people = (count: number, from: number, patch: Partial<Signup>) =>
      Array.from({ length: count }, (_, i) =>
        signup('mage', 'frost', 'ranged', { characterId: id(from + i), ...patch }),
      );
    const going = people(20, 0, { roster: 'rostered' }).map((s, i) => ({
      ...s,
      group: Math.floor(i / 5) + 1,
    }));
    const fits = (signups: Signup[]) =>
      renderImportString({ event, timings: DEFAULT_TIMINGS, signups }, [], 'guild-test', NOW)
        .content ?? '';

    const small = fits([...going, ...people(2, 100, { roster: 'benched' })]);
    const withBench = decodeRaidImport(/```\n(.+)\n```/.exec(small)?.[1] ?? '');
    expect(withBench).toMatchObject({ ok: true, value: { bench: [{}, {}] } });

    const big = fits([...going, ...people(40, 100, { roster: 'benched' })]);
    expect(big.length).toBeLessThanOrEqual(2000);
    expect(big).toMatch(/The bench is left out to fit/);
    const lean = decodeRaidImport(/```\n(.+)\n```/.exec(big)?.[1] ?? '');
    expect(lean).toMatchObject({ ok: true, value: { bench: [] } });
    expect(lean.ok && lean.value.roster).toHaveLength(20);
  });

  it('gives an empty bench when everyone plays', () => {
    const tick: TickEvent = {
      event,
      timings: DEFAULT_TIMINGS,
      signups: [signup('warrior', 'protection', 'tank')],
    };
    const { encoded } = buildImportString(tick, [], 'guild-test', NOW);
    const decoded = decodeRaidImport(encoded.ok ? encoded.value : '');
    expect(decoded).toMatchObject({ ok: true, value: { bench: [] } });
  });
});

describe('BIS wins in the import', () => {
  const raiders = Array.from({ length: 20 }, (_, i) =>
    signup('mage', 'frost', 'ranged', {
      characterName: `Raider ${String.fromCharCode(97 + i)}x`,
      roster: 'rostered',
      group: Math.floor(i / 5) + 1,
    }),
  );
  const tick: TickEvent = {
    event: { ...event, size: 20 },
    timings: DEFAULT_TIMINGS,
    signups: raiders,
  };
  const win = (name: string, slot: string, itemId: number, at = NOW) => ({
    name,
    slot,
    itemId,
    at,
  });
  const read = (text: string) => {
    const decoded = decodeRaidImport(text);
    if (!decoded.ok) throw new Error(decoded.error.message);
    return decoded.value;
  };

  it("carries everyone's wins, the raid's own first, however Gargul spells them", () => {
    const bis = {
      tierStartsAt: NOW - 5000,
      wins: [
        // Not signed up: may still be brought in.
        win('Someone Else', 'head', 279033),
        win('raider-ax', 'hands', 279036),
        win('someone-else', 'neck', 279034),
        // A name no import accepts must not cost the raid its string.
        win('', 'head', 279033),
      ],
      corrected: [{ itemId: 17011, at: NOW }],
    };
    const { encoded } = buildImportString(tick, [], 'guild-test', NOW, { bis });
    expect(read(encoded.ok ? encoded.value : '').bis).toEqual({
      tierStartsAt: (NOW - 5000) / 1000,
      used: [
        { name: 'Raider ax', wins: [{ slot: 'hands', itemId: 279036, at: NOW / 1000 }] },
        {
          name: 'Someone Else',
          wins: [
            { slot: 'head', itemId: 279033, at: NOW / 1000 },
            { slot: 'neck', itemId: 279034, at: NOW / 1000 },
          ],
        },
      ],
      corrected: [{ itemId: 17011, at: NOW / 1000 }],
    });
  });

  it("keeps the raid's own characters when the list is full", () => {
    const wins = [
      ...Array.from({ length: 200 }, (_, i) => win(`Guildie ${i}`, 'head', 279033)),
      win('Raider ax', 'hands', 279036),
    ];
    const bis = { tierStartsAt: 0, wins, corrected: [] };
    const { encoded } = buildImportString(tick, [], 'guild-test', NOW, { bis });
    const used = read(encoded.ok ? encoded.value : '').bis?.used ?? [];
    expect(used).toHaveLength(160);
    expect(used[0]?.name).toBe('Raider ax');
  });

  it('leaves them out of a Discord message they would make too long', () => {
    const wins = raiders.flatMap((r, i) =>
      Array.from({ length: 16 }, (_, n) =>
        win(
          r.characterName,
          `slot-${n}`,
          16_000 + ((i * 7919 + n * 104_729) % 9000),
          NOW + ((i * 15_485_863 + n * 32_452_843) % 9_999_991) * 1000,
        ),
      ),
    );
    const post = (list: typeof wins) =>
      renderImportString(tick, [], 'guild-test', NOW, null, {
        tierStartsAt: 0,
        wins: list,
        corrected: [],
      }).content ?? '';
    const string = (text: string) => read(/```\n(.+)\n```/.exec(text)?.[1] ?? '');
    expect(string(post(wins.slice(0, 3))).bis?.used[0]?.wins).toHaveLength(3);
    const long = post(wins);
    expect(long.length).toBeLessThanOrEqual(2000);
    expect(long).toContain('earlier BIS wins are left out');
    expect(string(long).bis).toBeUndefined();
    expect(string(long).roster).toHaveLength(20);

    // The file has all of them.
    const all = { tierStartsAt: 0, wins, corrected: [] };
    const file = renderImportFile(tick, [], 'guild-test', NOW, null, all)?.files?.[0];
    expect(read(file?.text ?? '').bis?.used).toHaveLength(20);
  });
});

describe('buildImportString / renderImportString for a split raid (#418)', () => {
  const split: RaidEvent = { ...event, size: 20, subRaidCount: 2 };

  it('scopes going players to their sub-raid and renumbers groups from 1', () => {
    const signups = Array.from({ length: 20 }, (_, i) =>
      signup('mage', 'frost', 'ranged', { roster: 'rostered', group: Math.floor(i / 5) + 1 }),
    );
    const tick: TickEvent = { event: split, timings: DEFAULT_TIMINGS, signups };

    const sub1 = buildImportString(tick, [], 'guild-test', NOW, { subRaid: 1 });
    expect(sub1.characters).toBe(10);
    const decoded1 = decodeRaidImport(sub1.encoded.ok ? sub1.encoded.value : '');
    if (!decoded1.ok) throw new Error(decoded1.error.message);
    expect(decoded1.value.groups.map((g) => g.group).sort()).toEqual([1, 2]);
    expect(decoded1.value.raid.title).toContain('Raid 1 of 2');

    const sub2 = buildImportString(tick, [], 'guild-test', NOW, { subRaid: 2 });
    expect(sub2.characters).toBe(10);
    const decoded2 = decodeRaidImport(sub2.encoded.ok ? sub2.encoded.value : '');
    if (!decoded2.ok) throw new Error(decoded2.error.message);
    expect(decoded2.value.groups.map((g) => g.group).sort()).toEqual([1, 2]);
    expect(decoded2.value.raid.title).toContain('Raid 2 of 2');

    const ids1 = new Set(decoded1.value.roster.map((r) => r.characterId));
    const ids2 = new Set(decoded2.value.roster.map((r) => r.characterId));
    expect([...ids1].some((id) => ids2.has(id))).toBe(false);
  });

  it("renderImportString's header names which sub-raid it's for", () => {
    const signups = Array.from({ length: 20 }, (_, i) =>
      signup('mage', 'frost', 'ranged', { roster: 'rostered', group: Math.floor(i / 5) + 1 }),
    );
    const tick: TickEvent = { event: split, timings: DEFAULT_TIMINGS, signups };
    const message = renderImportString(tick, [], 'guild-test', NOW, 1);
    expect(message.content).toContain('Raid 1 of 2');
  });
});

describe('reminder notes and replies', () => {
  const who = (name: string): TickMember => ({
    memberId: name,
    discordId: `2000000000000000${name.length}`,
    displayName: name,
    rank: 'raider',
    dmOptOut: false,
  });

  it('names one person without a list', () => {
    expect(reminderDetail([who('Bram')], 'raid-signups', true)).toBe(
      'Pinged Bram in #raid-signups, as a reply to the signup post.',
    );
  });

  it('cuts a long list off after 30 names', () => {
    const many = Array.from({ length: 33 }, (_, i) => who(`m${i}`));
    const detail = reminderDetail(many, null, false);
    expect(detail).toMatch(/m28, m29 and 3 more in the signup channel.$/);
    expect(detail).not.toContain('m30');
  });

  it('says whether a DM linked the signup post', () => {
    expect(dmDetail(who('Bram'), true)).toBe('Sent to Bram with a link to the signup post.');
    expect(dmDetail(who('Bram'), false)).toBe('Sent to Bram without a link to the signup post.');
  });

  it('says which reminder came down and why', () => {
    expect(tidyDetail({ rule: 'remind-72h' }, { rule: 'remind-30h' })).toBe(
      'Deleted the 72h reminder because the 30h one went out.',
    );
    expect(tidyDetail({ rule: 'remind-30h' }, null)).toBe(
      'Deleted the 30h reminder because signups closed.',
    );
  });

  it('pings people, not roles, and leaves out the reply when the post has no message', () => {
    const event = {
      id: 'raid-1',
      name: 'Raid night',
      startsAt: Date.UTC(2026, 10, 12, 1),
    } as unknown as TickEvent['event'];
    const tick = { event } as TickEvent;
    const message = renderReminder(tick, [who('Bram')], { channelId: 'c1', messageId: null });
    expect(message.allowed_mentions).toEqual({
      users: [who('Bram').discordId],
      replied_user: false,
    });
    expect(message.message_reference).toBeUndefined();
    expect(message.content).toContain('Answer on the signup post.');
  });
});

it('finalRoster keeps a late signup on standby after approval of a bot draft', () => {
  const seated = signup('warrior', 'protection', 'tank', {
    roster: 'rostered',
    group: 1,
    rosterDrafted: true,
  });
  const late = signup('priest', 'holy', 'healer', { signedUpAt: NOW + 1 });
  const roster = finalRoster(
    {
      event: { ...event, rosterApprovedAt: NOW, rosterApprovedBy: 'leader' },
      timings: DEFAULT_TIMINGS,
      signups: [seated, late],
    },
    [],
  );
  expect(roster.going).toEqual([seated]);
  expect(roster.bench).toEqual([late]);
});
