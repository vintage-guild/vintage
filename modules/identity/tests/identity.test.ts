import type { Caller } from '@vintage/guild-kit';
import {
  fixedClock,
  makeCaller,
  previewAndConfirm,
  TEST_GUILD_ID,
  testRegistry,
} from '@vintage/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { identityCommands } from '../src/commands';
import type { Character, Member } from '../src/contract';
import { resolveRank, resolveTier, tierForRank } from '../src/domain/rank';
import type { IdentityDeps } from '../src/store';
import { createMemoryIdentityDeps } from '../src/testing';

// Mirrors the Vintage Discord's rank roles (ids are placeholders until the bot reads real ones).
const ROLE_MAP = {
  'role-officer': 'officer',
  'role-raid-leader': 'raid-leader',
  'role-raider': 'raider',
  'role-ono': 'ono-raider',
  'role-flex': 'flex-raider',
  'role-recruit': 'recruit',
  'role-member': 'member',
  'role-friend': 'friend',
} as const;

describe('resolveRank / tierForRank', () => {
  it('uses the highest guild rank among the roles', () => {
    expect(resolveRank(true, ['role-recruit', 'role-officer'], ROLE_MAP)).toBe('officer');
    expect(resolveRank(true, ['role-flex', 'role-raider'], ROLE_MAP)).toBe('raider');
    expect(resolveRank(true, ['role-member', 'role-friend'], ROLE_MAP)).toBe('member');
  });

  it('lets OnO raider win over the ranks above it, and keeps the highest tier', () => {
    const roles = ['role-raider', 'role-officer', 'role-ono'];
    expect(resolveRank(true, roles, ROLE_MAP)).toBe('ono-raider');
    expect(resolveTier(true, roles, ROLE_MAP)).toBe('officer');
    expect(resolveRank(true, ['role-ono', 'role-flex'], ROLE_MAP)).toBe('ono-raider');
    expect(resolveTier(true, ['role-ono'], ROLE_MAP)).toBe('raider');
    expect(resolveTier(false, roles, ROLE_MAP)).toBe('public');
    expect(resolveTier(true, [], ROLE_MAP)).toBe('public');
  });

  it('gives no rank to unranked accounts or anyone outside the server', () => {
    expect(resolveRank(true, ['unmapped'], ROLE_MAP)).toBeNull();
    expect(resolveRank(true, [], ROLE_MAP)).toBeNull();
    expect(resolveRank(false, ['role-officer'], ROLE_MAP)).toBeNull();
  });

  it('maps ranks to permission tiers', () => {
    expect(tierForRank('officer')).toBe('officer');
    expect(tierForRank('raid-leader')).toBe('leader');
    expect(tierForRank('raider')).toBe('raider');
    expect(tierForRank('ono-raider')).toBe('raider');
    expect(tierForRank('flex-raider')).toBe('raider');
    expect(tierForRank('recruit')).toBe('recruit');
    expect(tierForRank('member')).toBe('member');
  });

  it('maps Discord-only friends to friend tier and unranked accounts to public', () => {
    expect(tierForRank('friend')).toBe('friend');
    expect(tierForRank(null)).toBe('public');
  });
});

describe('identity commands', () => {
  const registry = testRegistry<IdentityDeps>([...identityCommands]);
  const system = makeCaller('officer', { surface: 'system', memberId: undefined });
  let deps: ReturnType<typeof createMemoryIdentityDeps>;
  let aeryn: Member;
  let asAeryn: Caller;

  const run = (name: string, input: unknown, caller: Caller) =>
    registry.execute({ name, input, caller }, deps);

  beforeEach(async () => {
    deps = createMemoryIdentityDeps({ ...ROLE_MAP });
    const synced = await run(
      'member-sync',
      { discordId: 'd-aeryn', displayName: 'Aeryn', inServer: true, roleIds: ['role-raider'] },
      system,
    );
    aeryn = (synced.data as { member: Member }).member;
    asAeryn = makeCaller(aeryn.tier, { memberId: aeryn.id, discordId: aeryn.discordId });
  });

  it('member-sync derives rank and tier from Discord roles and reports changes', async () => {
    expect(aeryn).toMatchObject({ rank: 'raider', tier: 'raider' });
    const promoted = await run(
      'member-sync',
      { discordId: 'd-aeryn', displayName: 'Aeryn', inServer: true, roleIds: ['role-officer'] },
      system,
    );
    expect(promoted).toMatchObject({
      success: true,
      data: { member: { id: aeryn.id, rank: 'officer', tier: 'officer' }, previousRank: 'raider' },
    });
  });

  it('member-sync keeps an officer who raids as OnO an officer', async () => {
    const synced = await run(
      'member-sync',
      {
        discordId: 'd-aeryn',
        displayName: 'Aeryn',
        inServer: true,
        roleIds: ['role-officer', 'role-ono'],
      },
      system,
    );
    expect(synced).toMatchObject({
      success: true,
      data: { member: { rank: 'ono-raider', tier: 'officer' } },
    });
  });

  it('member-sync gives Discord-only friends the friend tier and unranked accounts public', async () => {
    const friend = await run(
      'member-sync',
      { discordId: 'd-pal', displayName: 'Pal', inServer: true, roleIds: ['role-friend'] },
      system,
    );
    expect(friend).toMatchObject({ data: { member: { rank: 'friend', tier: 'friend' } } });

    const unranked = await run(
      'member-sync',
      { discordId: 'd-new', displayName: 'New', inServer: true, roleIds: [] },
      system,
    );
    expect(unranked).toMatchObject({ data: { member: { rank: null, tier: 'public' } } });
  });

  it('flex raiders get raider permissions; raid leaders get the leader tier', async () => {
    const flex = await run(
      'member-sync',
      { discordId: 'd-flex', displayName: 'Flex', inServer: true, roleIds: ['role-flex'] },
      system,
    );
    expect(flex).toMatchObject({ data: { member: { rank: 'flex-raider', tier: 'raider' } } });
    const lead = await run(
      'member-sync',
      { discordId: 'd-lead', displayName: 'Lead', inServer: true, roleIds: ['role-raid-leader'] },
      system,
    );
    expect(lead).toMatchObject({ data: { member: { rank: 'raid-leader', tier: 'leader' } } });
  });

  it('member-sync is not available to raiders', async () => {
    const result = await run(
      'member-sync',
      { discordId: 'x', displayName: 'X', inServer: true, roleIds: [] },
      asAeryn,
    );
    expect(result).toMatchObject({ success: false, error: { code: 'COMMAND_NOT_FOUND' } });
  });

  it('member-sync is system-only: an officer on any surface cannot promote anyone', async () => {
    const promote = { discordId: 'd-mallory', displayName: 'Mallory', inServer: true };
    for (const surface of ['web', 'mcp', 'discord', 'agent', 'cli'] as const) {
      const officer = makeCaller('officer', { surface, memberId: 'm-officer' });
      const result = await run('member-sync', { ...promote, roleIds: ['role-officer'] }, officer);
      expect(result, surface).toMatchObject({
        success: false,
        error: { code: 'COMMAND_NOT_FOUND' },
      });
    }
    expect(await deps.identity.getMemberByDiscordId(TEST_GUILD_ID, 'd-mallory')).toBeNull();
  });

  it('first character becomes the main, later ones are alts unless flagged', async () => {
    const main = await run(
      'character-add',
      { name: 'aeryn', class: 'druid', spec: 'restoration' },
      asAeryn,
    );
    expect(main).toMatchObject({
      success: true,
      data: { name: 'Aeryn', role: 'healer', isMain: true },
    });

    const alt = await run(
      'character-add',
      { name: 'Kol', class: 'shaman', spec: 'restoration' },
      asAeryn,
    );
    expect(alt).toMatchObject({ data: { isMain: false } });

    const newMain = await run(
      'character-add',
      { name: 'Brakk', class: 'warrior', spec: 'protection', isMain: true },
      asAeryn,
    );
    expect(newMain).toMatchObject({ data: { role: 'tank', isMain: true } });
    const mine = await run('character-list', {}, asAeryn);
    expect((mine.data as Character[]).filter((c) => c.isMain).map((c) => c.name)).toEqual([
      'Brakk',
    ]);
  });

  it('checks the class and spec against the deployment’s game (Forever by default)', async () => {
    const dk = { name: 'Morrow', class: 'deathknight', spec: 'blood' };
    expect(await run('character-add', dk, asAeryn)).toMatchObject({
      success: false,
      error: { code: 'INVALID_CLASS' },
    });
    const outlaw = { name: 'Vess', class: 'rogue', spec: 'outlaw' };
    expect(await run('character-add', outlaw, asAeryn)).toMatchObject({
      error: { code: 'INVALID_SPEC' },
    });

    const retail = { ...deps, gameFlavor: 'retail' as const };
    const added = await registry.execute(
      { name: 'character-add', input: dk, caller: asAeryn },
      retail,
    );
    expect(added).toMatchObject({ success: true, data: { class: 'deathknight', role: 'tank' } });
    const combat = await registry.execute(
      {
        name: 'character-add',
        input: { name: 'Vess', class: 'rogue', spec: 'combat' },
        caller: asAeryn,
      },
      retail,
    );
    expect(combat).toMatchObject({ error: { code: 'INVALID_SPEC' } });
    // A retail survival hunter is melee; also plays ranged, which a Forever hunter only is.
    const hunter = await registry.execute(
      {
        name: 'character-add',
        input: { name: 'Tarn', class: 'hunter', spec: 'survival', alsoRoles: ['ranged'] },
        caller: asAeryn,
      },
      retail,
    );
    expect(hunter).toMatchObject({ data: { role: 'melee', alsoRoles: ['ranged'] } });
    const id = (added.data as Character).id;
    const toForeverOnly = await registry.execute(
      {
        name: 'character-update',
        input: { characterId: id, class: 'rogue', spec: 'combat' },
        caller: asAeryn,
      },
      retail,
    );
    expect(toForeverOnly).toMatchObject({ error: { code: 'INVALID_SPEC' } });
    const toMonk = await run(
      'character-update',
      { characterId: id, class: 'monk', spec: 'mistweaver' },
      asAeryn,
    );
    expect(toMonk).toMatchObject({ error: { code: 'INVALID_CLASS' } });
  });

  it('keeps realms for retail (the guild’s by default) and refuses them on Forever', async () => {
    const retail = { ...deps, gameFlavor: 'retail' as const, guildRealm: 'terenas' };
    const add = (input: Record<string, unknown>, on: IdentityDeps = retail) =>
      registry.execute({ name: 'character-add', input, caller: asAeryn }, on);
    const thrall = { name: 'Thrall', class: 'shaman', spec: 'enhancement' };

    const home = await add(thrall);
    expect(home).toMatchObject({ success: true, data: { name: 'Thrall', realm: 'terenas' } });
    // The same name on another realm is another character; typed names are slugged.
    const away = await add({ ...thrall, realm: 'Area 52' });
    expect(away).toMatchObject({ success: true, data: { realm: 'area-52' } });
    expect(await add({ ...thrall, realm: 'terenas' })).toMatchObject({
      error: { code: 'CHARACTER_EXISTS', message: 'Thrall-terenas is already registered' },
    });
    expect(await add({ ...thrall, name: 'Go Thrall' })).toMatchObject({
      error: { code: 'INVALID_NAME' },
    });

    // Moving one onto the other's realm is a clash; a free realm is fine.
    const awayId = (away.data as Character).id;
    const update = (input: Record<string, unknown>) =>
      registry.execute(
        { name: 'character-update', input: { characterId: awayId, ...input }, caller: asAeryn },
        retail,
      );
    expect(await update({ realm: 'Terenas' })).toMatchObject({
      error: { code: 'CHARACTER_EXISTS' },
    });
    expect(await update({ realm: 'Stormrage' })).toMatchObject({ data: { realm: 'stormrage' } });

    // WoW: Forever has no realms, and its characters never get one.
    expect(await add({ ...thrall, name: 'Vess', realm: 'terenas' }, deps)).toMatchObject({
      error: { code: 'INVALID_REALM' },
    });
    const forever = await add({ name: 'Vess Il', class: 'rogue', spec: 'combat' }, deps);
    expect(forever).toMatchObject({ success: true });
    expect((forever.data as Character).realm).toBeUndefined();
  });

  it('reads a retail character without a realm as on the guild’s home realm', async () => {
    // Registered before BLIZZARD_GUILD_REALM was set: no realm stored.
    const unset = { ...deps, gameFlavor: 'retail' as const };
    const retail = { ...unset, guildRealm: 'terenas' };
    const thrall = { name: 'Thrall', class: 'shaman', spec: 'enhancement' };
    const first = await registry.execute(
      { name: 'character-add', input: thrall, caller: asAeryn },
      unset,
    );
    expect((first.data as Character).realm).toBeUndefined();

    // Now on terenas, the same name there is the same character.
    expect(
      await registry.execute({ name: 'character-add', input: thrall, caller: asAeryn }, retail),
    ).toMatchObject({ error: { code: 'CHARACTER_EXISTS' } });
    // Editing it neither clashes with itself nor writes the home realm.
    const id = (first.data as Character).id;
    const edited = await registry.execute(
      {
        name: 'character-update',
        input: { characterId: id, spec: 'elemental' },
        caller: asAeryn,
      },
      retail,
    );
    expect(edited).toMatchObject({ success: true, data: { spec: 'elemental' } });
    expect((edited.data as Character).realm).toBeUndefined();
  });

  it('rejects a spec from the wrong class and duplicate names', async () => {
    const bad = await run('character-add', { name: 'Aeryn', class: 'mage', spec: 'holy' }, asAeryn);
    expect(bad).toMatchObject({ success: false, error: { code: 'INVALID_SPEC' } });

    await run('character-add', { name: 'Aeryn', class: 'mage', spec: 'frost' }, asAeryn);
    const dupe = await run(
      'character-add',
      { name: 'AERYN', class: 'mage', spec: 'fire' },
      asAeryn,
    );
    expect(dupe).toMatchObject({ success: false, error: { code: 'CHARACTER_EXISTS' } });
  });

  it('character-remove previews, then deletes with the confirm token', async () => {
    const added = await run(
      'character-add',
      { name: 'Kol', class: 'shaman', spec: 'elemental' },
      asAeryn,
    );
    const { id } = added.data as Character;

    const { preview, result } = await previewAndConfirm(
      registry,
      { name: 'character-remove', input: { characterId: id }, caller: asAeryn },
      deps,
    );
    expect(preview).toMatchObject({
      success: true,
      data: { preview: { willRemove: { name: 'Kol' } } },
    });
    expect(result).toMatchObject({ success: true, data: { removed: { id } } });
    expect(deps.identity.characters.has(id)).toBe(false);
  });

  it("members can't edit other members' characters; officers can", async () => {
    const added = await run(
      'character-add',
      { name: 'Kol', class: 'shaman', spec: 'elemental' },
      asAeryn,
    );
    const { id } = added.data as Character;
    const other = makeCaller('raider', { memberId: 'someone-else' });
    const officer = makeCaller('officer', { memberId: 'an-officer' });

    const denied = await run('character-update', { characterId: id, spec: 'restoration' }, other);
    expect(denied).toMatchObject({ success: false, error: { code: 'CHARACTER_NOT_FOUND' } });

    const allowed = await run(
      'character-update',
      { characterId: id, spec: 'restoration' },
      officer,
    );
    expect(allowed).toMatchObject({ success: true, data: { spec: 'restoration', role: 'healer' } });
  });

  it('member-me returns the profile with characters; public callers get nothing', async () => {
    await run('character-add', { name: 'Aeryn', class: 'druid', spec: 'balance' }, asAeryn);
    const me = await run('member-me', {}, asAeryn);
    expect(me).toMatchObject({
      success: true,
      data: { member: { displayName: 'Aeryn' }, characters: [{ name: 'Aeryn', role: 'ranged' }] },
    });
    const anon = await run('member-me', {}, makeCaller('public'));
    expect(anon).toMatchObject({ success: false, error: { code: 'COMMAND_NOT_FOUND' } });
  });

  it('member-prefs-set rejects unknown time zones without changing saved preferences', async () => {
    const saved = await run('member-prefs-set', { timezone: 'America/Chicago' }, asAeryn);
    expect(saved.success).toBe(true);
    const invalid = await run(
      'member-prefs-set',
      { timezone: 'Mars/Olympus', dmOptOut: true },
      asAeryn,
    );
    expect(invalid).toMatchObject({ success: false, error: { code: 'VALIDATION_ERROR' } });
    expect(deps.identity.members.get(aeryn.id)?.prefs).toStrictEqual({
      dmOptOut: false,
      timezone: 'America/Chicago',
    });
  });

  it('member-prefs-set trims a zone and keeps it when only DM preferences change', async () => {
    await run('member-prefs-set', { timezone: ' America/Chicago ' }, asAeryn);
    await run('member-prefs-set', { dmOptOut: true }, asAeryn);
    expect(deps.identity.members.get(aeryn.id)?.prefs).toStrictEqual({
      dmOptOut: true,
      timezone: 'America/Chicago',
    });
  });

  it.each(['', '   '])('member-prefs-set clears the zone for %j', async (timezone) => {
    await run('member-prefs-set', { timezone: 'America/Chicago', dmOptOut: true }, asAeryn);
    const cleared = await run('member-prefs-set', { timezone }, asAeryn);
    expect(cleared.success).toBe(true);
    expect(cleared.data).toStrictEqual({ dmOptOut: true });
    expect(deps.identity.members.get(aeryn.id)?.prefs).toStrictEqual({ dmOptOut: true });
  });

  it('member-list is for recruits and up, shows rank and main, and hides friends', async () => {
    await run('character-add', { name: 'Aeryn', class: 'druid', spec: 'balance' }, asAeryn);
    await run(
      'member-sync',
      { discordId: 'd-pal', displayName: 'Pal', inServer: true, roleIds: ['role-friend'] },
      system,
    );
    await run(
      'member-sync',
      { discordId: 'd-flex', displayName: 'Bangarang', inServer: true, roleIds: ['role-flex'] },
      system,
    );

    const list = await run('member-list', {}, asAeryn);
    expect(list).toMatchObject({
      success: true,
      data: [
        { displayName: 'Aeryn', rank: 'raider', main: { name: 'Aeryn' } },
        { displayName: 'Bangarang', rank: 'flex-raider', main: null },
      ],
    });
    expect((list.data as { displayName: string }[]).map((m) => m.displayName)).not.toContain('Pal');

    const flexOnly = await run('member-list', { rank: 'flex-raider' }, asAeryn);
    expect(flexOnly).toMatchObject({ data: [{ displayName: 'Bangarang' }] });

    const member = await run('member-list', {}, makeCaller('member'));
    expect(member).toMatchObject({ success: false });
  });

  it('member-prefs-set has no default character: the main is the default', async () => {
    const added = await run(
      'character-add',
      { name: 'Aeryn', class: 'druid', spec: 'balance' },
      asAeryn,
    );
    const ok = await run(
      'member-prefs-set',
      { dmOptOut: true, defaultCharacterId: (added.data as Character).id },
      asAeryn,
    );
    expect(ok).toMatchObject({ success: true, data: { dmOptOut: true } });
    expect(ok.data).not.toHaveProperty('defaultCharacterId');
    expect(deps.identity.members.get(aeryn.id)?.prefs).toEqual({ dmOptOut: true });
  });

  it('a role is guessed from the spec unless picked; a picked role survives a spec change', async () => {
    const guessed = await run(
      'character-add',
      { name: 'Brakk', class: 'warrior', spec: 'fury' },
      asAeryn,
    );
    expect(guessed).toMatchObject({ data: { role: 'melee', rolePicked: false } });
    const { id } = guessed.data as Character;

    // A guessed role follows the spec.
    const prot = await run('character-update', { characterId: id, spec: 'protection' }, asAeryn);
    expect(prot).toMatchObject({ data: { role: 'tank', rolePicked: false } });

    // A Fury warrior who tanks: the pick stays through a spec change.
    const picked = await run(
      'character-update',
      { characterId: id, spec: 'fury', role: 'tank' },
      asAeryn,
    );
    expect(picked).toMatchObject({ data: { spec: 'fury', role: 'tank', rolePicked: true } });
    const arms = await run('character-update', { characterId: id, spec: 'arms' }, asAeryn);
    expect(arms).toMatchObject({ data: { role: 'tank', rolePicked: true } });

    // null goes back to guessing.
    const back = await run('character-update', { characterId: id, role: null }, asAeryn);
    expect(back).toMatchObject({ data: { role: 'melee', rolePicked: false } });

    const addPicked = await run(
      'character-add',
      { name: 'Shieldy', class: 'warrior', spec: 'fury', role: 'tank' },
      asAeryn,
    );
    expect(addPicked).toMatchObject({ data: { role: 'tank', rolePicked: true } });
  });

  it('character-update edits name and class, checking names and the spec of a new class', async () => {
    const added = await run(
      'character-add',
      { name: 'Kol', class: 'shaman', spec: 'elemental', role: 'healer' },
      asAeryn,
    );
    await run('character-add', { name: 'Taken', class: 'mage', spec: 'frost' }, asAeryn);
    const { id } = added.data as Character;

    const renamed = await run('character-update', { characterId: id, name: 'kol ash' }, asAeryn);
    expect(renamed).toMatchObject({ data: { name: 'Kol Ash' } });
    const clash = await run('character-update', { characterId: id, name: 'TAKEN' }, asAeryn);
    expect(clash).toMatchObject({ success: false, error: { code: 'CHARACTER_EXISTS' } });

    // A new class needs one of its specs; the old spec doesn't carry over.
    const noSpec = await run('character-update', { characterId: id, class: 'priest' }, asAeryn);
    expect(noSpec).toMatchObject({ success: false, error: { code: 'INVALID_SPEC' } });
    const priest = await run(
      'character-update',
      { characterId: id, class: 'priest', spec: 'shadow' },
      asAeryn,
    );
    // ...and starts the role over: the picked healer belonged to the shaman.
    expect(priest).toMatchObject({
      data: { class: 'priest', spec: 'shadow', role: 'ranged', rolePicked: false },
    });
  });

  it('every command scopes to the caller guild', async () => {
    await run('character-add', { name: 'Aeryn', class: 'druid', spec: 'balance' }, asAeryn);
    const otherGuild = makeCaller('officer', { guildId: 'another-guild', memberId: 'x' });
    const list = await run('character-list', { allGuild: true }, otherGuild);
    expect(list).toMatchObject({ success: true, data: [] });
    expect(TEST_GUILD_ID).not.toBe('another-guild');
  });
});

describe('when a member got their rank', () => {
  const HOUR = 3_600_000;
  const system = makeCaller('officer', { surface: 'system', memberId: undefined });
  const sync = (
    registry: ReturnType<typeof testRegistry<IdentityDeps>>,
    deps: IdentityDeps,
    roleIds: string[],
  ) =>
    registry.execute(
      {
        name: 'member-sync',
        input: { discordId: 'd-wren', displayName: 'Wren', inServer: true, roleIds },
        caller: system,
      },
      deps,
    );
  const memberOf = (result: { data?: unknown }) => (result.data as { member: Member }).member;

  it('counts from the first sync, keeps the date while the rank holds, and moves it on a change', async () => {
    const clock = fixedClock();
    const registry = testRegistry<IdentityDeps>([...identityCommands], clock);
    const deps = createMemoryIdentityDeps({ ...ROLE_MAP });
    const joined = clock.now();

    expect(memberOf(await sync(registry, deps, ['role-recruit'])).rankSince).toBe(joined);
    clock.advance(HOUR);
    const later = memberOf(await sync(registry, deps, ['role-recruit']));
    expect(later).toMatchObject({ rankSince: joined, syncedAt: joined + HOUR });

    clock.advance(HOUR);
    const raider = memberOf(await sync(registry, deps, ['role-raider']));
    expect(raider).toMatchObject({ rank: 'raider', rankSince: joined + 2 * HOUR });

    const list = await registry.execute(
      { name: 'member-list', input: {}, caller: makeCaller('leader') },
      deps,
    );
    expect(list).toMatchObject({
      data: [{ displayName: 'Wren', rankSince: joined + 2 * HOUR, syncedAt: joined + 2 * HOUR }],
    });
  });

  it('leaves a member recorded before the date existed at null until their rank changes', async () => {
    const clock = fixedClock();
    const registry = testRegistry<IdentityDeps>([...identityCommands], clock);
    const deps = createMemoryIdentityDeps({ ...ROLE_MAP });
    await deps.identity.upsertMember({
      guildId: TEST_GUILD_ID,
      discordId: 'd-wren',
      displayName: 'Wren',
      roleIds: ['role-recruit'],
      inServer: true,
      rank: 'recruit',
      tier: 'recruit',
      syncedAt: clock.now() - HOUR,
      rankSince: null,
    });

    expect(memberOf(await sync(registry, deps, ['role-recruit'])).rankSince).toBeNull();
    clock.advance(HOUR);
    expect(memberOf(await sync(registry, deps, ['role-raider'])).rankSince).toBe(clock.now());
  });
});

describe('member-refresh (#145)', () => {
  const NOW = Date.UTC(2026, 9, 27, 18);
  const system = makeCaller('officer', { surface: 'system', memberId: undefined });
  const joiner = makeCaller('public', { discordId: 'd-new', surface: 'web' });
  let clock: ReturnType<typeof fixedClock>;
  let requests: string[];
  let deps: IdentityDeps;
  let registry: ReturnType<typeof testRegistry<IdentityDeps>>;

  const run = (name: string, input: unknown, caller: Caller) =>
    registry.execute({ name, input, caller }, deps);

  beforeEach(() => {
    clock = fixedClock(NOW);
    requests = [];
    registry = testRegistry<IdentityDeps>([...identityCommands], clock);
    deps = {
      ...createMemoryIdentityDeps({ ...ROLE_MAP }),
      memberRefresh: { request: async (_g, discordId) => void requests.push(discordId) },
    };
  });

  it('asks Discord now for someone it has not seen, and says to read again', async () => {
    expect(await run('member-refresh', {}, joiner)).toMatchObject({
      success: true,
      data: { status: 'checking' },
    });
    expect(requests).toEqual(['d-new']);
  });

  it('answers from the last sync when it is seconds old, without asking again', async () => {
    await run(
      'member-sync',
      { discordId: 'd-new', displayName: 'New', inServer: true, roleIds: [] },
      system,
    );
    expect(await run('member-refresh', {}, joiner)).toMatchObject({
      data: { status: 'current', inServer: true },
    });
    expect(requests).toEqual([]);
    clock.advance(31_000);
    expect(await run('member-refresh', {}, joiner)).toMatchObject({ data: { status: 'checking' } });
    expect(requests).toEqual(['d-new']);
  });

  it('needs a Discord account, and a host that can reach Discord', async () => {
    expect(await run('member-refresh', {}, makeCaller('public'))).toMatchObject({
      error: { code: 'DISCORD_REQUIRED' },
    });
    deps = createMemoryIdentityDeps({ ...ROLE_MAP });
    expect(await run('member-refresh', {}, joiner)).toMatchObject({
      error: { code: 'NOT_AVAILABLE' },
    });
  });
});

describe('member-sync-request (#243)', () => {
  const SYNC_NOW = Date.UTC(2026, 9, 25, 20, 0);
  const officer = makeCaller('officer');
  const leader = makeCaller('leader');

  it('schedules once, refuses a second request while in flight, and refuses leaders', async () => {
    let pending = false;
    const calls: string[] = [];
    const deps: IdentityDeps = {
      ...createMemoryIdentityDeps({ ...ROLE_MAP }),
      roleSync: {
        request: async (guildId) => {
          if (pending) return 'pending';
          pending = true;
          calls.push(guildId);
          return 'scheduled';
        },
      },
    };
    const registry = testRegistry<IdentityDeps>([...identityCommands], fixedClock(SYNC_NOW));

    // Leaders cannot start a full role sync.
    expect(
      await registry.execute({ name: 'member-sync-request', input: {}, caller: leader }, deps),
    ).toMatchObject({ success: false, error: { code: 'COMMAND_NOT_FOUND' } });

    // First officer call schedules the sync.
    expect(
      await registry.execute({ name: 'member-sync-request', input: {}, caller: officer }, deps),
    ).toMatchObject({ success: true, data: { status: 'scheduled' } });
    expect(calls).toEqual(['guild-test']);

    // Second call while pending is refused without scheduling again.
    expect(
      await registry.execute({ name: 'member-sync-request', input: {}, caller: officer }, deps),
    ).toMatchObject({ success: false, error: { code: 'SYNC_ALREADY_PENDING' } });
    expect(calls).toEqual(['guild-test']);

    // Once the sync finishes, another request schedules cleanly.
    pending = false;
    expect(
      await registry.execute({ name: 'member-sync-request', input: {}, caller: officer }, deps),
    ).toMatchObject({ success: true, data: { status: 'scheduled' } });
    expect(calls).toEqual(['guild-test', 'guild-test']);
  });

  it('returns NOT_AVAILABLE when the host has no roleSync port', async () => {
    const deps = createMemoryIdentityDeps({ ...ROLE_MAP });
    const registry = testRegistry<IdentityDeps>([...identityCommands], fixedClock(SYNC_NOW));
    expect(
      await registry.execute({ name: 'member-sync-request', input: {}, caller: officer }, deps),
    ).toMatchObject({ success: false, error: { code: 'NOT_AVAILABLE' } });
  });
});
