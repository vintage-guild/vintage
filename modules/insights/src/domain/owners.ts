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

function retailOwner(
  candidates: OwnedCharacter[],
  realm: string | null,
  home: string | null,
  roster: ReadonlySet<string>,
): OwnedCharacter | undefined {
  const registeredRealm = (c: OwnedCharacter) => (c.realm ? realmKey(c.realm) : home);
  if (realm) return candidates.find((c) => registeredRealm(c) === realm);

  // Reserve all explicit matches even when the bare name appeared first in the log.
  const remaining = candidates.filter((c) => {
    const own = registeredRealm(c);
    return !own || !roster.has(`${c.name.toLowerCase()}|${own}`);
  });
  const local = home ? remaining.filter((c) => registeredRealm(c) === home) : [];
  const eligible = local.length ? local : remaining;
  return eligible.length === 1 ? eligible[0] : undefined;
}

/**
 * Each roster player's owner, keyed by `characterLabel(player, realms !== null)` (the same
 * character key findings and rosters use: `shortName` on WoW: Forever, `Name-Realm` on retail,
 * or `shortName` on retail when the log omitted the realm). When a retail log omits the realm,
 * prefer a unique home character and leave ambiguous owners unlinked.
 */
export function ownersByName(
  players: readonly string[],
  characters: readonly OwnedCharacter[],
  realms: { guildRealm?: string | undefined } | null,
): Map<string, string> {
  const withRealm = realms !== null;
  const homeKey = realms?.guildRealm ? realmKey(realms.guildRealm) : null;
  const owners = new Map<string, string>();
  const roster = new Set(players.map((player) => playerKey(player, withRealm)));
  const seen = new Set<string>();
  for (const player of players) {
    const key = playerKey(player, withRealm);
    if (seen.has(key)) continue;
    seen.add(key);
    const name = shortName(player);
    const realm = withRealm ? logRealm(player) : null;
    const sameName = characters.filter((c) => c.name.toLowerCase() === name.toLowerCase());
    const owner = withRealm ? retailOwner(sameName, realm, homeKey, roster) : sameName[0];
    if (owner) owners.set(characterLabel(player, withRealm), owner.memberId);
  }
  return owners;
}
