import { error, success, tierAllows } from '@vintage/guild-kit';
import { isTimeZone } from '@vintage/guild-kit/zoned';
import { z } from 'zod';
import { GUILD_RANKS } from '../contract';
import { resolveRank, resolveTier } from '../domain/rank';
import { command } from '../store';

export const notSignedIn = () =>
  error('NOT_SIGNED_IN', 'Sign in with Discord to see your member profile', {
    suggestion: 'Sign in on the website, or connect your agent through /mcp with OAuth',
    retryable: false,
  });

export const memberMe = command({
  name: 'member-me',
  description: 'Your member profile: guild rank, tier, Discord roles, preferences, and characters.',
  tier: 'member',
  input: z.object({}),
  handler: async (_input, { caller, guildId, deps }) => {
    if (!caller.memberId) return notSignedIn();
    const member = await deps.identity.getMember(guildId, caller.memberId);
    if (!member) return notSignedIn();
    const characters = await deps.identity.listCharacters(guildId, { memberId: member.id });
    return success({ member, characters });
  },
});

export const memberList = command({
  name: 'member-list',
  description:
    'Guild members with their rank, tier, main character, when they got that rank (null when it ' +
    'changed before that was recorded), and when Discord last synced them. Discord-only ' +
    'friends are not listed.',
  tier: 'recruit',
  input: z.object({ rank: z.enum(GUILD_RANKS).exclude(['friend']).optional() }),
  handler: async ({ rank }, { guildId, deps }) => {
    const [members, characters] = await Promise.all([
      deps.identity.listMembers(guildId),
      deps.identity.listCharacters(guildId),
    ]);
    const mains = new Map(characters.filter((c) => c.isMain).map((c) => [c.memberId, c]));
    const rows = members
      .filter((m) => tierAllows(m.tier, 'member') && (!rank || m.rank === rank))
      .sort((a, b) => a.displayName.localeCompare(b.displayName))
      .map((m) => ({
        id: m.id,
        displayName: m.displayName,
        rank: m.rank,
        tier: m.tier,
        main: mains.get(m.id) ?? null,
        rankSince: m.rankSince,
        syncedAt: m.syncedAt,
      }));
    return success(rows, { reasoning: `${rows.length} member(s)` });
  },
});

/**
 * Upsert a member from Discord data. The host calls it at sign-in and from the role-sync cron,
 * with roles it read from Discord itself. System-only: the role ids are trusted input, so an
 * officer (or a stolen officer session) must not be able to hand in any Discord id with any roles.
 */
/** A member synced this recently is current: `member-refresh` doesn't ask Discord again. */
export const REFRESH_MIN_MS = 30_000;

export const memberRefresh = command({
  name: 'member-refresh',
  description:
    'Check your own Discord server membership again now, instead of waiting for the next sync ' +
    "(every 15 minutes): for someone who just joined the guild's Discord. Read the result a few " +
    'seconds later (application-check, member-me).',
  tier: 'public',
  mutation: true,
  input: z.object({}),
  handler: async (_input, { caller, guildId, deps, now }) => {
    if (!caller.discordId) {
      return error('DISCORD_REQUIRED', 'Sign in with Discord first', {
        suggestion: 'Sign in on the site with your Discord account',
        retryable: false,
      });
    }
    if (!deps.memberRefresh) {
      return error('NOT_AVAILABLE', 'Membership can’t be checked here', {
        suggestion: 'It updates on its own within 15 minutes',
        retryable: false,
      });
    }
    const member = await deps.identity.getMemberByDiscordId(guildId, caller.discordId);
    if (member && now() - member.syncedAt < REFRESH_MIN_MS) {
      return success({ status: 'current' as const, inServer: member.inServer });
    }
    await deps.memberRefresh.request(guildId, caller.discordId);
    return success(
      { status: 'checking' as const },
      { reasoning: 'Asked Discord; read it again in a few seconds' },
    );
  },
});

export const memberSyncRequest = command({
  name: 'member-sync-request',
  description:
    'Ask for a full Discord role sync now instead of waiting for the 15-minute schedule. ' +
    'Officer-only; refuses a second request while a sync is already in flight.',
  tier: 'officer',
  mutation: true,
  input: z.object({}),
  handler: async (_input, { guildId, deps, now }) => {
    if (!deps.roleSync) {
      return error('NOT_AVAILABLE', 'Role sync can’t be started here', {
        suggestion: 'Ranks sync on their own every 15 minutes',
        retryable: false,
      });
    }
    const result = await deps.roleSync.request(guildId, now());
    if (result === 'pending') {
      return error('SYNC_ALREADY_PENDING', 'A Discord role sync is already running', {
        suggestion: 'Wait a few seconds for it to finish, then read member-list again',
        retryable: true,
      });
    }
    return success(
      { status: 'scheduled' as const },
      { reasoning: 'Scheduled a Discord role sync; ranks catch up in a few seconds' },
    );
  },
});

export const memberSync = command({
  name: 'member-sync',
  description:
    "Sync one member's guild rank and tier from their Discord server membership and roles. " +
    'System only: runs at sign-in and from the role-sync cron. adminAccess grants officer tier ' +
    'while keeping the member’s real Discord guild rank (from deployment config, never a user).',
  tier: 'officer',
  mutation: true,
  systemOnly: true,
  input: z.object({
    discordId: z.string().min(1),
    displayName: z.string().min(1),
    /** Whether they're in the guild's Discord server at all. */
    inServer: z.boolean(),
    roleIds: z.array(z.string()),
    /** Deployment-configured admin/developer access: officer tier without changing guild rank. */
    adminAccess: z.boolean().optional(),
  }),
  handler: async (input, { guildId, deps, now }) => {
    const map = await deps.identity.getRoleRankMap(guildId);
    const rank = resolveRank(input.inServer, input.roleIds, map);
    const tier =
      input.inServer && input.adminAccess
        ? 'officer'
        : resolveTier(input.inServer, input.roleIds, map);
    const before = await deps.identity.getMemberByDiscordId(guildId, input.discordId);
    const at = now();
    const previousRank = before ? before.rank : null;
    // A new member's rank counts from this sync; an unchanged one keeps its date (or its null).
    const rankSince = !before || previousRank !== rank ? at : before.rankSince;
    const member = await deps.identity.upsertMember({
      guildId,
      discordId: input.discordId,
      displayName: input.displayName,
      roleIds: input.roleIds,
      inServer: input.inServer,
      rank,
      tier,
      syncedAt: at,
      rankSince,
    });
    const changed = !before || previousRank !== rank || before.tier !== tier;
    const label = rank ? `${rank} (${tier})` : `no guild rank (${tier})`;
    return success(
      { member, previousRank },
      { reasoning: changed ? `Now ${label}` : `Unchanged: ${label}` },
    );
  },
});

export const memberPrefsSet = command({
  name: 'member-prefs-set',
  description:
    'Update your preferences: DM opt-out and timezone. Your main (character-update isMain) is your default character.',
  tier: 'member',
  mutation: true,
  input: z.object({
    dmOptOut: z.boolean().optional(),
    timezone: z
      .string()
      .trim()
      .refine((zone) => zone === '' || isTimeZone(zone), {
        message: 'Use an IANA time zone, e.g. "America/Chicago"',
      })
      .optional(),
  }),
  handler: async (patch, { caller, guildId, deps }) => {
    if (!caller.memberId) return notSignedIn();
    const member = await deps.identity.getMember(guildId, caller.memberId);
    if (!member) return notSignedIn();
    const prefs = { ...member.prefs };
    if (patch.dmOptOut !== undefined) prefs.dmOptOut = patch.dmOptOut;
    if (patch.timezone === '') delete prefs.timezone;
    else if (patch.timezone !== undefined) prefs.timezone = patch.timezone;
    const updated = await deps.identity.setPrefs(guildId, member.id, prefs);
    return success(updated.prefs);
  },
});
