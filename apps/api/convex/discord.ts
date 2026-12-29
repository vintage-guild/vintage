// Discord interactions, run inside Convex (#10). The gateway verifies Discord's signature and
// forwards component and modal interactions, `/vintage poll`, `/vintage event`, and the rest of
// FORWARDED_GROUPS to the HTTP route in http.ts, which calls `interaction` here. The flows live in
// src/discord-*.ts. Help goes first: `/vintage poll help` would otherwise reach the poll flow.
// Autocomplete (`/vintage character` spec and name, #149; the raid in `/vintage event check-export`)
// runs in `autocomplete`, a query: indexed reads, no writes, so it answers well inside Discord's
// 3 seconds.

import { TENTATIVE_ANSWER_RULE } from '@vintage/coordinator/contract';
import type { Interaction } from '@vintage/discord-kit';
import type { Caller, CommandResult } from '@vintage/guild-kit';
import type { Character, Member } from '@vintage/identity/contract';
import { resolveGuildClock, type Signup, type SignupGuess } from '@vintage/raids/contract';
import { v } from 'convex/values';
import { brand } from '../src/brand';
import { handleAbsenceAutocomplete, handleAbsenceInteraction } from '../src/discord-absences';
import { handleAgentInteraction } from '../src/discord-agent';
import { handleApplicationInteraction } from '../src/discord-applications';
import { handleCharacterAutocomplete, handleCharacterInteraction } from '../src/discord-characters';
import { handleEventFormInteraction } from '../src/discord-event-form';
import { handleEventAutocomplete, handleEventInteraction } from '../src/discord-events';
import { handleHelpInteraction } from '../src/discord-help';
import { handleLeadsInteraction } from '../src/discord-leads';
import { handlePickNightFormInteraction } from '../src/discord-pick-night-form';
import { handlePollInteraction } from '../src/discord-polls';
import {
  handleRecipeFinderAutocomplete,
  handleRecipeFinderInteraction,
} from '../src/discord-recipes';
import { handleRosterInteraction } from '../src/discord-roster';
import { handleScheduleAutocomplete, handleScheduleInteraction } from '../src/discord-schedules';
import { handleSignupInteraction } from '../src/discord-signups';
import { handleTentativeInteraction } from '../src/discord-tentative';
import { handleWeekInteraction, type WeekPorts } from '../src/discord-week';
import { internal } from './_generated/api';
import { internalMutation, internalQuery, type MutationCtx } from './_generated/server';
import { askAs, GUILD_ID, runCommandAs, runSystemCommand } from './commands';
import { REFRESH_DELAY_MS } from './pollPosts';
import {
  agentStore,
  catalogStore,
  coordinatorScheduler,
  coordinatorStore,
  identityStore,
  raidsStore,
  rosterStore,
  scheduleCoalescedTick,
} from './stores';

/**
 * Read-only lookups: `/vintage roster audit` (private), `/vintage recipe-finder` (public), and
 * the week post's My signups button (`raid-list` as the clicker, private).
 */
async function lookupReply(
  ctx: MutationCtx,
  incoming: Interaction,
  memberByDiscordId: (discordId: string) => Promise<Member | null>,
) {
  const discordGuildId = process.env.DISCORD_GUILD_ID;
  const run: WeekPorts['run'] = (caller, name, input) => runCommandAs(ctx, caller, name, input);
  const roster = await handleRosterInteraction(incoming, {
    discordGuildId,
    guildId: GUILD_ID,
    memberByDiscordId,
    run,
  });
  if (roster) return roster;
  const recipes = await handleRecipeFinderInteraction(incoming, {
    discordGuildId,
    guildId: GUILD_ID,
    memberByDiscordId,
    run,
  });
  return (
    recipes ??
    handleWeekInteraction(incoming, {
      discordGuildId,
      guildId: GUILD_ID,
      memberByDiscordId,
      run,
      actions: (eventIds) => coordinatorStore(ctx).listActions(GUILD_ID, { eventIds }),
      links: {
        discordGuildId: discordGuildId ?? null,
        siteUrl: process.env.VINTAGE_SITE_URL ?? null,
      },
      now: () => Date.now(),
    })
  );
}

async function tentativeReply(
  ctx: MutationCtx,
  incoming: Interaction,
  discordGuildId: string | undefined,
  memberByDiscordId: (discordId: string) => Promise<Member | null>,
  raids: ReturnType<typeof raidsStore>,
) {
  return handleTentativeInteraction(incoming, {
    discordGuildId,
    guildId: GUILD_ID,
    memberByDiscordId,
    event: (eventId) => raids.getEvent(GUILD_ID, eventId),
    signup: (eventId, memberId) => raids.getSignupByMember(GUILD_ID, eventId, memberId),
    signupSet: (caller: Caller, input) =>
      runCommandAs(ctx, caller, 'signup-set', input) as Promise<CommandResult<Signup>>,
    afterChange: () => coordinatorScheduler(ctx).runTickNow(GUILD_ID),
    logAnswer: async (eventId, memberId, detail) => {
      const at = Date.now();
      const claim = await coordinatorStore(ctx).claimAction(
        { guildId: GUILD_ID, eventId, rule: TENTATIVE_ANSWER_RULE, target: memberId },
        at,
        0,
      );
      if (claim)
        await coordinatorStore(ctx).completeAction(
          GUILD_ID,
          claim.action.id,
          { status: 'sent', detail },
          at,
        );
    },
  });
}

export const interaction = internalMutation({
  args: { interaction: v.any() },
  handler: async (ctx, args) => {
    const incoming = args.interaction as Interaction;
    const discordGuildId = process.env.DISCORD_GUILD_ID;
    const people = identityStore(ctx);
    const memberByDiscordId = (discordId: string) =>
      people.getMemberByDiscordId(GUILD_ID, discordId);

    const helpOrAgent =
      (await handleHelpInteraction(incoming, {
        discordGuildId,
        guildId: GUILD_ID,
        memberByDiscordId,
        run: (caller, name, input) => runCommandAs(ctx, caller, name, input),
      })) ??
      (await handleAgentInteraction(incoming, {
        discordGuildId,
        guildId: GUILD_ID,
        memberByDiscordId,
        agent: agentStore(ctx),
        refresh: async (runId, delivery) => {
          // Allow Discord to acknowledge the deferred component update first.
          await ctx.scheduler.runAfter(1000, internal.agent.refreshReply, { runId, delivery });
        },
        ask: (caller, input, delivery) => askAs(ctx, caller, input, delivery),
        run: (caller, name, input) => runCommandAs(ctx, caller, name, input),
      }));
    const helpAgentOrApplication =
      helpOrAgent ??
      (await handleApplicationInteraction(incoming, {
        discordGuildId,
        guildId: GUILD_ID,
        siteUrl: process.env.VINTAGE_SITE_URL ?? null,
        memberByDiscordId,
        run: (caller, name, input, confirmToken) =>
          runCommandAs(ctx, caller, name, input, confirmToken),
      }));
    if (helpAgentOrApplication) return helpAgentOrApplication;

    const character = await handleCharacterInteraction(incoming, {
      discordGuildId,
      guildId: GUILD_ID,
      memberByDiscordId,
      run: (caller, name, input, confirmToken) =>
        runCommandAs(ctx, caller, name, input, confirmToken),
    });
    if (character) return character;

    // Read-only private replies: the roster audit, and the week post's My signups.
    const lookup = await lookupReply(ctx, incoming, memberByDiscordId);
    if (lookup) return lookup;

    const raids = raidsStore(ctx);
    const absence = await handleAbsenceInteraction(incoming, {
      discordGuildId,
      guildId: GUILD_ID,
      memberByDiscordId,
      absences: (memberId) => raids.listAbsences(GUILD_ID, { memberId, activeOnly: true }),
      characters: (memberId) => people.listCharacters(GUILD_ID, { memberId }),
      signup: (eventId, memberId) => raids.getSignupByMember(GUILD_ID, eventId, memberId),
      run: (caller, name, input) => runCommandAs(ctx, caller, name, input),
      afterChange: () => scheduleCoalescedTick(ctx, GUILD_ID),
      now: () => Date.now(),
    });
    if (absence) return absence;

    const leads = await handleLeadsInteraction(incoming, {
      discordGuildId,
      guildId: GUILD_ID,
      memberByDiscordId,
      event: (eventId) => raids.getEvent(GUILD_ID, eventId),
      run: (caller, name, input) => runCommandAs(ctx, caller, name, input),
      afterChange: () => scheduleCoalescedTick(ctx, GUILD_ID),
    });

    if (leads) return leads;

    // The tentative-check DM's buttons; clicked in a DM, so they carry no guild id.
    const tentative = await tentativeReply(ctx, incoming, discordGuildId, memberByDiscordId, raids);
    if (tentative) return tentative;

    const signup = await handleSignupInteraction(incoming, {
      discordGuildId,
      guildId: GUILD_ID,
      memberByDiscordId,
      characters: (memberId) => people.listCharacters(GUILD_ID, { memberId }),
      event: (eventId) => raids.getEvent(GUILD_ID, eventId),
      signup: (eventId, memberId) => raids.getSignupByMember(GUILD_ID, eventId, memberId),
      signups: (eventId) => raids.listSignups(GUILD_ID, eventId),
      // The registry's results are untyped at this boundary; signup-suggest returns a guess or
      // null, signup-set a Signup.
      signupSuggest: (caller: Caller, input) =>
        runCommandAs(ctx, caller, 'signup-suggest', input) as Promise<
          CommandResult<SignupGuess | null>
        >,
      signupSet: (caller: Caller, input) =>
        runCommandAs(ctx, caller, 'signup-set', input) as Promise<CommandResult<Signup>>,
      characterAdd: (caller: Caller, input) =>
        runCommandAs(ctx, caller, 'character-add', input) as Promise<CommandResult<Character>>,
      absences: (memberId) => raids.listAbsences(GUILD_ID, { memberId, activeOnly: true }),
      attendance: async () => (await coordinatorStore(ctx).getConfig(GUILD_ID)).attendance,
      rosterContext: async () => ({
        members: await people.listMembers(GUILD_ID),
        absences: await raids.listAbsences(GUILD_ID, { activeOnly: true }),
      }),
      syncMember: async (input) => {
        const res = (await runSystemCommand(ctx, 'member-sync', input)) as CommandResult<Member>;
        return res.success ? (res.data ?? null) : null;
      },
      afterChange: () => coordinatorScheduler(ctx).runTickNow(GUILD_ID),
    });
    if (signup) return signup;

    const eventPorts = {
      discordGuildId,
      guildId: GUILD_ID,
      memberByDiscordId,
      run: (caller: Caller, name: string, input: unknown, confirmToken?: string) =>
        runCommandAs(ctx, caller, name, input, confirmToken),
      afterChange: () => coordinatorScheduler(ctx).runTickNow(GUILD_ID),
      now: () => Date.now(),
    };
    // The New event and Pick-night forms first: they take bare `/vintage event create` and
    // `/vintage event pick-night` and their own clicks.
    const form = await handleEventFormInteraction(incoming, eventPorts);
    if (form) return form;
    const pickNightForm = await handlePickNightFormInteraction(incoming, eventPorts);
    if (pickNightForm) return pickNightForm;
    const event = await handleEventInteraction(incoming, eventPorts);
    if (event) return event;
    const schedule = await handleScheduleInteraction(incoming, eventPorts);
    if (schedule) return schedule;

    const poll = await handlePollInteraction(incoming, {
      discordGuildId,
      guildId: GUILD_ID,
      memberByDiscordId,
      run: (caller, name, input, confirmToken) =>
        runCommandAs(ctx, caller, name, input, confirmToken),
      post: async (pollId, channelId) => {
        await ctx.scheduler.runAfter(0, internal.pollPosts.post, { pollId, channelId });
      },
      refresh: async (pollId) => {
        await ctx.scheduler.runAfter(REFRESH_DELAY_MS, internal.pollPosts.refresh, { pollId });
      },
      now: () => Date.now(),
    });
    return poll ?? null;
  },
});

/**
 * Autocomplete for `/vintage character` (spec, name) and `/vintage event check-export` (the raid):
 * suggestions only, so a query (no command runs).
 */
export const autocomplete = internalQuery({
  args: { interaction: v.any() },
  handler: async (ctx, args) => {
    const incoming = args.interaction as Interaction;
    const people = identityStore(ctx);
    const memberByDiscordId = (discordId: string) =>
      people.getMemberByDiscordId(GUILD_ID, discordId);
    const discordGuildId = process.env.DISCORD_GUILD_ID;
    const character = await handleCharacterAutocomplete(incoming, {
      discordGuildId,
      guildId: GUILD_ID,
      memberByDiscordId,
      characters: (memberId) => people.listCharacters(GUILD_ID, { memberId }),
    });
    if (character) return character;
    const catalog = catalogStore(ctx);
    const roster = rosterStore(ctx);
    const recipes = await handleRecipeFinderAutocomplete(incoming, {
      discordGuildId,
      guildId: GUILD_ID,
      memberByDiscordId,
      catalog: () => catalog.listCatalog(GUILD_ID),
      rosterRecipes: () => roster.listRecipes(GUILD_ID),
    });
    if (recipes) return recipes;
    const raids = raidsStore(ctx);
    const absence = await handleAbsenceAutocomplete(incoming, {
      discordGuildId,
      memberByDiscordId,
      absences: (memberId) => raids.listAbsences(GUILD_ID, { memberId, activeOnly: true }),
    });
    if (absence) return absence;
    const schedule = await handleScheduleAutocomplete(incoming, {
      discordGuildId,
      guildId: GUILD_ID,
      memberByDiscordId,
      schedules: () => raids.listSchedules(GUILD_ID),
    });
    if (schedule) return schedule;
    return handleEventAutocomplete(incoming, {
      discordGuildId,
      guildId: GUILD_ID,
      memberByDiscordId,
      events: (window) => raids.listEvents(GUILD_ID, window),
      timeZone: async () => {
        return resolveGuildClock(await raids.listSchedules(GUILD_ID), brand().defaultTimeZone).zone;
      },
      now: () => Date.now(),
    });
  },
});
