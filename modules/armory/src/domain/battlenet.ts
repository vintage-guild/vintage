// Battle.net sign-in, pure: which confirmed characters the member already has, what to link
// instead of registering a duplicate, and Blizzard's class and talent-tree names as Vintage's
// class and spec ids. The OAuth callback reads class and spec with `readBattleNetDetails`.
import type {
  CharacterProfile,
  CharacterRef,
  CharacterSpecializations,
} from '@vintage/forever-api';
import {
  DEFAULT_GAME_FLAVOR,
  flavorData,
  type GameFlavor,
  roleFor,
  type WowClass,
} from '@vintage/wow-data';
import type { ArmoryLink, BattleNetCharacter, BattleNetCharacterView } from '../contract';
import type { ArmoryCharacter } from '../store';
import { toActiveSpec } from './fetch';
import { registeredSlug } from './names';

const lower = (s: string) => s.toLocaleLowerCase('en-US');

/** "Warrior" or "Death Knight" → `warrior` / `deathknight`; null when the game has no such class. */
export function classFromArmory(
  name: string | null | undefined,
  flavor: GameFlavor = DEFAULT_GAME_FLAVOR,
): WowClass | null {
  if (!name) return null;
  const key = lower(name).replace(/[^a-z]/g, '');
  return flavorData(flavor).classNames.find((c) => c === key) ?? null;
}

/**
 * A talent tree's name as the class's spec id: "Fury" → `fury`, "Beast Mastery" →
 * `beast-mastery`, "Feral Combat" → `feral`. Null when the class has no such spec. A seed for the
 * raid spec only: the member confirms or changes it, since an off-spec is common out of raids.
 */
export function specFromArmory(
  wowClass: WowClass,
  tree: string | null | undefined,
  flavor: GameFlavor = DEFAULT_GAME_FLAVOR,
): string | null {
  if (!tree) return null;
  const id = lower(tree).trim().replace(/\s+/g, '-');
  const candidates = id === 'feral-combat' ? ['feral'] : [id];
  return candidates.find((spec) => roleFor(wowClass, spec, flavor)) ?? null;
}

/**
 * Each confirmed character against the member's registered ones. It's registered when an armory
 * link has its slug, or a registered character names it: the full name on Forever ("Bloodfen
 * Il"), the name on the same realm on retail (`registeredSlug`, the guild's realm when it has
 * none). Otherwise, on Forever, a registered character with the same first name, no last name,
 * and no link ("Bloodfen") is offered as `linkTo`, so adding links it instead of registering a
 * second one. Retail has no such near match: the same name on another realm is someone else.
 */
export function matchBattleNetCharacters(
  confirmed: readonly BattleNetCharacter[],
  mine: readonly ArmoryCharacter[],
  links: readonly ArmoryLink[],
  flavor: GameFlavor = DEFAULT_GAME_FLAVOR,
  guildRealm?: string,
): BattleNetCharacterView[] {
  const linkedIds = new Set(links.map((l) => l.characterId));
  const mineIds = new Set(mine.map((c) => c.id));
  return confirmed.map((c) => {
    const bySlug = links.find((l) => l.slug === c.slug && mineIds.has(l.characterId));
    const byName = mine.find((m) => registeredSlug(m, guildRealm) === c.slug);
    const registered = bySlug?.characterId ?? byName?.id ?? null;
    const near =
      registered || c.realm
        ? undefined
        : mine.find(
            (m) =>
              !/\s/.test(m.name.trim()) &&
              lower(m.name.trim()) === lower(c.name) &&
              !linkedIds.has(m.id),
          );
    const suggestedClass = classFromArmory(c.className, flavor);
    return {
      ...c,
      characterId: registered,
      linkTo: near ? { characterId: near.id, name: near.name } : null,
      suggestedClass,
      suggestedSpec: suggestedClass ? specFromArmory(suggestedClass, c.activeSpec, flavor) : null,
    };
  });
}

export type BattleNetDetailsClient = {
  characterProfile(ref: CharacterRef): Promise<CharacterProfile | null>;
  characterSpecializations(ref: CharacterRef): Promise<CharacterSpecializations | null>;
};

/** At most this many characters get a class and spec read per sign-in. */
export const MAX_DETAIL_READS = 20;

/**
 * A sign-in this recent keeps its class and spec reads: signing in again inside it reads nothing
 * from Blizzard for characters it already has, so repeated round trips can't spend the guild's
 * shared API quota (the armory sweep and roster sync use it too).
 */
export const BNET_DETAILS_FRESH_MS = 10 * 60 * 1000;

/**
 * Class and talent spec for each confirmed character, read with the app's client credentials
 * at sign-in so adding one needs no Blizzard call. A character the member's previous sign-in
 * read within `BNET_DETAILS_FRESH_MS` keeps that read. Never throws: a failed or missing read
 * leaves that character's details null, and the member picks them instead.
 */
export async function readBattleNetDetails(
  client: BattleNetDetailsClient,
  characters: readonly BattleNetCharacter[],
  previous: { characters: readonly BattleNetCharacter[]; linkedAt: number } | null = null,
  now = Date.now(),
): Promise<BattleNetCharacter[]> {
  const fresh =
    previous && now - previous.linkedAt < BNET_DETAILS_FRESH_MS
      ? new Map(
          previous.characters
            .filter((c) => c.className !== undefined)
            .map((c) => [c.slug, c] as const),
        )
      : new Map<string, BattleNetCharacter>();
  let reads = 0;
  return Promise.all(
    characters.map(async (c) => {
      const kept = fresh.get(c.slug);
      if (kept) {
        return { ...c, className: kept.className ?? null, activeSpec: kept.activeSpec ?? null };
      }
      if (++reads > MAX_DETAIL_READS) return { ...c, className: null, activeSpec: null };
      const [profile, specs] = await Promise.all([
        client.characterProfile(c).catch(() => null),
        client.characterSpecializations(c).catch(() => null),
      ]);
      return {
        ...c,
        className: profile?.character_class?.name ?? null,
        activeSpec: profile?.active_spec?.name ?? toActiveSpec(specs),
      };
    }),
  );
}
