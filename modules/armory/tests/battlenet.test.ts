import { type Caller, systemCaller } from '@vintage/guild-kit';
import { fixedClock, makeCaller, previewAndConfirm, testRegistry } from '@vintage/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { armoryCommands } from '../src/commands';
import type {
  ArmoryEntry,
  BattleNetCharacterView,
  BattleNetFetchResult,
  BattleNetLink,
} from '../src/contract';
import { BNET_REFUSAL_TTL_MS } from '../src/contract';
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
let clock: ReturnType<typeof fixedClock>;

beforeEach(() => {
  deps = createMemoryArmoryDeps();
  deps.characters.set(GUILD, [
    { id: 'c-moist', memberId: 'm-alice', name: 'Moist Brisket', class: 'hunter' },
    { id: 'c-bob', memberId: 'm-bob', name: 'Bulwark', class: 'warrior' },
  ]);
  clock = fixedClock(NOW);
  registry = testRegistry<ArmoryDeps>([...armoryCommands], clock);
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
    expect(link?.characters).toEqual([
      {
        ...linked.characters[0],
        characterId: 'c-moist',
        linkTo: null,
        suggestedClass: null,
        suggestedSpec: null,
      },
      {
        ...linked.characters[1],
        characterId: null,
        linkTo: null,
        suggestedClass: null,
        suggestedSpec: null,
      },
    ]);
  });

  it('matches by armory link when the registered name has no surname, and offers linkTo otherwise', async () => {
    deps.characters.set(GUILD, [
      { id: 'c-blood', memberId: 'm-alice', name: 'Bloodfen', class: 'warrior' },
      { id: 'c-strat', memberId: 'm-alice', name: 'Strattaca', class: 'shaman' },
    ]);
    await ok('armory-link', { characterId: 'c-blood', surname: 'Il' }, alice);
    await run('armory-battlenet-record', { memberId: 'm-alice', result: withBloodfen }, system);
    const { link } = await ok<{ link: { characters: BattleNetCharacterView[] } | null }>(
      'armory-battlenet-get',
      {},
      alice,
    );
    const bySlug = Object.fromEntries((link?.characters ?? []).map((c) => [c.slug, c]));
    expect(bySlug['bloodfen-il']).toMatchObject({ characterId: 'c-blood', linkTo: null });
    expect(bySlug['strattaca-windfury']).toMatchObject({
      characterId: null,
      linkTo: { characterId: 'c-strat', name: 'Strattaca' },
    });
    expect(bySlug['moist-brisket']).toMatchObject({ characterId: null, linkTo: null });
    expect(bySlug['mendfen-il']).toMatchObject({ suggestedClass: 'priest', suggestedSpec: 'holy' });
    expect(bySlug['bladefen-il']).toMatchObject({ suggestedClass: 'rogue', suggestedSpec: null });
  });
});

const withBloodfen: BattleNetFetchResult = {
  status: 'linked',
  bnetAccountId: 50254467,
  characters: [
    ...linked.characters,
    {
      name: 'Bloodfen',
      surname: 'Il',
      slug: 'bloodfen-il',
      level: 31,
      className: 'Warrior',
      activeSpec: 'Fury',
    },
    {
      name: 'Bladefen',
      surname: 'Il',
      slug: 'bladefen-il',
      level: 1,
      className: 'Rogue',
      activeSpec: null,
    },
    {
      name: 'Mendfen',
      surname: 'Il',
      slug: 'mendfen-il',
      level: 40,
      className: 'Priest',
      activeSpec: 'Holy',
    },
  ],
};

describe('armory-battlenet-add', () => {
  type Added = {
    action: 'added' | 'linked' | 'already';
    characterId: string;
    link: { slug: string };
  };
  beforeEach(async () => {
    await run('armory-battlenet-record', { memberId: 'm-alice', result: withBloodfen }, system);
  });

  it('registers a confirmed character under its full name, spec from its talents, and links it', async () => {
    const added = await ok<Added>('armory-battlenet-add', { slug: 'mendfen-il' }, alice);
    expect(added).toMatchObject({ action: 'added', link: { slug: 'mendfen-il' } });
    expect(deps.added).toEqual([
      expect.objectContaining({
        name: 'Mendfen Il',
        class: 'priest',
        spec: 'holy',
        isMain: false,
        memberId: 'm-alice',
      }),
    ]);
    expect(deps.fetches.at(-1)?.linkIds).toEqual([added.link && expect.any(String)]);
    const { link } = await ok<{ link: { characters: BattleNetCharacterView[] } | null }>(
      'armory-battlenet-get',
      {},
      alice,
    );
    expect(link?.characters.find((c) => c.slug === 'mendfen-il')?.characterId).toBe(
      added.characterId,
    );
  });

  it('takes the raid spec given over the talents, and a picked role', async () => {
    await ok(
      'armory-battlenet-add',
      { slug: 'bloodfen-il', spec: 'protection', role: 'tank' },
      alice,
    );
    expect(deps.added[0]).toMatchObject({ class: 'warrior', spec: 'protection', role: 'tank' });
  });

  it('asks for a spec when Blizzard had none (a level 1 with no talents)', async () => {
    const result = await run('armory-battlenet-add', { slug: 'bladefen-il' }, alice);
    expect(result).toMatchObject({ success: false, error: { code: 'ARMORY_BNET_DETAILS_NEEDED' } });
    expect(deps.added).toEqual([]);
    await ok('armory-battlenet-add', { slug: 'bladefen-il', spec: 'combat' }, alice);
    expect(deps.added[0]).toMatchObject({ name: 'Bladefen Il', class: 'rogue', spec: 'combat' });
  });

  it('takes no class from the member: the class is Blizzard’s', async () => {
    await run('armory-battlenet-add', { slug: 'mendfen-il', class: 'mage', spec: 'holy' }, alice);
    expect(deps.added.map((c) => c.class)).not.toContain('mage');
  });

  it('won’t add one Blizzard gave no class for, and says why', async () => {
    // Read but unknown: the armory doesn't list it yet (under about level 10).
    await run(
      'armory-battlenet-record',
      {
        memberId: 'm-alice',
        result: {
          ...withBloodfen,
          characters: [
            { name: 'Newfen', surname: 'Il', slug: 'newfen-il', level: 1, className: null },
          ],
        },
      },
      system,
    );
    const unknown = await run('armory-battlenet-add', { slug: 'newfen-il', spec: 'fire' }, alice);
    expect(unknown).toMatchObject({
      success: false,
      error: { code: 'ARMORY_BNET_CLASS_UNKNOWN', suggestion: expect.stringContaining('level 10') },
    });

    // Never read: a sign-in from before class was read.
    await run('armory-battlenet-record', { memberId: 'm-alice', result: linked }, system);
    const old = await run('armory-battlenet-add', { slug: 'strattaca-windfury' }, alice);
    expect(old).toMatchObject({
      success: false,
      error: { code: 'ARMORY_BNET_CLASS_UNKNOWN', suggestion: expect.stringContaining('again') },
    });
    expect(deps.added).toEqual([]);
  });

  it('links a first-name-only character instead of registering a duplicate', async () => {
    deps.characters.set(GUILD, [
      { id: 'c-blood', memberId: 'm-alice', name: 'Bloodfen', class: 'warrior' },
    ]);
    const linkedNow = await ok<Added>('armory-battlenet-add', { slug: 'bloodfen-il' }, alice);
    expect(linkedNow).toMatchObject({
      action: 'linked',
      characterId: 'c-blood',
      link: { slug: 'bloodfen-il' },
    });
    expect(deps.added).toEqual([]);

    const again = await ok<Added>('armory-battlenet-add', { slug: 'bloodfen-il' }, alice);
    expect(again).toMatchObject({ action: 'already', characterId: 'c-blood' });
  });

  it('never matches or links another member’s characters', async () => {
    deps.characters.set(GUILD, [
      { id: 'c-bob-blood', memberId: 'm-bob', name: 'Bloodfen', class: 'warrior' },
      { id: 'c-bob-mend', memberId: 'm-bob', name: 'Mendfen Il', class: 'priest' },
    ]);
    const { link } = await ok<{ link: { characters: BattleNetCharacterView[] } | null }>(
      'armory-battlenet-get',
      {},
      alice,
    );
    for (const c of link?.characters ?? []) {
      expect(c).toMatchObject({ characterId: null, linkTo: null });
    }
    const added = await ok<Added>('armory-battlenet-add', { slug: 'bloodfen-il' }, alice);
    expect(added.action).toBe('added');
    expect(added.characterId).not.toBe('c-bob-blood');
    expect(deps.armory.links.size).toBe(1);
    expect([...deps.armory.links.values()][0]?.characterId).toBe(added.characterId);
  });

  it('refuses a slug Battle.net didn’t confirm for the caller', async () => {
    const result = await run('armory-battlenet-add', { slug: 'mendfen-il' }, bob);
    expect(result).toMatchObject({ success: false, error: { code: 'ARMORY_BNET_NOT_CONFIRMED' } });
  });

  it('refuses when someone else’s character holds the armory link', async () => {
    deps.characters.set(GUILD, [
      { id: 'c-bob', memberId: 'm-bob', name: 'Mendfen', class: 'priest' },
    ]);
    await ok('armory-link', { characterId: 'c-bob', surname: 'Il' }, bob);
    const result = await run('armory-battlenet-add', { slug: 'mendfen-il' }, alice);
    expect(result).toMatchObject({ success: false, error: { code: 'ARMORY_ALREADY_LINKED' } });
    expect(deps.added).toEqual([]);
  });

  it('passes identity’s refusal through (a name another member registered)', async () => {
    deps.characters.set(GUILD, [
      { id: 'c-bob', memberId: 'm-bob', name: 'Mendfen Il', class: 'priest' },
    ]);
    const result = await run('armory-battlenet-add', { slug: 'mendfen-il' }, alice);
    expect(result).toMatchObject({ success: false, error: { code: 'CHARACTER_NAME_TAKEN' } });
    expect(deps.armory.links.size).toBe(0);
  });

  it('says so on a host without the character-add port', async () => {
    delete (deps as Partial<MemoryArmoryDeps>).armoryCharacterAdd;
    const result = await run('armory-battlenet-add', { slug: 'mendfen-il' }, alice);
    expect(result).toMatchObject({
      success: false,
      error: { code: 'ARMORY_BNET_ADD_UNAVAILABLE' },
    });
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
    expect(link?.characters).toEqual(second.characters.map((c) => expect.objectContaining(c)));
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
    expect(link?.characters).toEqual(linked.characters.map((c) => expect.objectContaining(c)));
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

const CLAIM = 'c0ffee00c0ffee00c0ffee00c0ffee00';
const hold = (memberId: string, claimId = CLAIM, bnetAccountId = 50254467) =>
  ok(
    'armory-battlenet-hold',
    { memberId, claimId, bnetAccountId, characters: linked.characters },
    system,
  );
const linkOf = async (caller: Caller) =>
  (await ok<{ link: BattleNetLink | null }>('armory-battlenet-get', {}, caller)).link;

describe('armory-battlenet-hold and armory-battlenet-claim (#454)', () => {
  it('holds a sign-in without recording it; the member who started it claims it', async () => {
    await hold('m-alice');
    expect(await linkOf(alice)).toBeNull();
    await ok('armory-battlenet-claim', { claimId: CLAIM }, alice);
    expect(await linkOf(alice)).toMatchObject({ memberId: 'm-alice', bnetAccountId: 50254467 });
  });

  it('refuses a claim by anyone else, and throws the sign-in away', async () => {
    // Alice sends Bob her connect link; Bob signs in at Blizzard and lands back, signed in as Bob.
    await hold('m-alice');
    const bobs = await run('armory-battlenet-claim', { claimId: CLAIM }, bob);
    expect(bobs).toMatchObject({ success: false, error: { code: 'ARMORY_BNET_CLAIM_NOT_YOURS' } });
    expect(await linkOf(bob)).toBeNull();
    // Alice can't pick it up afterwards: it's gone.
    const alices = await run('armory-battlenet-claim', { claimId: CLAIM }, alice);
    expect(alices).toMatchObject({ success: false, error: { code: 'ARMORY_BNET_CLAIM_EXPIRED' } });
    expect(await linkOf(alice)).toBeNull();
  });

  it('is single-use, and expires', async () => {
    await hold('m-alice');
    await ok('armory-battlenet-claim', { claimId: CLAIM }, alice);
    const again = await run('armory-battlenet-claim', { claimId: CLAIM }, alice);
    expect(again).toMatchObject({ success: false, error: { code: 'ARMORY_BNET_CLAIM_EXPIRED' } });

    const late = 'feedface00feedface00feedface0000';
    await hold('m-alice', late);
    deps.armoryBattleNet.pending.get(`${GUILD}:${late}`)!.expiresAt = NOW;
    const expired = await run('armory-battlenet-claim', { claimId: late }, alice);
    expect(expired).toMatchObject({ success: false, error: { code: 'ARMORY_BNET_CLAIM_EXPIRED' } });
  });

  it('takes only a claim id shaped like one', async () => {
    const result = await run('armory-battlenet-claim', { claimId: '../x' }, alice);
    expect(result).toMatchObject({ success: false, error: { code: 'VALIDATION_ERROR' } });
  });
});

describe('one Battle.net account per member', () => {
  it('refuses an account already on another member, and an officer can release it', async () => {
    await hold('m-alice');
    await ok('armory-battlenet-claim', { claimId: CLAIM }, alice);

    // Bob signs in with the same Battle.net account.
    const bobClaim = 'b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0';
    await hold('m-bob', bobClaim);
    const taken = await run('armory-battlenet-claim', { claimId: bobClaim }, bob);
    expect(taken).toMatchObject({ success: false, error: { code: 'ARMORY_BNET_ACCOUNT_TAKEN' } });
    expect(JSON.stringify(taken)).not.toContain('m-alice');
    expect(await linkOf(alice)).toMatchObject({ memberId: 'm-alice' });

    const { result } = await previewAndConfirm(
      registry,
      {
        name: 'armory-battlenet-release',
        input: { memberId: 'm-alice' },
        caller: { ...officer, guildId: GUILD },
      },
      deps,
    );
    expect(result).toMatchObject({ success: true, data: { released: { memberId: 'm-alice' } } });
    expect(await linkOf(alice)).toBeNull();

    await hold('m-bob', bobClaim);
    await ok('armory-battlenet-claim', { claimId: bobClaim }, bob);
    expect(await linkOf(bob)).toMatchObject({ memberId: 'm-bob', bnetAccountId: 50254467 });
  });

  it('refuses when any other member has the account, even in older data with two', async () => {
    for (const memberId of ['m-alice', 'm-bob']) {
      await deps.armoryBattleNet.putLink({
        guildId: GUILD,
        memberId,
        bnetAccountId: 50254467,
        characters: [],
        linkedAt: NOW,
      });
    }
    await hold('m-alice');
    const result = await run('armory-battlenet-claim', { claimId: CLAIM }, alice);
    expect(result).toMatchObject({ success: false, error: { code: 'ARMORY_BNET_ACCOUNT_TAKEN' } });
  });

  it('lets a member sign in again with their own account', async () => {
    await hold('m-alice');
    await ok('armory-battlenet-claim', { claimId: CLAIM }, alice);
    const again = 'a11ce0a11ce0a11ce0a11ce0a11ce0aa';
    await hold('m-alice', again);
    await ok('armory-battlenet-claim', { claimId: again }, alice);
    expect(await linkOf(alice)).toMatchObject({ memberId: 'm-alice' });
  });

  it('is officer-only to release someone’s sign-in', async () => {
    const result = await run('armory-battlenet-release', { memberId: 'm-alice' }, bob);
    expect(result.success).toBe(false);
  });
});

describe('armory-battlenet-holder-get (#461)', () => {
  const BOB_CLAIM = 'b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0';
  type Holder = {
    refusal: {
      memberId: string;
      refusedAt: number;
      expiresAt: number;
      holderMemberIds: string[];
    } | null;
  };
  const holderOf = (memberId: string) =>
    ok<Holder>('armory-battlenet-holder-get', { memberId }, officer);

  /** Alice holds the account; Bob signs in with it and is refused. */
  async function bobRefused() {
    await hold('m-alice');
    await ok('armory-battlenet-claim', { claimId: CLAIM }, alice);
    await hold('m-bob', BOB_CLAIM);
    const taken = await run('armory-battlenet-claim', { claimId: BOB_CLAIM }, bob);
    expect(taken).toMatchObject({ success: false, error: { code: 'ARMORY_BNET_ACCOUNT_TAKEN' } });
    return taken;
  }

  it('names the holder of the account a member was refused with, to officers', async () => {
    const taken = await bobRefused();
    // The refused member still isn't told who holds it, but is told how an officer finds out.
    expect(JSON.stringify(taken)).not.toContain('m-alice');
    expect(JSON.stringify(taken)).toContain('armory-battlenet-holder-get');

    expect(await holderOf('m-bob')).toEqual({
      refusal: {
        memberId: 'm-bob',
        refusedAt: NOW,
        expiresAt: NOW + BNET_REFUSAL_TTL_MS,
        holderMemberIds: ['m-alice'],
      },
    });
  });

  it('discloses only the holder and timestamps: no account id, characters, or sign-in', async () => {
    await bobRefused();
    const answer = await run('armory-battlenet-holder-get', { memberId: 'm-bob' }, officer);
    const text = JSON.stringify(answer);
    expect(text).not.toContain('50254467');
    expect(text).not.toContain('moist-brisket');
    expect(text).not.toContain('Strattaca');
    // What's kept is the account id alone, never the characters or the holder.
    expect([...deps.armoryBattleNet.refusals.values()]).toEqual([
      {
        id: expect.any(String),
        guildId: GUILD,
        memberId: 'm-bob',
        bnetAccountId: 50254467,
        refusedAt: NOW,
        expiresAt: NOW + BNET_REFUSAL_TTL_MS,
      },
    ]);
  });

  it('is officer-only, read-only, and answers COMMAND_NOT_FOUND below officer', async () => {
    await bobRefused();
    for (const caller of [bob, alice, makeCaller('leader', { memberId: 'm-lee' })]) {
      const result = await run('armory-battlenet-holder-get', { memberId: 'm-bob' }, caller);
      expect(result).toMatchObject({ success: false, error: { code: 'COMMAND_NOT_FOUND' } });
    }
    const def = armoryCommands.find((c) => c.name === 'armory-battlenet-holder-get');
    expect(def).toMatchObject({ tier: 'officer' });
    expect(def?.mutation).toBeFalsy();
    expect(def?.destructive).toBeFalsy();
  });

  it('is null for a member with no refusal', async () => {
    expect(await holderOf('m-bob')).toEqual({ refusal: null });
    // A refusal is the claimant's own: the holder has none.
    await bobRefused();
    expect(await holderOf('m-alice')).toEqual({ refusal: null });
  });

  it('expires: hidden at the TTL, and dropped by the next refusal in the guild', async () => {
    await bobRefused();
    clock.advance(BNET_REFUSAL_TTL_MS - 1);
    expect((await holderOf('m-bob')).refusal).not.toBeNull();
    clock.advance(1);
    expect(await holderOf('m-bob')).toEqual({ refusal: null });
    expect(deps.armoryBattleNet.refusals.has(`${GUILD}:m-bob`)).toBe(true);

    // Carol is refused later; that write deletes Bob's expired row.
    const carol = makeCaller('member', { memberId: 'm-carol' });
    const carolClaim = 'ca401ca401ca401ca401ca401ca401ca';
    await hold('m-carol', carolClaim);
    await run('armory-battlenet-claim', { claimId: carolClaim }, carol);
    expect(deps.armoryBattleNet.refusals.has(`${GUILD}:m-bob`)).toBe(false);
    expect(deps.armoryBattleNet.refusals.has(`${GUILD}:m-carol`)).toBe(true);
  });

  it('a later refusal replaces the member’s, restarting the clock', async () => {
    await bobRefused();
    clock.advance(BNET_REFUSAL_TTL_MS / 2);
    const again = 'b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b1';
    await hold('m-bob', again);
    await run('armory-battlenet-claim', { claimId: again }, bob);
    expect(deps.armoryBattleNet.refusals.size).toBe(1);
    expect((await holderOf('m-bob')).refusal).toMatchObject({
      refusedAt: NOW + BNET_REFUSAL_TTL_MS / 2,
      expiresAt: NOW + BNET_REFUSAL_TTL_MS * 1.5,
    });
  });

  it('shows the account as free after a release, and the refusal clears once the member signs in', async () => {
    await bobRefused();
    const { result } = await previewAndConfirm(
      registry,
      {
        name: 'armory-battlenet-release',
        input: { memberId: 'm-alice' },
        caller: { ...officer, guildId: GUILD },
      },
      deps,
    );
    expect(result).toMatchObject({ success: true, data: { released: { memberId: 'm-alice' } } });
    expect((await holderOf('m-bob')).refusal).toMatchObject({ holderMemberIds: [] });

    await hold('m-bob', BOB_CLAIM);
    await ok('armory-battlenet-claim', { claimId: BOB_CLAIM }, bob);
    expect(await holderOf('m-bob')).toEqual({ refusal: null });
    expect(deps.armoryBattleNet.refusals.size).toBe(0);
  });

  it('never moves the account: release still takes the holder and its own confirmation', async () => {
    await bobRefused();
    // The lookup changes nothing.
    await holderOf('m-bob');
    expect(await linkOf(alice)).toMatchObject({ memberId: 'm-alice', bnetAccountId: 50254467 });
    expect(await linkOf(bob)).toBeNull();
    // Release without its confirm token only previews.
    const preview = await run('armory-battlenet-release', { memberId: 'm-alice' }, officer);
    expect(preview).toMatchObject({ success: true, data: { confirmToken: expect.any(String) } });
    expect(await linkOf(alice)).toMatchObject({ memberId: 'm-alice' });
  });

  it('keeps nothing for a sign-in recorded by the system (seeding and repair)', async () => {
    await hold('m-alice');
    await ok('armory-battlenet-claim', { claimId: CLAIM }, alice);
    const result = await run(
      'armory-battlenet-record',
      { memberId: 'm-bob', result: linked },
      system,
    );
    expect(result).toMatchObject({ success: false, error: { code: 'ARMORY_BNET_ACCOUNT_TAKEN' } });
    expect(deps.armoryBattleNet.refusals.size).toBe(0);
  });

  it('is scoped to the caller’s guild', async () => {
    await bobRefused();
    const other = await registry.execute(
      {
        name: 'armory-battlenet-holder-get',
        input: { memberId: 'm-bob' },
        caller: { ...officer, guildId: 'g2' },
      },
      deps,
    );
    expect(other).toMatchObject({ success: true, data: { refusal: null } });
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
