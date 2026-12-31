// The Convex surface of the command registry. The website calls `read` (live queries) and
// `run` (mutations); /mcp, Discord, and the agent go through the same registry (PLAN §3.3).
import type { AgentDelivery } from '@vintage/agent/contract';
import {
  type Caller,
  type CommandResult,
  createGuildRegistry,
  systemCaller,
} from '@vintage/guild-kit';
import type { GuildRank, Member, RoleRankMap } from '@vintage/identity/contract';
import { type Infer, v } from 'convex/values';
import { hasAdminAccess } from '../src/admin-access';
import { brand } from '../src/brand';
import { gameFlavor, guildRealm } from '../src/game-flavor';
import { onboardAfterSync } from '../src/onboarding';
import { refuseMutationInRead } from '../src/read-only';
import { commands, type VintageDeps } from '../src/registry';
import { discordIdOf, webCaller } from '../src/web-caller';
import { internal } from './_generated/api';
import { internalMutation, type MutationCtx, mutation, query } from './_generated/server';
import {
  agentDeps,
  applicationsDeps,
  armoryDeps,
  coordinatorDeps,
  identityDeps,
  identityStore,
  insightsDeps,
  logsDeps,
  lootDeps,
  pollsDeps,
  progressDeps,
  raidsDeps,
  scheduleCoalescedTick,
  siteDeps,
  wishlistDeps,
} from './stores';

/** Mutations that affect raid cards, party drafts, summaries, or `#leads` change alerts (coalesced ~12s). */
const TICK_TRIGGERS = new Set([
  'signup-set',
  'roster-move',
  'roster-spec',
  'roster-bench',
  'roster-remove',
  'roster-restore',
  'roster-approve',
  'roster-draft',
  'raid-create',
  'raid-update',
  'raid-cancel',
  'raid-export-record',
  'schedule-materialize',
  'absence-add',
  'absence-weekly-set',
  'absence-remove',
]);

/** Single-guild deployment for now; every record still carries guildId (PLAN §3.11). */
export const GUILD_ID = process.env.VINTAGE_GUILD_ID ?? 'vintage';

export function registry() {
  const confirmSecret = process.env.VINTAGE_CONFIRM_SECRET;
  if (!confirmSecret) throw new Error('Set VINTAGE_CONFIRM_SECRET in the Convex environment');
  return createGuildRegistry<VintageDeps>({ commands, confirmSecret, brand: brand() });
}

type Ctx = Parameters<typeof identityStore>[0];

/** `options.agentDelivery`: where agent-ask delivers the answer (a Discord interaction). */
export const deps = (ctx: Ctx, options: { agentDelivery?: AgentDelivery } = {}): VintageDeps => ({
  ...identityDeps(ctx),
  ...raidsDeps(ctx, (caller, name, input) => runAs(ctx, caller, { name, input })),
  ...coordinatorDeps(ctx, (caller, name, input) => runAs(ctx, caller, { name, input })),
  ...pollsDeps(ctx),
  ...progressDeps(ctx),
  ...siteDeps(ctx),
  ...agentDeps(
    ctx,
    (caller, name, input, confirmToken) =>
      runAs(ctx, caller, { name, input, ...(confirmToken ? { confirmToken } : {}) }),
    options.agentDelivery,
  ),
  ...applicationsDeps(ctx),
  ...insightsDeps(ctx),
  ...lootDeps(ctx),
  ...logsDeps(ctx),
  ...armoryDeps(ctx, (caller, name, input) => runAs(ctx, caller, { name, input })),
  ...wishlistDeps(ctx),
  gameFlavor: gameFlavor(),
  ...(guildRealm() ? { guildRealm: guildRealm() } : {}),
});

/** The website caller: the signed-in member from the token's Discord id (convex/auth.ts), else public. */
async function resolveCaller(ctx: Ctx): Promise<Caller> {
  const identity = await ctx.auth.getUserIdentity();
  return webCaller(GUILD_ID, discordIdOf(identity), (discordId) =>
    identityStore(ctx).getMemberByDiscordId(GUILD_ID, discordId),
  );
}

const requestArgs = {
  name: v.string(),
  input: v.any(),
  confirmToken: v.optional(v.string()),
};

/** Convex values can't hold `undefined`; CommandResult is JSON-shaped, so round-trip it. */
const toConvex = <T>(value: T): T => JSON.parse(JSON.stringify(value));

/** Read-only commands, as a reactive query. */
export const read = query({
  args: requestArgs,
  handler: async (ctx, { name, input }) => {
    const reg = registry();
    const caller = await resolveCaller(ctx);
    const refusal = refuseMutationInRead(reg, caller, name);
    if (refusal) return toConvex(refusal);
    // A mutation the caller may not run gets COMMAND_NOT_FOUND here, before any handler runs.
    return toConvex(await reg.execute({ name, input, caller }, deps(ctx)));
  },
});

type RunArgs = Infer<typeof requestArgsValidator>;
const requestArgsValidator = v.object(requestArgs);

interface CommandRuntime {
  reg: ReturnType<typeof registry>;
  deps: VintageDeps;
}

/**
 * Cache `getRoleRankMap` per guild for a sync batch (#588). One Convex mutation is one
 * transaction, and nothing in a sync batch writes `roleRanks`, so one read serves the batch.
 */
function withCachedRoleRankMap(base: VintageDeps): VintageDeps {
  const cache = new Map<string, RoleRankMap>();
  return {
    ...base,
    identity: {
      ...base.identity,
      getRoleRankMap: async (guildId) => {
        const cached = cache.get(guildId);
        if (cached) return { ...cached };
        const map = await base.identity.getRoleRankMap(guildId);
        cache.set(guildId, map);
        return { ...map };
      },
    },
  };
}

export interface PollSweepResult {
  opened: string[];
  closed: string[];
  surveysOpened: string[];
  surveysClosed: string[];
}

async function schedulePostRefresh(
  ctx: MutationCtx,
  surface: Caller['surface'],
  name: string,
  input: object,
  data: unknown,
) {
  // Manual sweeps and the cron both run this command. Only the cron adds hourly reconciliation.
  if (name === 'poll-sweep') {
    const { opened, closed, surveysOpened, surveysClosed } = data as PollSweepResult;
    for (const pollId of [...opened, ...closed]) {
      await ctx.scheduler.runAfter(0, internal.pollPosts.refresh, { pollId });
    }
    for (const surveyId of [...surveysOpened, ...surveysClosed]) {
      await ctx.scheduler.runAfter(0, internal.pollPosts.refreshSurvey, { surveyId });
    }
    return;
  }
  // Discord buttons already request an edit after voting or taking a vote back.
  const voteChanged =
    surface !== 'discord' &&
    (name === 'vote-cast' ||
      (name === 'vote-retract' && (data as { retracted: boolean }).retracted));
  if (
    (voteChanged ||
      name === 'poll-update' ||
      name === 'poll-open' ||
      name === 'poll-close' ||
      name === 'poll-cancel') &&
    'pollId' in input &&
    typeof input.pollId === 'string'
  ) {
    await ctx.scheduler.runAfter(3000, internal.pollPosts.refresh, { pollId: input.pollId });
  }
  if (
    (name === 'response-set' || name === 'survey-open' || name === 'survey-close') &&
    'surveyId' in input &&
    typeof input.surveyId === 'string'
  ) {
    await ctx.scheduler.runAfter(3000, internal.pollPosts.refreshSurvey, {
      surveyId: input.surveyId,
    });
  }
}

async function runAs(
  ctx: Ctx,
  caller: Caller,
  { name, input, confirmToken }: RunArgs,
  runtime?: CommandRuntime,
) {
  const request = confirmToken ? { name, input, caller, confirmToken } : { name, input, caller };
  const reg = runtime?.reg ?? registry();
  const resolvedDeps = runtime?.deps ?? deps(ctx);
  const result = await reg.execute(request, resolvedDeps);
  const isPreview =
    result.success &&
    typeof result.data === 'object' &&
    result.data !== null &&
    'confirmToken' in result.data;
  if (result.success && !isPreview && TICK_TRIGGERS.has(name) && 'runMutation' in ctx) {
    await scheduleCoalescedTick(ctx, caller.guildId);
  }
  if (result.success && !isPreview && 'runMutation' in ctx && input && typeof input === 'object') {
    await schedulePostRefresh(ctx, caller.surface, name, input, result.data);
  }
  return toConvex(result);
}

/** Any command, including mutations and the dryRun → confirm flow. */
export const run = mutation({
  args: requestArgs,
  handler: async (ctx, args) => runAs(ctx, await resolveCaller(ctx), args),
});

/**
 * Run a command as a resolved caller from server code (Discord interactions). Pass the token a
 * destructive command's preview returned to run it for real.
 */
export const runCommandAs = (
  ctx: Ctx,
  caller: Caller,
  name: string,
  input: unknown,
  confirmToken?: string,
) => runAs(ctx, caller, { name, input, ...(confirmToken ? { confirmToken } : {}) });

/** agent-ask as a resolved caller, delivering the answer to the interaction that asked (#18). */
export const askAs = async (
  ctx: Ctx,
  caller: Caller,
  input: { question: string; thread?: string },
  agentDelivery: AgentDelivery,
): Promise<CommandResult<unknown>> =>
  toConvex(
    await registry().execute({ name: 'agent-ask', input, caller }, deps(ctx, { agentDelivery })),
  );

/** Run a command as the system caller from server code (the coordinator tick, crons). */
export const runSystemCommand = (ctx: Ctx, name: string, input: unknown) =>
  runAs(ctx, systemCaller(GUILD_ID), { name, input });

/**
 * Operator entry point: any command as the system caller (officer tier), with the same
 * preview → confirm flow for destructive commands. Internal, so only someone with deployment
 * admin access can call it. Bootstraps the first role map before anyone is an officer:
 *   npx convex run commands:runAsSystem '{"name":"guild-roles-set","input":{"roles":{…}}}'
 * then again with the returned confirmToken.
 */
export const runAsSystem = internalMutation({
  args: requestArgs,
  handler: async (ctx, args) => runAs(ctx, systemCaller(GUILD_ID), args),
});

const memberSyncInput = v.object({
  discordId: v.string(),
  displayName: v.string(),
  inServer: v.boolean(),
  roleIds: v.array(v.string()),
});

export type MemberSyncResult = CommandResult<{ member: Member; previousRank: GuildRank | null }>;

/** member-sync, then onboarding if it promoted an accepted applicant (src/onboarding.ts). */
export async function runMemberSync(
  ctx: Ctx,
  input: Infer<typeof memberSyncInput>,
  runtime: CommandRuntime = { reg: registry(), deps: deps(ctx) },
  caller: Caller = systemCaller(GUILD_ID),
): Promise<MemberSyncResult> {
  const adminAccess = hasAdminAccess(input, process.env);
  const result = (await runtime.reg.execute(
    {
      name: 'member-sync',
      input: adminAccess ? { ...input, adminAccess: true } : input,
      caller,
    },
    runtime.deps,
  )) as MemberSyncResult;
  // Onboarding must never stop rank sync: a throw here would roll back the whole batch.
  try {
    await onboardAfterSync(result, (name, onboardInput) =>
      runAs(ctx, caller, { name, input: onboardInput }, runtime),
    );
  } catch (err) {
    console.error(`member-sync ${input.discordId}: onboarding failed: ${String(err)}`);
  }
  return result;
}

/** System entry point for sign-in and the role-sync cron: runs `member-sync` as the system caller. */
export const syncMember = internalMutation({
  args: memberSyncInput.fields,
  handler: async (ctx, input) => toConvex(await runMemberSync(ctx, input)),
});

/** A batch of `member-sync` calls in one transaction, for the role-sync cron (roleSync.ts). */
export const syncMembers = internalMutation({
  args: { members: v.array(memberSyncInput) },
  handler: async (ctx, { members }) => {
    if (members.length === 0) return { synced: 0, failed: [] };
    const runtime: CommandRuntime = {
      reg: registry(),
      deps: withCachedRoleRankMap(deps(ctx)),
    };
    const caller = systemCaller(GUILD_ID);
    const failed: { discordId: string; code: string }[] = [];
    for (const input of members) {
      const result = await runMemberSync(ctx, input, runtime, caller);
      if (!result.success) {
        failed.push({ discordId: input.discordId, code: result.error?.code ?? 'UNKNOWN' });
      }
    }
    return { synced: members.length - failed.length, failed };
  },
});
