// The game this deployment plays (`VINTAGE_GAME_FLAVOR`: forever, the default, or retail). One
// deployment is one guild in one game, like `VINTAGE_GUILD_ID`. Modules never read env: commands
// get it as `deps.gameFlavor`, the coordinator tick as `ports.gameFlavor`, and a retail guild's
// home realm as `deps.guildRealm`.
import { type GameFlavor, parseGameFlavor, realmSlug } from '@vintage/wow-data';

/** Throws on an unknown value, so a typo fails the deploy instead of running the wrong game. */
export const GAME_FLAVOR: GameFlavor = parseGameFlavor(process.env.VINTAGE_GAME_FLAVOR);

/**
 * Retail only: the guild's home realm slug from `BLIZZARD_GUILD_REALM` ("Terenas" → `terenas`),
 * for the guild roster call and for characters registered without a realm. Undefined on WoW:
 * Forever, which has no realms, even if the variable is set.
 */
export function guildRealmFrom(flavor: GameFlavor, value: string | undefined): string | undefined {
  if (flavor !== 'retail') return undefined;
  const slug = value ? realmSlug(value) : '';
  return slug || undefined;
}

export const GUILD_REALM: string | undefined = guildRealmFrom(
  GAME_FLAVOR,
  process.env.BLIZZARD_GUILD_REALM,
);
