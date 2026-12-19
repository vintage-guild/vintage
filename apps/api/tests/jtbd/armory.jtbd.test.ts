// JTBD: armory (docs/jtbd/armory.md). A member links a registered character to its WoW: Forever
// armory entry and the guild sees its level, item level, and gear. Driven only through commands;
// Blizzard is a fake fetch behind the real Forever API client, so its parsing runs too.
import { readBattleNetDetails } from '@vintage/armory/commands';
import type { ArmoryEntry, ArmoryLink, BattleNetCharacterView } from '@vintage/armory/contract';
import { createForeverApi, type FetchLike } from '@vintage/forever-api';
import type { Caller } from '@vintage/guild-kit';
import type { Character } from '@vintage/identity/contract';
import { beforeEach, describe, expect, it } from 'vitest';
import { createHost, type Host, ROLES } from './host';

/** Sat 7 Nov 2026, 15:00 New York: three days after Forever launched. */
const NOW = Date.UTC(2026, 10, 7, 20);
const MINUTE = 60 * 1000;

/** What the fake armory knows, by slug; anything else is a 404 like Blizzard's. */
const ARMORY: Record<string, unknown> = {
  'pipwick-thornbury': {
    id: 3889172,
    name: 'Pipwick',
    surname: 'Thornbury',
    level: 42,
    character_class: { id: 8, name: 'Mage' },
    race: { id: 7, name: 'Gnome' },
    faction: { type: 'ALLIANCE', name: 'Alliance' },
    guild: { name: 'Vintage', slug: 'vintage' },
    equipped_item_level: 39,
    average_item_level: 40,
    last_login_timestamp: NOW - 3 * 60 * MINUTE,
  },
  'pipwick-thornbury/equipment': {
    equipped_items: [
      {
        item: { id: 7709 },
        slot: { type: 'CHEST', name: 'Chest' },
        quality: { type: 'RARE', name: 'Rare' },
        name: 'Blue Overalls',
        level: { value: 40 },
      },
    ],
  },
  'pipwick-thornbury/character-media': {
    assets: [{ key: 'avatar', value: 'https://render.worldofwarcraft.com/us/pipwick-avatar.jpg' }],
  },
  'pipwick-thornbury/specializations': {
    specialization_groups: [
      {
        is_active: true,
        specializations: [{ specialization: { name: 'Frost', id: 64 }, spent_points: 17 }],
      },
    ],
  },
};

// A level 1 on the same account: a class, but no talents to say a spec.
ARMORY['newpip-thornbury'] = {
  id: 3889173,
  name: 'Newpip',
  surname: 'Thornbury',
  level: 1,
  character_class: { id: 4, name: 'Rogue' },
};

function fakeBlizzard() {
  const calls: string[] = [];
  const fetch: FetchLike = async (url) => {
    calls.push(url);
    if (url.startsWith('https://oauth.battle.net/')) {
      return Response.json({ access_token: 'tok', expires_in: 86399 });
    }
    const path = new URL(url).pathname.replace('/profile/wow/character/', '');
    const body = ARMORY[decodeURIComponent(path)];
    return body ? Response.json(body) : Response.json({ code: 404 }, { status: 404 });
  };
  return {
    calls,
    api: createForeverApi({ region: 'us', clientId: 'id', clientSecret: 's', fetch }),
  };
}

interface Guild {
  host: Host;
  aeryn: Caller; // raider
  pip: Caller; // member
  ana: Caller; // officer
}

async function createGuild(): Promise<Guild> {
  const host = createHost(NOW);
  const join = (id: string, name: string, role: string) =>
    host.discordMember(`50000000000000000${id}`, name, [role]);
  return {
    host,
    ana: await join('1', 'Ana', ROLES.officer),
    aeryn: await join('3', 'Aeryn', ROLES.raider),
    pip: await join('7', 'Pip', ROLES.member),
  };
}

describe('JTBD: armory', () => {
  let g: Guild;
  beforeEach(async () => {
    g = await createGuild();
  });

  it('J49 · a member links a character to the armory and the guild sees its gear', async () => {
    const { host, pip, aeryn, ana } = g;
    const blizzard = fakeBlizzard();
    const mage = await host.ok<Character>(pip, 'character-add', {
      name: 'Pipwick',
      class: 'mage',
      spec: 'frost',
    });

    // A wrong surname: the armory has no such character, and armory-get says so.
    const wrong = await host.ok<ArmoryLink>(pip, 'armory-link', {
      characterId: mage.id,
      surname: 'Thornberry',
    });
    expect(wrong).toMatchObject({ slug: 'pipwick-thornberry', status: 'pending' });
    expect(await host.armoryFetch(blizzard.api)).toBe(1);
    const missing = await host.ok<{ link: ArmoryEntry }>(pip, 'armory-get', {
      characterId: mage.id,
    });
    expect(missing.link).toMatchObject({ status: 'not-found', profile: null });

    // Fixing it at once saves the surname but waits out the refresh cooldown (no fetch yet), so
    // switching surnames can't hammer Blizzard; ten minutes later the sweep fetches it.
    await host.ok(pip, 'armory-link', { characterId: mage.id, surname: 'Thornbury' });
    expect(await host.armoryFetch(blizzard.api)).toBe(0);
    host.clock.advance(10 * MINUTE);
    expect(await host.ok(host.system, 'armory-sweep')).toMatchObject({ requested: 1 });

    // The right one: the fetch fills in level, item level, guild, gear, and portrait.
    expect(await host.armoryFetch(blizzard.api)).toBe(1);
    const { link } = await host.ok<{ link: ArmoryEntry }>(aeryn, 'armory-get', {
      characterId: mage.id,
    });
    expect(link).toMatchObject({
      memberId: pip.memberId,
      status: 'found',
      classMismatch: false,
      profile: {
        level: 42,
        className: 'Mage',
        guildName: 'Vintage',
        activeSpec: 'Frost',
        equippedItemLevel: 39,
      },
      equipment: [{ slot: 'CHEST', name: 'Blue Overalls', quality: 'rare', itemLevel: 40 }],
      avatarUrl: 'https://render.worldofwarcraft.com/us/pipwick-avatar.jpg',
    });
    expect(blizzard.calls.filter((u) => u.includes('oauth')).length).toBe(1);

    // A raider sees the guild's links; a member sees only their own.
    const guild = await host.ok<ArmoryEntry[]>(aeryn, 'armory-list', { allGuild: true });
    expect(guild.map((e) => e.slug)).toEqual(['pipwick-thornbury']);
    expect((await host.run(pip, 'armory-list', { allGuild: true })).error?.code).toBe('FORBIDDEN');

    // Nobody but Pip (or an officer) links or refreshes Pip's character.
    const notTheirs = await host.run(aeryn, 'armory-link', {
      characterId: mage.id,
      surname: 'Thornbury',
    });
    expect(notTheirs.error?.code).toBe('CHARACTER_NOT_FOUND');

    // Refreshing right away is refused with when to try; ten minutes later it fetches again.
    const soon = await host.run(pip, 'armory-refresh', { characterId: mage.id });
    expect(soon.error).toMatchObject({ code: 'ARMORY_REFRESH_TOO_SOON', retryable: true });
    host.clock.advance(10 * MINUTE);
    await host.ok(pip, 'armory-refresh', { characterId: mage.id });
    expect(await host.armoryFetch(blizzard.api)).toBe(1);

    // An officer unlinks it after a preview; the character itself stays registered.
    const preview = await host.preview<{ willUnlink: ArmoryLink }>(ana, 'armory-unlink', {
      characterId: mage.id,
    });
    expect(preview.willUnlink.slug).toBe('pipwick-thornbury');
    await host.ok(ana, 'armory-unlink', { characterId: mage.id });
    const after = await host.ok<{ link: ArmoryEntry | null }>(pip, 'armory-get', {
      characterId: mage.id,
    });
    expect(after.link).toBeNull();
    const chars = await host.ok<Character[]>(pip, 'character-list');
    expect(chars.map((c) => c.name)).toEqual(['Pipwick']);
  });

  it('J49 · the twice-daily sweep refreshes what nobody asked for, and Pip never needs to', async () => {
    const { host, pip } = g;
    const blizzard = fakeBlizzard();
    const mage = await host.ok<Character>(pip, 'character-add', {
      name: 'Pipwick',
      class: 'mage',
      spec: 'frost',
    });
    await host.ok(pip, 'armory-link', { characterId: mage.id, surname: 'Thornbury' });
    await host.armoryFetch(blizzard.api);

    // An hour later nothing is stale; twelve hours later the sweep asks again.
    host.clock.advance(60 * MINUTE);
    expect(await host.ok(host.system, 'armory-sweep')).toMatchObject({ requested: 0 });
    host.clock.advance(12 * 60 * MINUTE);
    expect(await host.ok(host.system, 'armory-sweep')).toMatchObject({ requested: 1 });
    await host.armoryFetch(blizzard.api);
    const { link } = await host.ok<{ link: ArmoryEntry }>(pip, 'armory-get', {
      characterId: mage.id,
    });
    expect(link.checkedAt).toBe(host.clock.now());

    // Removing the character drops its link at the next sweep.
    await host.ok(pip, 'character-remove', { characterId: mage.id });
    expect(await host.ok(host.system, 'armory-sweep')).toMatchObject({ removed: 1 });
  });

  it('J86 · a member adds the characters Battle.net confirmed, with a click each', async () => {
    const { host, pip, aeryn, ana } = g;
    const blizzard = fakeBlizzard();
    // Pip registered a first-name-only alt from Discord before connecting.
    const pipsy = await host.ok<Character>(pip, 'character-add', {
      name: 'Pipsy',
      class: 'priest',
      spec: 'holy',
    });

    // The OAuth callback reads class and talents with the app's credentials, then records.
    const characters = await readBattleNetDetails(blizzard.api, [
      { name: 'Pipwick', surname: 'Thornbury', slug: 'pipwick-thornbury', level: 42 },
      { name: 'Newpip', surname: 'Thornbury', slug: 'newpip-thornbury', level: 1 },
      { name: 'Pipsy', surname: 'Thornbury', slug: 'pipsy-thornbury', level: 12 },
    ]);
    await host.ok(host.system, 'armory-battlenet-record', {
      memberId: pip.memberId,
      result: { status: 'linked', bnetAccountId: 77, characters },
    });
    const read = async () => {
      const { link } = await host.ok<{ link: { characters: BattleNetCharacterView[] } }>(
        pip,
        'armory-battlenet-get',
        {},
      );
      return Object.fromEntries(link.characters.map((c) => [c.slug, c]));
    };
    const before = await read();
    expect(before['pipwick-thornbury']).toMatchObject({
      characterId: null,
      suggestedClass: 'mage',
      suggestedSpec: 'frost',
    });
    expect(before['newpip-thornbury']).toMatchObject({
      suggestedClass: 'rogue',
      suggestedSpec: null,
    });
    expect(before['pipsy-thornbury']).toMatchObject({
      linkTo: { characterId: pipsy.id, name: 'Pipsy' },
    });

    // Pipwick raids as Fire though the talents say Frost: the raid spec is what Pip picks.
    const added = await host.ok<{ action: string; characterId: string }>(
      pip,
      'armory-battlenet-add',
      { slug: 'pipwick-thornbury', spec: 'fire' },
    );
    expect(added.action).toBe('added');
    expect(await host.armoryFetch(blizzard.api)).toBe(1);
    const mine = await host.ok<Character[]>(pip, 'character-list', {});
    expect(mine.find((c) => c.id === added.characterId)).toMatchObject({
      name: 'Pipwick Thornbury',
      class: 'mage',
      spec: 'fire',
      role: 'ranged',
    });
    const { link } = await host.ok<{ link: ArmoryEntry }>(pip, 'armory-get', {
      characterId: added.characterId,
    });
    expect(link).toMatchObject({ status: 'found', verified: true });
    expect(link.profile?.activeSpec).toBe('Frost');

    // No talents yet: Pip has to say the spec.
    expect(await host.run(pip, 'armory-battlenet-add', { slug: 'newpip-thornbury' })).toMatchObject(
      {
        success: false,
        error: { code: 'ARMORY_BNET_DETAILS_NEEDED' },
      },
    );
    // The class is Blizzard's: Pip only picks the spec.
    await host.ok(pip, 'armory-battlenet-add', { slug: 'newpip-thornbury', spec: 'combat' });
    expect(
      (await host.ok<Character[]>(pip, 'character-list', {})).find(
        (c) => c.name === 'Newpip Thornbury',
      ),
    ).toMatchObject({ class: 'rogue', spec: 'combat' });

    // Pipsy is linked, not registered twice; adding again says so.
    const linkedPipsy = await host.ok<{ action: string; characterId: string }>(
      pip,
      'armory-battlenet-add',
      { slug: 'pipsy-thornbury' },
    );
    expect(linkedPipsy).toMatchObject({ action: 'linked', characterId: pipsy.id });
    expect(await host.ok(pip, 'armory-battlenet-add', { slug: 'pipsy-thornbury' })).toMatchObject({
      action: 'already',
    });
    expect(
      (await host.ok<Character[]>(pip, 'character-list', {})).map((c) => c.name).sort(),
    ).toEqual(['Newpip Thornbury', 'Pipsy', 'Pipwick Thornbury']);
    const after = await read();
    expect(Object.values(after).every((c) => c.characterId)).toBe(true);

    // Battle.net confirmed them for Pip, not for Aeryn.
    expect(
      await host.run(aeryn, 'armory-battlenet-add', { slug: 'pipwick-thornbury' }),
    ).toMatchObject({
      success: false,
      error: { code: 'ARMORY_BNET_NOT_CONFIRMED' },
    });

    // Aeryn connects with the same Battle.net account (a shared family one): refused, and Pip
    // isn't named to her. An officer looks up who holds it (#461) and releases it after asking.
    const aerynClaim = 'aea4aea4aea4aea4aea4aea4aea4aea4';
    const aerynConnects = async () => {
      await host.ok(host.system, 'armory-battlenet-hold', {
        memberId: aeryn.memberId,
        claimId: aerynClaim,
        bnetAccountId: 77,
        characters,
      });
      return host.run(aeryn, 'armory-battlenet-claim', { claimId: aerynClaim });
    };
    const taken = await aerynConnects();
    expect(taken).toMatchObject({ success: false, error: { code: 'ARMORY_BNET_ACCOUNT_TAKEN' } });
    expect(JSON.stringify(taken)).not.toContain(String(pip.memberId));
    expect(
      await host.run(aeryn, 'armory-battlenet-holder-get', { memberId: aeryn.memberId }),
    ).toMatchObject({ success: false, error: { code: 'COMMAND_NOT_FOUND' } });
    const lookup = await host.ok<{ refusal: { holderMemberIds: string[] } }>(
      ana,
      'armory-battlenet-holder-get',
      { memberId: aeryn.memberId },
    );
    expect(lookup.refusal.holderMemberIds).toEqual([pip.memberId]);
    // Only the holder and the refusal's times: never the account id or its characters.
    expect(Object.keys(lookup.refusal).sort()).toEqual([
      'expiresAt',
      'holderMemberIds',
      'memberId',
      'refusedAt',
    ]);
    await host.ok(ana, 'armory-battlenet-release', { memberId: pip.memberId });
    expect(await aerynConnects()).toMatchObject({ success: true });
    expect(await host.ok(ana, 'armory-battlenet-holder-get', { memberId: aeryn.memberId })).toEqual(
      { refusal: null },
    );
  });
});
