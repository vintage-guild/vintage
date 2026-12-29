import { highestTier, type Tier } from '@vintage/guild-kit';
import { GUILD_RANKS, type GuildRank, RANK_TIER, type RoleRankMap } from '../contract';

const mappedRanks = (inServer: boolean, roleIds: readonly string[], map: RoleRankMap) =>
  inServer ? roleIds.flatMap((id) => (Object.hasOwn(map, id) ? [map[id] as GuildRank] : [])) : [];

/**
 * A member's guild rank from their Discord roles: the highest-ranked mapped role wins, except
 * that OnO raider wins over every rank above it. An officer who raids One Night Only holds both
 * roles: signups, reminders, and seating read them as OnO, and `resolveTier` keeps their
 * permissions. Not in the Discord server, or no rank role at all, means no rank (PLAN §3.4).
 */
export function resolveRank(
  inServer: boolean,
  roleIds: readonly string[],
  map: RoleRankMap,
): GuildRank | null {
  const ranks = mappedRanks(inServer, roleIds, map);
  if (ranks.length === 0) return null;
  if (ranks.includes('ono-raider')) return 'ono-raider';
  return ranks.reduce((best, r) => (GUILD_RANKS.indexOf(r) < GUILD_RANKS.indexOf(best) ? r : best));
}

/** The permission tier from a member's Discord roles: the highest any of their ranks grants. */
export function resolveTier(inServer: boolean, roleIds: readonly string[], map: RoleRankMap): Tier {
  return highestTier(mappedRanks(inServer, roleIds, map).map(tierForRank));
}

/** The permission tier for a rank. No rank (unranked or not in the server) is `public`. */
export function tierForRank(rank: GuildRank | null): Tier {
  return rank ? RANK_TIER[rank] : 'public';
}
