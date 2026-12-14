// Which guild member plays each name on a run's roster. Characters match by name. On retail a
// name is only unique on its realm, so when the log names a realm ("Thrall-Area52", or with the
// region, "Thrall-Area52-US") it must be the character's realm too (or the guild's home realm, for
// a character registered without one). WoW: Forever has no realms and matches by name only.
import { characterLabel, logRealmLabel, playerKey, shortName } from './findings';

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
  const realm = logRealmLabel(player);
  return realm ? realmKey(realm) || null : null;
}

/**
 * Each roster player's owner, keyed by `characterLabel(player, realms !== null)` (the same
 * character key findings and rosters use: `shortName` on WoW: Forever, `Name-Realm` on retail,
 * or `shortName` on retail when the log omitted the realm). The first matching character wins;
 * when a retail log omits the realm, a character on the guild's home realm wins over other realms.
 */
export function ownersByName(
  players: readonly string[],
  characters: readonly OwnedCharacter[],
  realms: { guildRealm?: string | undefined } | null,
): Map<string, string> {
  const withRealm = realms !== null;
  const homeKey = realms?.guildRealm ? realmKey(realms.guildRealm) : null;
  const owners = new Map<string, string>();
  const seen = new Set<string>();
  for (const player of players) {
    const key = playerKey(player, withRealm);
    if (seen.has(key)) continue;
    seen.add(key);
    const name = shortName(player);
    const realm = withRealm ? logRealm(player) : null;
    const sameName = characters.filter((c) => c.name.toLowerCase() === name.toLowerCase());
    let owner: OwnedCharacter | undefined;
    if (realm) {
      owner = sameName.find((c) => {
        const own = c.realm ?? realms?.guildRealm;
        return !own || realmKey(own) === realm;
      });
    } else if (homeKey) {
      owner =
        sameName.find((c) => {
          const own = c.realm ?? realms?.guildRealm;
          return !own || realmKey(own) === homeKey;
        }) ?? sameName[0];
    } else {
      owner = sameName[0];
    }
    if (owner) owners.set(characterLabel(player, withRealm), owner.memberId);
  }
  return owners;
}
