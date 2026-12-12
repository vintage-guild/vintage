// Which guild member plays each name on a run's roster. Characters match by name. On retail a
// name is only unique on its realm, so when the log names a realm ("Thrall-Area52", or with the
// region, "Thrall-Area52-US") it must be the character's realm too (or the guild's home realm, for
// a character registered without one). WoW: Forever has no realms and matches by name only.
import { shortName } from './findings';

/** A registered character, as matching needs it (identity's `Character`). */
export interface OwnedCharacter {
  name: string;
  memberId: string;
  /** Retail's realm slug (`area-52`); absent on Forever. */
  realm?: string;
}

/**
 * Realms compared the way a log and a slug both read: letters and digits only, lowercased. A
 * log writes `Area52` and `KelThuzad`, a slug `area-52` and `kelthuzad`.
 */
export const realmKey = (realm: string) => realm.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** The realm a log writes after the name ("Thrall-Area52-US" → `area52`), or null. */
export function logRealm(player: string): string | null {
  const realm = player.split('-')[1];
  return realm ? realmKey(realm) || null : null;
}

/**
 * Each roster player's owner, keyed by `shortName` (the name findings use). The first character
 * in `characters`' order that matches wins. `realms` turns realm matching on (retail), with the
 * guild's home realm for characters registered without one; null matches by name only.
 */
export function ownersByName(
  players: readonly string[],
  characters: readonly OwnedCharacter[],
  realms: { guildRealm?: string | undefined } | null,
): Map<string, string> {
  const owners = new Map<string, string>();
  for (const player of players) {
    const name = shortName(player);
    if (owners.has(name)) continue;
    const realm = realms ? logRealm(player) : null;
    const owner = characters.find((c) => {
      if (c.name.toLowerCase() !== name.toLowerCase()) return false;
      if (!realm) return true;
      const own = c.realm ?? realms?.guildRealm;
      return !own || realmKey(own) === realm;
    });
    if (owner) owners.set(name, owner.memberId);
  }
  return owners;
}
