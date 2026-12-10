// An in-memory Vintage for JTBD scenarios: every module's memory store, the real command registry,
// the real coordinator tick, and a fake Discord that records what the bot sends. Callers are
// resolved from synced members the way commands.ts does it, so tiers come from Discord roles.
import { recordToolCall, renderAgentReply } from '@vintage/agent/commands';
import { type AgentDelivery, isAgentCommand, toConfirmationView } from '@vintage/agent/contract';
import { createMemoryAgentStore } from '@vintage/agent/testing';
import { createRegistryTools } from '@vintage/agent-runtime';
import { renderOnboardingDm } from '@vintage/applications/commands';
import { createMemoryApplicationsStore } from '@vintage/applications/testing';
import { type ArmoryClient, fetchArmory } from '@vintage/armory/commands';
import {
  createMemoryArmoryStore,
  createMemoryBattleNetAuth,
  createMemoryBattleNetStore,
  createMemoryCatalogStore,
  createMemoryRosterStore,
} from '@vintage/armory/testing';
import { runTick } from '@vintage/coordinator/commands';
import { TENTATIVE_ANSWER_RULE } from '@vintage/coordinator/contract';
import {
  createFakeDiscord,
  createMemoryCoordinatorStore,
  tickStore,
} from '@vintage/coordinator/testing';
import type { DecisionsPort } from '@vintage/decisions';
import {
  type CommandInteractionOption,
  type Interaction,
  InteractionType,
  type LayoutComponent,
  layoutText,
  type MessageData,
} from '@vintage/discord-kit';
import type { Caller, CommandResult } from '@vintage/guild-kit';
import { systemCaller, toManifest } from '@vintage/guild-kit';
import type { Character } from '@vintage/identity/contract';
import { createMemoryIdentityDeps } from '@vintage/identity/testing';
import { createMemoryInsightsStore } from '@vintage/insights/testing';
import { createMemoryLootStore } from '@vintage/loot/testing';
import {
  buildPollCard,
  buildSurveyCard,
  renderPollPost,
  renderSurveyInvite,
  surveyRenderKey,
} from '@vintage/polls/commands';
import type { Poll, Survey } from '@vintage/polls/contract';
import {
  createMemoryPollsStore,
  createRecordingEventSink as createPollEventSink,
} from '@vintage/polls/testing';
import type { KillRecorded } from '@vintage/progress/contract';
import { createMemoryProgressStore } from '@vintage/progress/testing';
import type { Signup, SignupGuess } from '@vintage/raids/contract';
import { createMemoryRaidsStore, createRecordingEventSink } from '@vintage/raids/testing';
import { STARTER_RECRUITING } from '@vintage/site/contract';
import { createMemorySiteStore } from '@vintage/site/testing';
import { fixedClock, testRegistry } from '@vintage/testing';
import { createMemoryWishlistStore, createWishlistReader } from '@vintage/wishlist/testing';
import { handleAgentInteraction } from '../../src/discord-agent';
import { handleApplicationInteraction } from '../../src/discord-applications';
import {
  handleCharacterAutocomplete,
  handleCharacterInteraction,
} from '../../src/discord-characters';
import { handleEventFormInteraction } from '../../src/discord-event-form';
import {
  type EventPorts,
  handleEventAutocomplete,
  handleEventInteraction,
} from '../../src/discord-events';
import { handleHelpInteraction } from '../../src/discord-help';
import { handleManageInteraction } from '../../src/discord-manage';
import { handlePollInteraction } from '../../src/discord-polls';
import { handleScheduleAutocomplete, handleScheduleInteraction } from '../../src/discord-schedules';
import { handleSignupInteraction } from '../../src/discord-signups';
import { handleTentativeInteraction } from '../../src/discord-tentative';
import { handleWeekInteraction } from '../../src/discord-week';
import { createLootRaidReader } from '../../src/loot-raids';
import { callFor, toolsFor } from '../../src/mcp-gateway';
import { onboardAfterSync, onboardIfPromoted } from '../../src/onboarding';
import { commands, type VintageDeps } from '../../src/registry';
import { createTickSource } from '../../src/tick-source';

export const GUILD = 'guild-test';

/** Discord role ids for the test guild, mirroring the real rank roles. */
export const ROLES = {
  officer: '300000000000000001',
  raidLeader: '300000000000000002',
  raider: '300000000000000003',
  flexRaider: '300000000000000004',
  recruit: '300000000000000005',
  member: '300000000000000006',
  friend: '300000000000000007',
} as const;

/** The guild's Discord server id; interactions from elsewhere are refused. */
export const DISCORD_GUILD = '600000000000000001';
export const SIGNUP_CHANNEL = '400000000000000001';
export const OPS_CHANNEL = '400000000000000002';
export const POLL_CHANNEL = '400000000000000003';
export const LEADS_CHANNEL = '400000000000000004';
export const SITE_URL = 'https://vintageguild.gg';

export const HOUR = 60 * 60 * 1000;
export const DAY = 24 * HOUR;

export function createHost(start = Date.UTC(2026, 9, 26, 16)) {
  const clock = fixedClock(start); // Mon 26 Oct 2026, 12:00 New York
  const { identity } = createMemoryIdentityDeps(
    {
      [ROLES.officer]: 'officer',
      [ROLES.raidLeader]: 'raid-leader',
      [ROLES.raider]: 'raider',
      [ROLES.flexRaider]: 'flex-raider',
      [ROLES.recruit]: 'recruit',
      [ROLES.member]: 'member',
      [ROLES.friend]: 'friend',
    },
    GUILD,
  );
  const raids = createMemoryRaidsStore();
  const loot = createMemoryLootStore();
  const events = createRecordingEventSink();
  const coordinator = createMemoryCoordinatorStore();
  const polls = createMemoryPollsStore();
  const pollEvents = createPollEventSink();
  const tickSource = createTickSource({ raids, identity, coordinator, loot });
  const ticksRequested: string[] = [];
  const siteStore = createMemorySiteStore();
  /** Rewording for the weekly assessment; null keeps the facts (like a deployment with no key). */
  let wording: string | null = null;
  const applicationsStore = createMemoryApplicationsStore();
  /** Runs whose insights an officer sent (the DMs themselves need Discord). */
  const insightsSent: string[] = [];
  /** Application effects the commands scheduled (label and post, accept, onboard, reply, refresh). */
  const applicationEffects: { effect: string; id: string }[] = [];
  /** Retry times of the rolling-limit alerts officers would get (#145). */
  const applicationLimitAlerts: number[] = [];
  /** Discord ids member-refresh asked the bot to re-read (the sync itself is discordMember). */
  const memberRefreshes: string[] = [];
  /** Questions agent-ask queued, with where the answer goes (as the Convex action receives them). */
  const queued: { runId: string; delivery: AgentDelivery | undefined }[] = [];
  let pendingDelivery: AgentDelivery | undefined;
  /** Decisions for the tick's digest; null keeps notes raw, like a deployment without a key. */
  let decisions: DecisionsPort | null = null;
  const armoryStore = createMemoryArmoryStore();
  /** Link ids armory commands asked to fetch, waiting for armoryFetch. */
  const armoryQueue: string[] = [];
  const armoryRosterStore = createMemoryRosterStore();
  /** Guild ids the guild-roster sync was asked for. */
  const rosterSyncs: string[] = [];
  const wishlist = createMemoryWishlistStore();
  const deps: VintageDeps = {
    identity,
    memberRefresh: { request: async (_g, discordId) => void memberRefreshes.push(discordId) },
    raids,
    members: {
      getCharacter: (g, id) => identity.getCharacter(g, id),
      listCharacters: (g, memberId) => identity.listCharacters(g, { memberId }),
      getMember: (g, id) => identity.getMember(g, id),
    },
    events,
    raidLoot: loot,
    // Like apps/api raidsDeps: an export's kills go on the ledger through kill-record.
    raidProgress: {
      recordKill: async (caller, kill) =>
        (await registry.execute(
          { name: 'kill-record', input: kill, caller },
          deps,
        )) as CommandResult<KillRecorded>,
    },
    loot,
    lootRaids: createLootRaidReader({ raids, identity }),
    lootWishlist: createWishlistReader(wishlist),
    wishlist,
    wishlistCharacters: {
      getCharacter: async (g, id) => {
        const c = await identity.getCharacter(g, id);
        return c && { id: c.id, memberId: c.memberId, name: c.name };
      },
      listCharacters: async (g, filter) =>
        (await identity.listCharacters(g, filter)).map(({ id, memberId, name }) => ({
          id,
          memberId,
          name,
        })),
    },
    coordinator,
    tickSource,
    scheduler: {
      runTickNow: async (g) => void ticksRequested.push(g),
      sendTestDms: async () => {},
      sendReminderNow: async () => {},
    },
    polls,
    pollMembers: {
      getMember: (g, id) => identity.getMember(g, id),
      listMembers: (g) => identity.listMembers(g),
    },
    pollEvents,
    pollChannels: {
      getRestrictedChannels: async (g) => {
        const { opsChannelId, leadsChannelId } = await coordinator.getConfig(g);
        return { opsChannelId, leadsChannelId };
      },
    },
    coordinatorPolls: {
      // Like apps/api coordinatorPolls: poll-create as the leader, then the post goes up.
      create: async (caller, input, channelId) => {
        const result = (await registry.execute(
          {
            name: 'poll-create',
            input: { ...input, ...(channelId ? { channelId } : {}) },
            caller,
          },
          deps,
        )) as CommandResult<Poll>;
        if (result.success && channelId) await postPoll(result.data!.id, channelId);
        return result;
      },
      get: (g, id) => polls.getPoll(g, id),
    },
    progress: createMemoryProgressStore(),
    site: siteStore,
    insights: createMemoryInsightsStore(),
    characterOwners: {
      ownersOf: async (g, names) => {
        const owners = new Map<string, string>();
        for (const c of await identity.listCharacters(g)) {
          const name = names.find((n) => n.toLowerCase() === c.name.toLowerCase());
          if (name && !owners.has(name)) owners.set(name, c.memberId);
        }
        return owners;
      },
    },
    insightsEffects: { send: async (_g, runId) => void insightsSent.push(runId) },
    applications: applicationsStore,
    applicationEffects: {
      submitted: async (_g, id) => void applicationEffects.push({ effect: 'submitted', id }),
      // Like convex/applications.ts: onboard at once if they already hold the role.
      accepted: async (_g, id) => {
        applicationEffects.push({ effect: 'accepted', id });
        const app = await applicationsStore.get(GUILD, id);
        const member = app ? await identity.getMemberByDiscordId(GUILD, app.discordId) : null;
        await onboardIfPromoted(member, (name, input) => run(system, name, input));
      },
      // Like sendOnboarding: the guild's note, DMed through the (fake) bot.
      onboard: async (_g, id) => {
        applicationEffects.push({ effect: 'onboard', id });
        const app = await applicationsStore.get(GUILD, id);
        const config = await applicationsStore.getConfig(GUILD);
        if (app) await discord.dm(app.discordId, renderOnboardingDm(config.onboarding, SITE_URL));
      },
      replied: async (_g, id) => void applicationEffects.push({ effect: 'replied', id }),
      changed: async (_g, id) => void applicationEffects.push({ effect: 'changed', id }),
      limitReached: async (_g, retryAt) => void applicationLimitAlerts.push(retryAt),
    },
    applicationRoles: {
      recruitRoleId: async (g) =>
        Object.entries(await identity.getRoleRankMap(g)).find(([, r]) => r === 'recruit')?.[0] ??
        null,
    },
    applicationMembers: {
      inServer: async (g, discordId) =>
        (await identity.getMemberByDiscordId(g, discordId))?.inServer ?? false,
    },
    agent: createMemoryAgentStore(),
    // The turn itself needs OpenAI; agentUi.answer stands in for it (it calls the same tools).
    agentQueue: {
      enqueue: async (_g, runId) => {
        queued.push({ runId, delivery: pendingDelivery });
      },
    },
    agentRunner: {
      run: (caller, name, input, confirmToken) =>
        registry.execute({ name, input, caller, ...(confirmToken ? { confirmToken } : {}) }, deps),
    },
    armory: armoryStore,
    // Like apps/api armoryDeps: identity's characters, and fetches queued for armoryFetch.
    armoryCharacters: {
      getCharacter: async (g, id) => {
        const c = await identity.getCharacter(g, id);
        return (
          c && {
            id: c.id,
            memberId: c.memberId,
            name: c.name,
            class: c.class,
            role: c.role,
            alsoRoles: c.alsoRoles,
          }
        );
      },
      listCharacters: async (g) =>
        (await identity.listCharacters(g)).map((c) => ({
          id: c.id,
          memberId: c.memberId,
          name: c.name,
          class: c.class,
          role: c.role,
          alsoRoles: c.alsoRoles,
        })),
    },
    // Like apps/api: Battle.net add registers through identity's own character-add.
    armoryCharacterAdd: {
      add: async (caller, character) => {
        const result = (await registry.execute(
          { name: 'character-add', input: character, caller },
          deps,
        )) as CommandResult<Character>;
        if (result.success && result.data) {
          const c = result.data;
          return {
            ok: true,
            character: {
              id: c.id,
              memberId: c.memberId,
              name: c.name,
              class: c.class,
              role: c.role,
              alsoRoles: c.alsoRoles,
            },
          };
        }
        return {
          ok: false,
          code: result.error?.code ?? 'CHARACTER_ADD_FAILED',
          message: result.error?.message ?? 'character-add failed',
          ...(result.error?.suggestion ? { suggestion: result.error.suggestion } : {}),
        };
      },
    },
    armoryMembers: {
      listMembers: async (g) =>
        (await identity.listMembers(g)).map(({ id, discordId, displayName, rank, inServer }) => ({
          id,
          discordId,
          displayName,
          rank,
          inServer,
        })),
    },
    armoryEffects: { fetch: async (_g, ids) => void armoryQueue.push(...ids) },
    armoryRoster: armoryRosterStore,
    armoryRosterEffects: { sync: async (g) => void rosterSyncs.push(g) },
    armoryCatalog: createMemoryCatalogStore(),
    armoryCatalogEffects: { sync: async () => {} },
    armoryBattleNet: createMemoryBattleNetStore(),
    armoryBattleNetAuth: createMemoryBattleNetAuth(),
  };
  const registry = testRegistry<VintageDeps>(commands, clock);
  const discord = createFakeDiscord();
  const system = systemCaller(GUILD);

  /** Run a command; destructive ones go through preview and confirm like a careful agent would. */
  async function run(caller: Caller, name: string, input: unknown = {}) {
    const first = await registry.execute({ name, input, caller }, deps);
    const token = first.success
      ? (first.data as { confirmToken?: string } | undefined)?.confirmToken
      : undefined;
    if (!token) return first;
    return registry.execute({ name, input, caller, confirmToken: token }, deps);
  }

  /** A destructive command's preview only: what the caller sees before Confirm. */
  async function preview<T = unknown>(caller: Caller, name: string, input: unknown = {}) {
    const result = await registry.execute({ name, input, caller }, deps);
    if (!result.success) throw new Error(`${name} failed: ${JSON.stringify(result.error)}`);
    return (result.data as { preview: T }).preview;
  }

  /** Run a command and return its data, failing loudly with the error otherwise. */
  async function ok<T = unknown>(caller: Caller, name: string, input: unknown = {}): Promise<T> {
    const result = await run(caller, name, input);
    if (!result.success) throw new Error(`${name} failed: ${JSON.stringify(result.error)}`);
    return result.data as T;
  }

  /**
   * A Discord user joins (or changes roles); member-sync runs as the role-sync cron would, then
   * onboarding if that promoted an accepted applicant (convex/commands.ts).
   */
  async function discordMember(discordId: string, displayName: string, roleIds: string[]) {
    const input = { discordId, displayName, inServer: true, roleIds };
    const synced = await run(system, 'member-sync', input);
    if (!synced.success) throw new Error(`member-sync failed: ${JSON.stringify(synced.error)}`);
    await onboardAfterSync(synced, (name, onboardInput) => run(system, name, onboardInput));
    return as(discordId);
  }

  /** The caller for a signed-in Discord user, resolved like commands.ts resolveCaller. */
  async function as(discordId: string): Promise<Caller> {
    const m = await identity.getMemberByDiscordId(GUILD, discordId);
    if (!m) return { surface: 'web', guildId: GUILD, tier: 'public', discordId };
    return { surface: 'web', guildId: GUILD, tier: m.tier, memberId: m.id, discordId };
  }

  /** One coordinator tick, wired like convex/coordinator.ts but against memory and fake Discord. */
  function tick(options: { siteUrl?: string | null } = {}) {
    return runTick(
      {
        store: tickStore(coordinator),
        source: tickSource,
        raids: {
          materialize: async () => {
            await ok(system, 'schedule-materialize');
          },
          draft: async (_g, eventId) => {
            await ok(system, 'roster-draft', { eventId });
          },
          syncImplicit: async (_g, eventId, memberIds) => {
            const r = await ok<{ added: string[]; updated: string[]; removed: string[] }>(
              system,
              'signup-implicit-sync',
              { eventId, memberIds },
            );
            return { changed: r.added.length + r.updated.length + r.removed.length > 0 };
          },
          createForRaidNight: async (g, raidNightId, raid, detail) => {
            const created = await ok<{ id: string }>(system, 'raid-create', raid);
            await coordinator.updateRaidNight(g, raidNightId, {
              outcome: 'created',
              raidEventId: created.id,
              detail,
            });
            return { id: created.id };
          },
        },
        discord,
        polls: { get: (g, id) => polls.getPoll(g, id) },
        surveys: {
          createFeedback: async (g, input, channelId) => {
            const created = await ok<Survey>(system, 'survey-create', input);
            if (channelId) {
              const members = await identity.listMembers(g);
              const url = options.siteUrl
                ? `${options.siteUrl.replace(/\/$/, '')}/surveys/${created.id}`
                : null;
              const card = buildSurveyCard(created, [], members, url);
              const sent = await discord.post(channelId, renderSurveyInvite(card));
              await polls.insertSurveyPost({
                guildId: g,
                surveyId: created.id,
                channelId,
                messageId: sent.id,
                renderedKey: surveyRenderKey(card),
              });
            }
            return { id: created.id };
          },
          listOpen: async (g) => {
            const list = await polls.listSurveys(g, { statuses: ['open'] });
            return Promise.all(
              list.map(async (survey) => ({
                survey,
                respondedMemberIds: (await polls.listSurveyResponses(g, survey.id)).map(
                  (r) => r.memberId,
                ),
              })),
            );
          },
        },
        decisions,
        links: { discordGuildId: DISCORD_GUILD, siteUrl: options.siteUrl ?? null },
        recruiting: {
          needs: async (g) => (await siteStore.getRecruiting(g))?.needs ?? STARTER_RECRUITING.needs,
        },
        wording: { write: async () => wording },
      },
      GUILD,
      clock.now(),
    );
  }

  /**
   * Run the queued armory fetches against a fake Blizzard, as convex/armory.ts `refresh` does:
   * one character at a time, each result through armory-record as the system.
   */
  async function armoryFetch(client: ArmoryClient) {
    const ids = armoryQueue.splice(0);
    for (const id of ids) {
      const link = await armoryStore.getLink(GUILD, id);
      if (!link) continue;
      const result = await fetchArmory(client, link.name, link.surname);
      await ok(system, 'armory-record', { linkId: id, slug: link.slug, result });
    }
    return ids.length;
  }

  /** Point the coordinator at the test channels, as an officer would once. */
  async function configureCoordinator(input: Record<string, unknown> = {}) {
    await ok(system, 'coordinator-config-set', {
      signupChannelId: SIGNUP_CHANNEL,
      opsChannelId: OPS_CHANNEL,
      ...input,
    });
  }

  /** Messages the bot sent to a channel or user, newest last. */
  const sentTo = (to: string) => discord.sent.filter((m) => m.to === to && m.kind !== 'edit');
  const editsTo = (to: string) => discord.sent.filter((m) => m.to === to && m.kind === 'edit');

  /**
   * A Discord interaction from a member, run through the same signup flow Convex runs
   * (src/discord-signups.ts) over these stores and the registry.
   */
  function interact(
    discordId: string,
    data: Interaction['data'],
    type: Interaction['type'] = InteractionType.MESSAGE_COMPONENT,
    guildId: string = DISCORD_GUILD,
  ) {
    const interaction: Interaction = {
      id: 'i',
      application_id: 'app',
      token: 'token',
      type,
      guild_id: guildId,
      member: { user: { id: discordId, username: discordId }, roles: [] },
      data,
    };
    return handleSignupInteraction(interaction, {
      discordGuildId: DISCORD_GUILD,
      guildId: GUILD,
      memberByDiscordId: (id) => identity.getMemberByDiscordId(GUILD, id),
      characters: (memberId) => identity.listCharacters(GUILD, { memberId }),
      event: (eventId) => raids.getEvent(GUILD, eventId),
      signup: (eventId, memberId) => raids.getSignupByMember(GUILD, eventId, memberId),
      signups: (eventId) => raids.listSignups(GUILD, eventId),
      signupSuggest: (caller, input) =>
        registry.execute({ name: 'signup-suggest', input, caller }, deps) as Promise<
          CommandResult<SignupGuess | null>
        >,
      signupSet: (caller, input) =>
        registry.execute({ name: 'signup-set', input, caller }, deps) as Promise<
          CommandResult<Signup>
        >,
      characterAdd: (caller, input) =>
        registry.execute({ name: 'character-add', input, caller }, deps) as Promise<
          CommandResult<Character>
        >,
      attendance: async () => (await coordinator.getConfig(GUILD)).attendance,
      afterChange: () => deps.scheduler.runTickNow(GUILD),
    });
  }

  /** Clicking a signup button, picking from the character menu, or submitting the reason form. */
  const discordUi = {
    click: (discordId: string, customId: string) =>
      interact(discordId, { custom_id: customId, component_type: 2 }),
    pick: (discordId: string, customId: string, value: string) =>
      interact(discordId, { custom_id: customId, component_type: 3, values: [value] }),
    submit: (discordId: string, customId: string, note: string) =>
      interact(
        discordId,
        {
          custom_id: customId,
          components: [{ type: 1, components: [{ type: 4, custom_id: 'note', value: note }] }],
        },
        InteractionType.MODAL_SUBMIT,
      ),
    /** Sending the New character form: a name, then class, spec and role from its lists. */
    submitNewCharacter: (
      discordId: string,
      customId: string,
      fields: { name: string; class: string; spec?: string; role?: string; note?: string },
    ) =>
      interact(
        discordId,
        {
          custom_id: customId,
          components: [
            { type: 18, component: { type: 4, custom_id: 'name', value: fields.name } },
            { type: 18, component: { type: 3, custom_id: 'class', values: [fields.class] } },
            {
              type: 18,
              component: { type: 3, custom_id: 'spec', values: fields.spec ? [fields.spec] : [] },
            },
            {
              type: 18,
              component: { type: 3, custom_id: 'role', values: fields.role ? [fields.role] : [] },
            },
            ...(fields.note === undefined
              ? []
              : [{ type: 18, component: { type: 4, custom_id: 'note', value: fields.note } }]),
          ],
        },
        InteractionType.MODAL_SUBMIT,
      ),
    clickFromServer: (discordId: string, customId: string, guildId: string) =>
      interact(
        discordId,
        { custom_id: customId, component_type: 2 },
        InteractionType.MESSAGE_COMPONENT,
        guildId,
      ),
  };

  /**
   * Poll posts as members see them, by poll id: rendered the way Convex's pollPosts does when
   * the poll flow asks to post or refresh (src/discord-polls.ts).
   */
  const pollPosts = new Map<string, { channelId: string; message: MessageData }>();
  async function renderPost(pollId: string) {
    const poll = await polls.getPoll(GUILD, pollId);
    if (!poll) return null;
    const card = buildPollCard(
      poll,
      await polls.listVotes(GUILD, pollId),
      await identity.listMembers(GUILD),
      null,
    );
    return renderPollPost(card);
  }

  async function postPoll(pollId: string, channelId: string) {
    const message = await renderPost(pollId);
    if (message) pollPosts.set(pollId, { channelId, message });
  }

  function pollInteract(discordId: string, interaction: Partial<Interaction>) {
    return handlePollInteraction(
      {
        id: 'i',
        application_id: 'app',
        token: 'token',
        type: InteractionType.MESSAGE_COMPONENT,
        guild_id: DISCORD_GUILD,
        channel_id: POLL_CHANNEL,
        member: { user: { id: discordId, username: discordId }, roles: [] },
        ...interaction,
      },
      {
        discordGuildId: DISCORD_GUILD,
        guildId: GUILD,
        memberByDiscordId: (id) => identity.getMemberByDiscordId(GUILD, id),
        run: (caller, name, input, confirmToken) =>
          registry.execute(
            { name, input, caller, ...(confirmToken ? { confirmToken } : {}) },
            deps,
          ),
        post: postPoll,
        refresh: async (pollId) => {
          const posted = pollPosts.get(pollId);
          const message = await renderPost(pollId);
          if (posted && message) pollPosts.set(pollId, { ...posted, message });
        },
        now: clock.now,
      },
    );
  }

  /** `/vintage poll create`, and clicks or picks on a poll post or its private replies. */

  /** The member's caller for a Discord interaction, resolved like convex/discord.ts. */
  const memberByDiscordId = (discordId: string) => identity.getMemberByDiscordId(GUILD, discordId);

  function agentInteract(discordId: string, interaction: Partial<Interaction>) {
    return handleAgentInteraction(
      {
        id: 'i',
        application_id: 'app',
        token: `token-${discordId}`,
        type: InteractionType.MESSAGE_COMPONENT,
        guild_id: DISCORD_GUILD,
        channel_id: POLL_CHANNEL,
        member: { user: { id: discordId, username: discordId }, roles: [] },
        ...interaction,
      } as Interaction,
      {
        discordGuildId: DISCORD_GUILD,
        guildId: GUILD,
        memberByDiscordId,
        ask: async (caller, input, delivery) => {
          pendingDelivery = delivery;
          try {
            return await registry.execute({ name: 'agent-ask', input, caller }, deps);
          } finally {
            pendingDelivery = undefined;
          }
        },
        run: (caller, name, input) => registry.execute({ name, input, caller }, deps),
      },
    );
  }

  /** The member's private reply once a run ends, as convex/agent.ts delivers it. */
  async function agentReply(runId: string) {
    const run = await deps.agent.getRun(GUILD, runId);
    if (!run) throw new Error(`no run ${runId}`);
    const confirmations = (await deps.agent.listConfirmations(GUILD, runId)).map(
      toConfirmationView,
    );
    return renderAgentReply({
      status: run.status,
      answer: run.answer,
      error: run.error,
      confirmations,
    });
  }

  const eventPorts: EventPorts = {
    discordGuildId: DISCORD_GUILD,
    guildId: GUILD,
    memberByDiscordId,
    run: (caller, name, input, confirmToken) =>
      registry.execute({ name, input, caller, confirmToken }, deps),
    afterChange: () => deps.scheduler.runTickNow(GUILD),
    now: clock.now,
  };

  /** The signup card's Manage button and its private steps, run through src/discord-manage.ts. */
  const manageUi = (discordId: string, interaction: Partial<Interaction>) =>
    handleManageInteraction(
      {
        id: 'i',
        application_id: 'app',
        token: 'token',
        type: InteractionType.MESSAGE_COMPONENT,
        guild_id: DISCORD_GUILD,
        channel_id: SIGNUP_CHANNEL,
        member: { user: { id: discordId, username: discordId }, roles: [] },
        ...interaction,
      } as Interaction,
      {
        discordGuildId: DISCORD_GUILD,
        guildId: GUILD,
        memberByDiscordId,
        siteUrl: SITE_URL,
        run: (caller, name, input) => registry.execute({ name, input, caller }, deps),
      },
    );

  /** A button on the tentative-check DM: from a DM, so no guild id (src/discord-tentative.ts). */
  const tentativeUi = (discordId: string, customId: string) =>
    handleTentativeInteraction(
      {
        id: 'i',
        application_id: 'app',
        token: 'token',
        type: InteractionType.MESSAGE_COMPONENT,
        user: { id: discordId, username: discordId },
        data: { custom_id: customId, component_type: 2 },
      } as Interaction,
      {
        discordGuildId: DISCORD_GUILD,
        guildId: GUILD,
        memberByDiscordId,
        event: (eventId) => raids.getEvent(GUILD, eventId),
        signup: (eventId, memberId) => raids.getSignupByMember(GUILD, eventId, memberId),
        signupSet: (caller, input) =>
          registry.execute({ name: 'signup-set', input, caller }, deps) as Promise<
            CommandResult<Signup>
          >,
        afterChange: () => deps.scheduler.runTickNow(GUILD),
        logAnswer: async (eventId, memberId, detail) => {
          const at = clock.now();
          const claim = await deps.coordinator.claimAction(
            { guildId: GUILD, eventId, rule: TENTATIVE_ANSWER_RULE, target: memberId },
            at,
            0,
          );
          if (claim)
            await deps.coordinator.completeAction(
              GUILD,
              claim.action.id,
              { status: 'sent', detail },
              at,
            );
        },
      },
    );

  /** The week post's My signups button, run through src/discord-week.ts. */
  const weekUi = (discordId: string) =>
    handleWeekInteraction(
      {
        id: 'i',
        application_id: 'app',
        token: 'token',
        type: InteractionType.MESSAGE_COMPONENT,
        guild_id: DISCORD_GUILD,
        channel_id: SIGNUP_CHANNEL,
        member: { user: { id: discordId, username: discordId }, roles: [] },
        data: { custom_id: 'my-signups', component_type: 2 },
      } as Interaction,
      {
        discordGuildId: DISCORD_GUILD,
        guildId: GUILD,
        memberByDiscordId,
        run: (caller, name, input) => registry.execute({ name, input, caller }, deps),
        actions: (eventIds) => deps.coordinator.listActions(GUILD, { eventIds }),
        links: { discordGuildId: DISCORD_GUILD, siteUrl: null },
        now: clock.now,
      },
    );

  /** `/vintage event create` and `/vintage event pick-night`, run through src/discord-events.ts. */
  const eventUi = {
    /** `/vintage event event:` suggestions while typing, as convex/discord.ts's autocomplete. */
    autocomplete: (discordId: string, typed: string) =>
      handleEventAutocomplete(
        {
          id: 'i',
          application_id: 'app',
          token: 'token',
          type: InteractionType.APPLICATION_COMMAND_AUTOCOMPLETE,
          guild_id: DISCORD_GUILD,
          channel_id: SIGNUP_CHANNEL,
          member: { user: { id: discordId, username: discordId }, roles: [] },
          data: {
            name: 'vintage',
            options: [
              {
                name: 'event',
                type: 2,
                options: [
                  {
                    name: 'check-export',
                    type: 1,
                    options: [{ name: 'event', type: 3, value: typed, focused: true }],
                  },
                ],
              },
            ],
          },
        } as Interaction,
        {
          discordGuildId: DISCORD_GUILD,
          guildId: GUILD,
          memberByDiscordId,
          events: (window) => deps.raids.listEvents(GUILD, window),
          timeZone: async () => {
            const schedules = await deps.raids.listSchedules(GUILD);
            return (
              (schedules.find((s) => !s.recurrence.endDate) ?? schedules[0])?.recurrence.timeZone ??
              'UTC'
            );
          },
          now: clock.now,
        },
      ),
    slash: (
      discordId: string,
      sub: 'create' | 'pick-night' | 'check-export',
      options: Record<string, string | number>,
    ) =>
      handleEventInteraction(
        {
          id: 'i',
          application_id: 'app',
          token: 'token',
          type: InteractionType.APPLICATION_COMMAND,
          guild_id: DISCORD_GUILD,
          channel_id: SIGNUP_CHANNEL,
          member: { user: { id: discordId, username: discordId }, roles: [] },
          data: {
            name: 'vintage',
            options: [
              {
                name: 'event',
                type: 2,
                options: [
                  {
                    name: sub,
                    type: 1,
                    options: Object.entries(options).map(([name, value]) => ({
                      name,
                      value,
                      type: typeof value === 'number' ? 4 : 3,
                    })),
                  },
                ],
              },
            ],
          },
        },
        eventPorts,
      ),
    /**
     * A step of the New event form (a bare `/vintage event create`, a click, or a modal submit),
     * routed as convex/discord.ts does: the form first, then the event flows.
     */
    form: async (discordId: string, interaction: Partial<Interaction>) => {
      const full: Interaction = {
        id: 'i',
        application_id: 'app',
        token: 'token',
        type: InteractionType.MESSAGE_COMPONENT,
        guild_id: DISCORD_GUILD,
        channel_id: SIGNUP_CHANNEL,
        member: { user: { id: discordId, username: discordId }, roles: [] },
        ...interaction,
      };
      return (
        (await handleEventFormInteraction(full, eventPorts)) ??
        handleEventInteraction(full, eventPorts)
      );
    },
  };

  /** `/vintage schedule …` slash commands, form steps, and autocomplete. */
  const scheduleUi = {
    slash: (discordId: string, sub: string, options: Record<string, string> = {}) =>
      handleScheduleInteraction(
        {
          id: 'i',
          application_id: 'app',
          token: 'token',
          type: InteractionType.APPLICATION_COMMAND,
          guild_id: DISCORD_GUILD,
          channel_id: SIGNUP_CHANNEL,
          member: { user: { id: discordId, username: discordId }, roles: [] },
          data: {
            name: 'vintage',
            options: [
              {
                name: 'schedule',
                type: 2,
                options: [
                  {
                    name: sub,
                    type: 1,
                    options: Object.entries(options).map(([name, value]) => ({
                      name,
                      type: 3,
                      value,
                    })),
                  },
                ],
              },
            ],
          },
        } as Interaction,
        eventPorts,
      ),
    form: (discordId: string, interaction: Partial<Interaction>) =>
      handleScheduleInteraction(
        {
          id: 'i',
          application_id: 'app',
          token: 'token',
          type: InteractionType.MESSAGE_COMPONENT,
          guild_id: DISCORD_GUILD,
          channel_id: SIGNUP_CHANNEL,
          member: { user: { id: discordId, username: discordId }, roles: [] },
          ...interaction,
        } as Interaction,
        eventPorts,
      ),
    autocomplete: (discordId: string, sub: string, value: string) =>
      handleScheduleAutocomplete(
        {
          id: 'i',
          application_id: 'app',
          token: 'token',
          type: InteractionType.APPLICATION_COMMAND_AUTOCOMPLETE,
          guild_id: DISCORD_GUILD,
          channel_id: SIGNUP_CHANNEL,
          member: { user: { id: discordId, username: discordId }, roles: [] },
          data: {
            name: 'vintage',
            options: [
              {
                name: 'schedule',
                type: 2,
                options: [
                  {
                    name: sub,
                    type: 1,
                    options: [{ name: 'schedule', type: 3, value, focused: true }],
                  },
                ],
              },
            ],
          },
        } as Interaction,
        {
          discordGuildId: DISCORD_GUILD,
          guildId: GUILD,
          memberByDiscordId,
          schedules: () => raids.listSchedules(GUILD),
        },
      ),
  };

  /** A `/vintage character …` interaction from a member, as convex/discord.ts builds it. */
  const characterInteraction = (
    discordId: string,
    type: Interaction['type'],
    sub: string,
    options: CommandInteractionOption[],
  ): Interaction => ({
    id: 'i',
    application_id: 'app',
    token: 'token',
    type,
    guild_id: DISCORD_GUILD,
    channel_id: SIGNUP_CHANNEL,
    member: { user: { id: discordId, username: discordId }, roles: [] },
    data: {
      name: 'vintage',
      options: [{ name: 'character', type: 2, options: [{ name: sub, type: 1, options }] }],
    },
  });
  const characterPorts = {
    discordGuildId: DISCORD_GUILD,
    guildId: GUILD,
    memberByDiscordId,
    run: (caller: Caller, name: string, input: unknown, confirmToken?: string) =>
      registry.execute({ name, input, caller, ...(confirmToken ? { confirmToken } : {}) }, deps),
  };
  const asOptions = (options: Record<string, string | boolean>) =>
    Object.entries(options).map(([name, value]) => ({
      name,
      value,
      type: typeof value === 'boolean' ? 5 : 3,
    })) as CommandInteractionOption[];

  /**
   * `/vintage character add|list|main|remove`, the remove confirm button, and autocomplete, run
   * through src/discord-characters.ts.
   */
  const characterUi = {
    slash: (discordId: string, sub: string, options: Record<string, string | boolean> = {}) =>
      handleCharacterInteraction(
        characterInteraction(
          discordId,
          InteractionType.APPLICATION_COMMAND,
          sub,
          asOptions(options),
        ),
        characterPorts,
      ),
    click: (discordId: string, customId: string) =>
      handleCharacterInteraction(
        {
          id: 'i',
          application_id: 'app',
          token: 'token',
          type: InteractionType.MESSAGE_COMPONENT,
          guild_id: DISCORD_GUILD,
          member: { user: { id: discordId, username: discordId }, roles: [] },
          data: { custom_id: customId, component_type: 2 },
        },
        characterPorts,
      ),
    /** Typing `focused` into `/vintage character <sub>`, with the other options chosen so far. */
    autocomplete: (
      discordId: string,
      sub: string,
      focused: { name: string; value: string },
      chosen: Record<string, string> = {},
    ) =>
      handleCharacterAutocomplete(
        characterInteraction(discordId, InteractionType.APPLICATION_COMMAND_AUTOCOMPLETE, sub, [
          ...asOptions(chosen),
          { name: focused.name, type: 3, value: focused.value, focused: true },
        ]),
        {
          discordGuildId: DISCORD_GUILD,
          guildId: GUILD,
          memberByDiscordId,
          characters: (memberId) => identity.listCharacters(GUILD, { memberId }),
        },
      ),
  };

  /** `/vintage help [topic]` and `/vintage <group> help`, run through src/discord-help.ts. */
  const helpUi = {
    slash: (discordId: string, where: { topic?: string; group?: string } = {}) => {
      const help: CommandInteractionOption = {
        name: 'help',
        type: 1,
        options: where.topic ? [{ name: 'topic', type: 3, value: where.topic }] : [],
      };
      return handleHelpInteraction(
        {
          id: 'i',
          application_id: 'app',
          token: 'token',
          type: InteractionType.APPLICATION_COMMAND,
          guild_id: DISCORD_GUILD,
          channel_id: SIGNUP_CHANNEL,
          member: { user: { id: discordId, username: discordId }, roles: [] },
          data: {
            name: 'vintage',
            options: where.group ? [{ name: where.group, type: 2, options: [help] }] : [help],
          },
        },
        {
          discordGuildId: DISCORD_GUILD,
          guildId: GUILD,
          memberByDiscordId,
          run: (caller, name, input) => registry.execute({ name, input, caller }, deps),
        },
      );
    },
  };

  const agentUi = {
    ask: (discordId: string, question: string) =>
      agentInteract(discordId, {
        type: InteractionType.APPLICATION_COMMAND,
        data: {
          name: 'vintage',
          options: [
            { name: 'ask', type: 1, options: [{ name: 'question', type: 3, value: question }] },
          ],
        },
      } as Partial<Interaction>),
    click: (discordId: string, customId: string, content: string) =>
      agentInteract(discordId, {
        data: { custom_id: customId, component_type: 2 },
        message: { id: 'reply', content },
      } as Partial<Interaction>),
    /**
     * Stand in for the OpenAI turn: the agent calls `calls` through the real registry tools as the
     * asking member (recorded like the Convex tool mutation), then answers `text`.
     */
    answer: async (
      runId: string,
      calls: { tool: string; args: Record<string, unknown> }[],
      text: string,
    ) => {
      const run = await deps.agent.getRun(GUILD, runId);
      const member = run?.memberId ? await identity.getMember(GUILD, run.memberId) : null;
      if (!run || !member) throw new Error('the run has no member');
      const tools = createRegistryTools({
        registry,
        deps,
        caller: {
          surface: 'agent',
          guildId: GUILD,
          tier: member.tier,
          memberId: member.id,
          discordId: member.discordId,
          onBehalfOf: member.id,
        },
        hidden: isAgentCommand,
      });
      for (const [i, call] of calls.entries()) {
        await recordToolCall(
          deps.agent,
          { guildId: GUILD, runId, callId: `call-${i}`, name: call.tool },
          clock.now(),
          () => tools.execute(call.tool, call.args),
        );
      }
      await deps.agent.updateRun(GUILD, runId, {
        status: 'answered',
        answer: text,
        finishedAt: clock.now(),
      });
      return agentReply(runId);
    },
    queued,
    setDecisions: (port: DecisionsPort | null) => {
      decisions = port;
    },
  };

  function applicationInteract(discordId: string, interaction: Partial<Interaction>) {
    return handleApplicationInteraction(
      {
        id: 'i',
        application_id: 'app',
        token: 'token',
        type: InteractionType.MESSAGE_COMPONENT,
        guild_id: DISCORD_GUILD,
        channel_id: POLL_CHANNEL,
        member: {
          user: { id: discordId, username: discordId, global_name: `${discordId}-name` },
          roles: [],
        },
        ...interaction,
      } as Interaction,
      {
        discordGuildId: DISCORD_GUILD,
        guildId: GUILD,
        siteUrl: SITE_URL,
        memberByDiscordId: (id) => identity.getMemberByDiscordId(GUILD, id),
        run: (caller, name, input, confirmToken) =>
          registry.execute(
            { name, input, caller, ...(confirmToken ? { confirmToken } : {}) },
            deps,
          ),
      },
    );
  }

  const applicationUi = {
    /** /vintage apply, then the modal, as one Discord user. */
    apply: async (
      discordId: string,
      form: { character: string; class: string; spec: string; role: string },
      answers: { about: string; experience: string; availability: string },
    ) => {
      const opened = (await applicationInteract(discordId, {
        type: InteractionType.APPLICATION_COMMAND,
        data: {
          name: 'vintage',
          options: [
            {
              name: 'apply',
              type: 1,
              options: Object.entries(form).map(([name, value]) => ({ name, type: 3, value })),
            },
          ],
        },
      } as Partial<Interaction>)) as { type: number; data: { custom_id: string } };
      // Refused before the form (already raiding, or an application still open): that reply.
      if (opened.type !== 9) return opened;
      return applicationInteract(discordId, {
        type: InteractionType.MODAL_SUBMIT,
        data: {
          custom_id: opened.data.custom_id,
          components: Object.entries(answers).map(([id, value]) => ({
            type: 1,
            components: [{ type: 4, custom_id: id, value }],
          })),
        },
      } as Partial<Interaction>);
    },
    /** `/vintage recruiting`: the recruiting post (public for leaders, private for others). */
    recruiting: (discordId: string) =>
      applicationInteract(discordId, {
        type: InteractionType.APPLICATION_COMMAND,
        data: { name: 'vintage', options: [{ name: 'recruiting', type: 1 }] },
      } as Partial<Interaction>),
    /** Click an Apply button on the recruiting post, then fill the whole form in its modal. */
    applyFromPost: async (discordId: string, buttonId: string, fields: Record<string, string>) => {
      const opened = (await applicationUi.click(discordId, buttonId)) as {
        type: number;
        data: { custom_id: string };
      };
      if (opened.type !== 9) return opened;
      return applicationInteract(discordId, {
        type: InteractionType.MODAL_SUBMIT,
        data: {
          custom_id: opened.data.custom_id,
          components: Object.entries(fields).map(([id, value]) => ({
            type: 1,
            components: [{ type: 4, custom_id: id, value }],
          })),
        },
      } as Partial<Interaction>);
    },
    click: (discordId: string, customId: string) =>
      applicationInteract(discordId, {
        data: { custom_id: customId, component_type: 2 },
      } as Partial<Interaction>),
    /** Submit the Ask more modal on a review post. */
    askMore: (discordId: string, customId: string, text: string) =>
      applicationInteract(discordId, {
        type: InteractionType.MODAL_SUBMIT,
        data: {
          custom_id: customId,
          components: [{ type: 1, components: [{ type: 4, custom_id: 'reply', value: text }] }],
        },
      } as Partial<Interaction>),
    setWording: (text: string | null) => {
      wording = text;
    },
  };

  const pollUi = {
    create: (
      discordId: string,
      options: Record<string, string | number | boolean>,
      channelId = POLL_CHANNEL,
    ) =>
      pollInteract(discordId, {
        channel_id: channelId,
        type: InteractionType.APPLICATION_COMMAND,
        data: {
          name: 'vintage',
          options: [
            {
              name: 'poll',
              type: 2,
              options: [
                {
                  name: 'create',
                  type: 1,
                  options: Object.entries(options).map(([name, value]) => ({
                    name,
                    value,
                    type: typeof value === 'number' ? 4 : typeof value === 'boolean' ? 5 : 3,
                  })),
                },
              ],
            },
          ],
        },
      }),
    click: (discordId: string, customId: string) =>
      pollInteract(discordId, { data: { custom_id: customId, component_type: 2 } }),
    pick: (discordId: string, customId: string, values: string[]) =>
      pollInteract(discordId, { data: { custom_id: customId, component_type: 3, values } }),
    /** The post's text, as layoutText reads it. */
    postText: (pollId: string) => {
      const posted = pollPosts.get(pollId);
      return posted ? layoutText((posted.message.components ?? []) as LayoutComponent[]) : null;
    },
    pollPosts,
  };

  /**
   * /mcp for a member, through the same functions convex/mcp.ts runs (toolsFor, callFor) with the
   * caller an OAuth token would resolve to; the token check itself is tested in mcp-caller.test.ts.
   */
  const mcp = {
    caller: async (discordId: string): Promise<Caller> => ({
      ...(await as(discordId)),
      surface: 'mcp',
    }),
    tools: async (discordId: string) => {
      const listed = toolsFor(
        { caller: await mcp.caller(discordId) },
        (c) => toManifest(registry.visibleTo(c)).commands,
      );
      return 'tools' in listed ? (listed.tools as { name: string }[]).map((t) => t.name) : [];
    },
    call: async (discordId: string, name: string, input: unknown) => {
      const called = await callFor(
        { caller: await mcp.caller(discordId) },
        { name, input },
        (c, r) => registry.execute({ name: r.name, input: r.input, caller: c }, deps),
      );
      if (!('result' in called)) throw new Error('MCP refused the caller');
      return called.result;
    },
  };

  return {
    mcp,
    agentUi,
    helpUi,
    applicationUi,
    applicationEffects,
    applicationLimitAlerts,
    memberRefreshes,
    insightsSent,
    discordUi,
    characterUi,
    eventUi,
    scheduleUi,
    manageUi,
    tentativeUi,
    weekUi,
    pollUi,
    clock,
    deps,
    discord,
    events,
    system,
    ticksRequested,
    run,
    preview,
    ok,
    as,
    discordMember,
    tick,
    armoryFetch,
    armoryQueue,
    configureCoordinator,
    sentTo,
    editsTo,
  };
}

export type Host = ReturnType<typeof createHost>;
