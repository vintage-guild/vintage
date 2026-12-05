import { type Caller, systemCaller } from '@vintage/guild-kit';
import { fixedClock, makeCaller, previewAndConfirm, testRegistry } from '@vintage/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { armoryCommands } from '../src/commands';
import type { ArmoryEntry, BattleNetFetchResult, BattleNetLink } from '../src/contract';
import type { ArmoryDeps } from '../src/store';
import { createMemoryArmoryDeps, type MemoryArmoryDeps } from '../src/testing';

const GUILD = 'g1';
const NOW = Date.UTC(2026, 10, 30, 12);

const alice = makeCaller('member', { memberId: 'm-alice' });
const bob = makeCaller('member', { memberId: 'm-bob' });
const officer = makeCaller('officer', { memberId: 'm-olga' });
const system = systemCaller(GUILD);

let deps: MemoryArmoryDeps;
let registry: ReturnType<typeof testRegistry<ArmoryDeps>>;

beforeEach(() => {
  deps = createMemoryArmoryDeps();
  deps.characters.set(GUILD, [
    { id: 'c-moist', memberId: 'm-alice', name: 'Moist Brisket', class: 'hunter' },
    { id: 'c-bob', memberId: 'm-bob', name: 'Bulwark', class: 'warrior' },
  ]);
  registry = testRegistry<ArmoryDeps>([...armoryCommands], fixedClock(NOW));
});

const run = (name: string, input: unknown, caller: Caller) =>
  registry.execute({ name, input, caller: { ...caller, guildId: GUILD } }, deps);

const ok = async <T>(name: string, input: unknown, caller: Caller): Promise<T> => {
  const result = await run(name, input, caller);
  if (!result.success) throw new Error(`${name} failed: ${result.error?.code}`);
  return result.data as T;
};

const linked: BattleNetFetchResult = {
  status: 'linked',
  bnetAccountId: 50254467,
  characters: [
    { name: 'Moist', surname: 'Brisket', slug: 'moist-brisket', level: 2 },
    { name: 'Strattaca', surname: 'Windfury', slug: 'strattaca-windfury', level: 60 },
  ],
};

describe('armory-battlenet-connect-start', () => {
  it('hands back the auth port’s URL for the calling member', async () => {
    const { authorizeUrl } = await ok<{ authorizeUrl: string }>(
      'armory-battlenet-connect-start',
      {},
      alice,
    );
    expect(authorizeUrl).toContain('g1.m-alice');
    expect(deps.armoryBattleNetAuth.calls).toEqual([{ guildId: GUILD, memberId: 'm-alice' }]);
  });

  it('refuses a caller with no member (ARMORY_BNET_NO_MEMBER)', async () => {
    const result = await run('armory-battlenet-connect-start', {}, system);
    expect(result).toMatchObject({ success: false, error: { code: 'ARMORY_BNET_NO_MEMBER' } });
  });

  it('reports a misconfigured Blizzard client without throwing', async () => {
    deps.armoryBattleNetAuth.authorizeUrl = async () => ({ ok: false, error: 'not set up' });
    const result = await run('armory-battlenet-connect-start', {}, alice);
    expect(result).toMatchObject({
      success: false,
      error: { code: 'ARMORY_BNET_NOT_CONFIGURED', message: 'not set up' },
    });
  });
});

describe('armory-battlenet-get', () => {
  it('is null until the member has signed in', async () => {
    expect(await ok<{ link: BattleNetLink | null }>('armory-battlenet-get', {}, alice)).toEqual({
      link: null,
    });
  });

  it('answers the recorded link after a sign-in', async () => {
    await run('armory-battlenet-record', { memberId: 'm-alice', result: linked }, system);
    const { link } = await ok<{ link: BattleNetLink | null }>('armory-battlenet-get', {}, alice);
    expect(link).toMatchObject({ memberId: 'm-alice', bnetAccountId: 50254467 });
    expect(link?.characters).toEqual(linked.characters);
  });
});

describe('armory-battlenet-record', () => {
  it('replaces a member’s link outright on a later sign-in', async () => {
    await run('armory-battlenet-record', { memberId: 'm-alice', result: linked }, system);
    const second: BattleNetFetchResult = {
      status: 'linked',
      bnetAccountId: 50254467,
      characters: [{ name: 'Moist', surname: 'Brisket', slug: 'moist-brisket', level: 5 }],
    };
    await run('armory-battlenet-record', { memberId: 'm-alice', result: second }, system);
    const { link } = await ok<{ link: BattleNetLink | null }>('armory-battlenet-get', {}, alice);
    expect(link?.characters).toEqual(second.characters);
  });

  it('leaves any existing link alone on error', async () => {
    await run('armory-battlenet-record', { memberId: 'm-alice', result: linked }, system);
    const result = await run(
      'armory-battlenet-record',
      { memberId: 'm-alice', result: { status: 'error', error: 'Blizzard: 503' } },
      system,
    );
    expect(result).toMatchObject({ success: true, data: { recorded: false } });
    const { link } = await ok<{ link: BattleNetLink | null }>('armory-battlenet-get', {}, alice);
    expect(link?.characters).toEqual(linked.characters);
  });

  it('is system only: a member can’t run it', async () => {
    const result = await run(
      'armory-battlenet-record',
      { memberId: 'm-alice', result: linked },
      alice,
    );
    expect(result).toMatchObject({ success: false, error: { code: 'COMMAND_NOT_FOUND' } });
  });
});

describe('armory-battlenet-disconnect', () => {
  it('errors when there’s nothing to forget', async () => {
    const result = await run('armory-battlenet-disconnect', {}, alice);
    expect(result).toMatchObject({ success: false, error: { code: 'ARMORY_BNET_NOT_LINKED' } });
  });

  it('previews, then forgets the sign-in on confirm', async () => {
    await run('armory-battlenet-record', { memberId: 'm-alice', result: linked }, system);
    const { preview, result } = await previewAndConfirm(
      registry,
      { name: 'armory-battlenet-disconnect', input: {}, caller: { ...alice, guildId: GUILD } },
      deps,
    );
    expect(preview).toMatchObject({
      success: true,
      data: { preview: { willForget: { memberId: 'm-alice' } } },
    });
    expect(result).toMatchObject({ success: true, data: { forgotten: { memberId: 'm-alice' } } });
    expect(await ok<{ link: BattleNetLink | null }>('armory-battlenet-get', {}, alice)).toEqual({
      link: null,
    });
  });
});

describe('verified, from armory-get and armory-list', () => {
  it('is false until Battle.net confirms the same slug', async () => {
    await ok('armory-link', { characterId: 'c-moist', surname: 'Brisket' }, alice);
    const before = await ok<{ link: ArmoryEntry | null }>(
      'armory-get',
      { characterId: 'c-moist' },
      alice,
    );
    expect(before.link).toMatchObject({ verified: false });

    await run('armory-battlenet-record', { memberId: 'm-alice', result: linked }, system);
    const after = await ok<{ link: ArmoryEntry | null }>(
      'armory-get',
      { characterId: 'c-moist' },
      alice,
    );
    expect(after.link).toMatchObject({ verified: true });
  });

  it('only verifies the signed-in member’s own links in armory-list allGuild', async () => {
    await ok('armory-link', { characterId: 'c-moist', surname: 'Brisket' }, alice);
    await ok('armory-link', { characterId: 'c-bob', surname: 'Stone' }, bob);
    await run('armory-battlenet-record', { memberId: 'm-alice', result: linked }, system);
    const all = await ok<ArmoryEntry[]>('armory-list', { allGuild: true }, officer);
    expect(all.find((e) => e.characterId === 'c-moist')).toMatchObject({ verified: true });
    expect(all.find((e) => e.characterId === 'c-bob')).toMatchObject({ verified: false });
  });
});
