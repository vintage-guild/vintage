// The game this deployment plays (`VINTAGE_GAME_FLAVOR`: forever, the default, or retail). One
// deployment is one guild in one game, like `VINTAGE_GUILD_ID`. Modules never read env: commands
// get it as `deps.gameFlavor`, the coordinator tick as `ports.gameFlavor`, and a retail guild's
// home realm as `deps.guildRealm`.
import { type GameFlavor, parseGameFlavor, realmSlug } from '@vintage/wow-data';

/**
 * Read at call time, like the brand (src/brand.ts). An unknown value throws, naming the variable,
 * from whatever needed the flavor, never while a module loads: a typo set on a live deployment
 * (`npx convex env set`, no redeploy) fails what needs the game (commands, the tick, syncs), while
 * every module still loads, so the HTTP routes, sign-in and ops alerts keep running.
 */
export function gameFlavor(): GameFlavor {
  try {
    return parseGameFlavor(process.env.VINTAGE_GAME_FLAVOR);
  } catch (error) {
    throw new Error(`VINTAGE_GAME_FLAVOR: ${(error as Error).message}`);
  }
}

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

/** This deployment's home realm (`guildRealmFrom` over the env), read at call time. */
export const guildRealm = (): string | undefined =>
  guildRealmFrom(gameFlavor(), process.env.BLIZZARD_GUILD_REALM);
