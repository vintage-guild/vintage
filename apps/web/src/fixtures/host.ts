// An in-memory Vintage for development: the real command registry over every module's memory
// store, seeded through the same commands the site will call for real. Nothing here fakes a
// command's answer; swapping to Convex replaces the client, not the pages.

import { type AgentDeps, agentCommands } from '@vintage/agent/commands';
import { createMemoryAgentStore } from '@vintage/agent/testing';
import { type ApplicationsDeps, applicationsCommands } from '@vintage/applications/commands';
import { createMemoryApplicationsStore } from '@vintage/applications/testing';
import { type ArmoryDeps, armoryCommands, fetchArmory } from '@vintage/armory/commands';
import type { RosterListing } from '@vintage/armory/contract';
import {
  createMemoryArmoryStore,
  createMemoryCatalogStore,
  createMemoryRosterStore,
} from '@vintage/armory/testing';
import {
  type CoordinatorDeps,
  coordinatorCommands,
  loadRecap,
  runTick,
  sendReminderNow,
  sendTestDms,
  type TickPorts,
  type TickSource,
} from '@vintage/coordinator/commands';
import {
  PLAN_POST_EVENT_ID,
  planLookback,
  RECAP_EVENT_ID,
  WEEK_POST_EVENT_ID,
} from '@vintage/coordinator/contract';
import {
  createFakeDiscord,
  createMemoryCoordinatorStore,
  tickStore,
} from '@vintage/coordinator/testing';
import type { Caller, CommandResult } from '@vintage/guild-kit';
import { createGuildRegistry, systemCaller, tierAllows } from '@vintage/guild-kit';
import { type IdentityDeps, identityCommands } from '@vintage/identity/commands';
import type { Character, GuildRank, Member, RoleRankMap } from '@vintage/identity/contract';
import { createMemoryIdentityDeps } from '@vintage/identity/testing';
import { bisWinsAt, itemFacts, type LootDeps, lootCommands } from '@vintage/loot/commands';
import { createMemoryLootStore } from '@vintage/loot/testing';
import { type PollsDeps, pollsCommands } from '@vintage/polls/commands';
import type { Poll } from '@vintage/polls/contract';
import {
  createMemoryPollsStore,
  createRecordingEventSink as createPollsEventSink,
} from '@vintage/polls/testing';
import { type ProgressDeps, progressCommands } from '@vintage/progress/commands';
import type { KillRecorded } from '@vintage/progress/contract';
import { createMemoryProgressStore } from '@vintage/progress/testing';
import { type RaidsDeps, raidsCommands } from '@vintage/raids/commands';
import { DEFAULT_TIMINGS, onDiscord, professionsByCharacterFrom } from '@vintage/raids/contract';
import { createMemoryRaidsStore, createRecordingEventSink } from '@vintage/raids/testing';
import { type SiteDeps, siteCommands } from '@vintage/site/commands';
import { createMemorySiteStore } from '@vintage/site/testing';
import type { CommandClient, Unsubscribe } from '@vintage/ui-kit/client';
import { titleCase } from '@vintage/ui-kit/labels';
import { type WishlistDeps, wishlistCommands } from '@vintage/wishlist/commands';
import { createMemoryWishlistStore, createWishlistReader } from '@vintage/wishlist/testing';
import { createFixtureAgent } from './agent';
import { createFixtureArmoryClient } from './armory';
import { createPersistedBattleNetStore } from './battlenet';
import { FIXTURE_GUILD_ID, FIXTURE_NOW, ROLE_IDS } from './data';
import { RECAP_AWARDS, RECAP_FIRST_KILLS, RECAP_ICONS, RECAP_LOGS } from './recap';

export type FixtureDeps = IdentityDeps &
  RaidsDeps &
  LootDeps &
  ProgressDeps &
  PollsDeps &
  CoordinatorDeps &
  SiteDeps &
  ApplicationsDeps &
  AgentDeps &
  ArmoryDeps &
  WishlistDeps;

/** How far ahead the coordinator looks, as in apps/api. */
const LOOKAHEAD_MS = 29 * 24 * 60 * 60 * 1000;

export interface FixtureHost {
  guildId: string;
  deps: FixtureDeps;
  /** What the coordinator "sent" to Discord during seeding and after. */
  discord: ReturnType<typeof createFakeDiscord>;
  /** Run a command as `caller`; destructive commands are confirmed automatically (seeding). */
  run<T = unknown>(caller: Caller, name: string, input?: unknown): Promise<CommandResult<T>>;
  /**
   * Run a command as `caller` the way the server does: a destructive command without a token
   * answers with its preview and a `confirmToken`, and runs only when called again with it.
   */
  execute<T = unknown>(
    caller: Caller,
    name: string,
    input?: unknown,
    confirmToken?: string,
  ): Promise<CommandResult<T>>;
  /** The caller for a synced member, with the tier identity gave them. */
  callerFor(member: Member): Caller;
  /** A member by display name, once seeded. */
  member(displayName: string): Promise<Member | null>;
  /** Resolves once every armory fetch asked for so far has been recorded. */
  armoryIdle(): Promise<void>;
  /** How long a fake armory fetch takes, like the real one's round trip (0 while seeding). */
  armoryDelayMs: number;
  /** Called after any mutating command commits, so `createHostClient().watch` stays live. */
  onChange(listener: () => void): Unsubscribe;
  system: Caller;
}

/**
 * `now` is the registry's clock: the fixture world's (FIXTURE_NOW) by default, since the fixture
 * raids and poll have fixed dates; a test sets it past the raids' unlock to record kills.
 */
export function createFixtureHost(
  guildId = FIXTURE_GUILD_ID,
  options: { now?: () => number } = {},
): FixtureHost {
  const roleRankMap: RoleRankMap = {};
  for (const [rank, id] of Object.entries(ROLE_IDS)) roleRankMap[id] = rank as GuildRank;
  const { identity } = createMemoryIdentityDeps(roleRankMap, guildId);
  const raids = createMemoryRaidsStore();
  const coordinator = createMemoryCoordinatorStore();
  const discord = createFakeDiscord();
  const system = systemCaller(guildId);

  /** The coordinator's read path over the memory stores, as apps/api does over Convex. */
  const loot = createMemoryLootStore();
  const tickSource: TickSource = {
    bisSlots: (g, at) => bisWinsAt({ loot }, g, at),
    recap: (g, range, now) =>
      loadRecap(
        {
          raids,
          members: (id) => identity.listMembers(id),
          characters: (id) => identity.listCharacters(id),
          awards: async (id, r) => [...(await loot.listGargulAwards(id, r)), ...RECAP_AWARDS],
          firstKills: async () => RECAP_FIRST_KILLS,
          logs: async () => RECAP_LOGS,
          items: async (id, itemIds) =>
            (await itemFacts({ loot }, id, itemIds)).map((item) => ({
              ...item,
              iconUrl: item.iconUrl ?? RECAP_ICONS.get(item.itemId) ?? null,
            })),
        },
        g,
        range,
        now,
      ),
    async load(g, now) {
      const listed = await raids.listEvents(g, {
        from: now,
        to: now + LOOKAHEAD_MS,
        statuses: ['open', 'locked'],
      });
      // As apps/api's tick source: a recurring event's raid reaches Discord from its leadDays.
      const timed = await Promise.all(
        listed.map(async (event) => ({
          event,
          timings: event.scheduleId
            ? ((await raids.getSchedule(g, event.scheduleId))?.timings ?? DEFAULT_TIMINGS)
            : DEFAULT_TIMINGS,
        })),
      );
      const events = timed.filter((t) => onDiscord(t.event, t.timings, now)).map((t) => t.event);
      const ticks = await Promise.all(
        events.map(async (event) => ({
          event,
          timings: DEFAULT_TIMINGS,
          signups: await raids.listSignups(g, event.id),
        })),
      );
      const members = (await identity.listMembers(g)).map((m) => ({
        memberId: m.id,
        discordId: m.discordId,
        displayName: m.displayName,
        rank: m.rank,
        tier: m.tier,
        dmOptOut: m.prefs.dmOptOut,
      }));
      return {
        guildId: g,
        config: await coordinator.getConfig(g),
        events: ticks,
        members,
        actions: await coordinator.listActions(g, {
          eventIds: [
            ...events.map((e) => e.id),
            WEEK_POST_EVENT_ID,
            PLAN_POST_EVENT_ID,
            RECAP_EVENT_ID,
          ],
        }),
        plans: await coordinator.listWeeklyPlans(g, { from: planLookback(now) }),
      };
    },
  };

  const polls = createMemoryPollsStore();
  const wishlist = createMemoryWishlistStore();
  // The armory: the real commands and store, with a fake Blizzard over the example characters.
  const armory = createMemoryArmoryStore();
  const armoryRoster = createMemoryRosterStore();
  const armoryClient = createFixtureArmoryClient(() => identity.listCharacters(guildId));
  let armoryJobs: Promise<void> = Promise.resolve();
  const fetchLinks = async (g: string, ids: readonly string[]) => {
    for (const id of ids) {
      const link = await armory.getLink(g, id);
      if (!link) continue;
      const result = await fetchArmory(armoryClient, link);
      await registry.execute(
        { name: 'armory-record', input: { linkId: id, slug: link.slug, result }, caller: system },
        deps,
      );
    }
  };
  // Random in dev: the real agent commands and ledger, with a fake turn instead of OpenAI.
  const agent = createMemoryAgentStore();
  const fixtureAgent = createFixtureAgent<FixtureDeps>({
    store: agent,
    registry: () => registry,
    deps: () => deps,
    member: (g, id) => identity.getMember(g, id),
  });
  // What a tick and the test DMs act through; `run` is the registry below.
  const tickPorts: TickPorts = {
    // As apps/api's tickPorts: a tick reads actions from its state, never lists them.
    store: tickStore(coordinator),
    source: tickSource,
    discord,
    raids: {
      materialize: async () => {
        await run(system, 'schedule-materialize', {});
      },
      draft: async (_g, eventId) => {
        await run(system, 'roster-draft', { eventId });
      },
      createForRaidNight: async (g, raidNightId, raid, detail) => {
        const created = await run(system, 'raid-create', raid);
        if (!created.success) throw new Error(created.error?.message ?? 'raid-create failed');
        const { id } = created.data as { id: string };
        await coordinator.updateRaidNight(g, raidNightId, {
          outcome: 'created',
          raidEventId: id,
          detail,
        });
        return { id };
      },
    },
    polls: { get: (g, id) => polls.getPoll(g, id) },
  };
  const deps: FixtureDeps = {
    armory,
    armoryRoster,
    // No fake guild-roster endpoint yet: the dev site has no roster sync trigger.
    armoryRosterEffects: { sync: async () => {} },
    armoryCatalog: createMemoryCatalogStore(),
    // The dev catalog is seeded through armory-catalog-record (seed.ts); there's no Blizzard here.
    armoryCatalogEffects: { sync: async () => {} },
    armoryBattleNet: createPersistedBattleNetStore(),
    // No Blizzard redirect in dev: "Connect Battle.net" records every registered character on
    // the signed-in member at once, plus two alts nobody has registered (one too new for
    // talents), and sends the page straight back, like a round trip that always succeeds.
    armoryBattleNetAuth: {
      authorizeUrl: async (g, memberId) => {
        const registered = (await identity.listCharacters(g, { memberId }))
          .map((c) => {
            const [name, surname] = c.name.split(' ');
            return surname
              ? {
                  name,
                  surname,
                  slug: `${name}-${surname}`.toLowerCase(),
                  level: 42,
                  className: titleCase(c.class),
                  activeSpec: titleCase(c.spec),
                }
              : null;
          })
          .filter((c): c is NonNullable<typeof c> => c !== null);
        const taken = new Set((await identity.listCharacters(g)).map((c) => c.name));
        const alts = [
          { name: 'Ashfen', surname: 'Il', level: 24, className: 'Warrior', activeSpec: 'Fury' },
          { name: 'Newfen', surname: 'Il', level: 1, className: 'Rogue', activeSpec: null },
        ]
          .filter((a) => !taken.has(`${a.name} ${a.surname}`))
          .map((a) => ({ ...a, slug: `${a.name}-${a.surname}`.toLowerCase() }));
        const characters = [...registered, ...alts];
        // Like the real callback: hold it, and come back with a claim id for the page to claim.
        const claimId = crypto.randomUUID();
        await registry.execute(
          {
            name: 'armory-battlenet-hold',
            input: {
              memberId,
              claimId,
              // One fake account per member (one Battle.net account verifies one member).
              bnetAccountId:
                50000000 + [...memberId].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 1e7, 7),
              characters,
            },
            caller: system,
          },
          deps,
        );
        return { ok: true, url: `/characters?bnet=${claimId}` };
      },
    },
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
        (await identity.listMembers(g)).map(
          ({ id, discordId, displayName, rank, tier, inServer }) => ({
            id,
            discordId,
            displayName,
            rank,
            tier,
            inServer,
          }),
        ),
    },
    // apps/api schedules a Convex action; here the fetch runs after a pause, off the command.
    armoryEffects: {
      fetch: async (g, ids) => {
        const delay = host.armoryDelayMs;
        armoryJobs = armoryJobs.then(() =>
          new Promise((done) => setTimeout(done, delay)).then(() => fetchLinks(g, ids)),
        );
      },
    },
    agent,
    agentQueue: fixtureAgent,
    agentRunner: {
      run: (caller, name, input, confirmToken) =>
        registry.execute({ name, input, caller, ...(confirmToken ? { confirmToken } : {}) }, deps),
    },
    identity,
    roleSync: {
      request: async (g, at) => {
        for (const m of await identity.listMembers(g)) {
          await identity.upsertMember({
            guildId: m.guildId,
            discordId: m.discordId,
            displayName: m.displayName,
            roleIds: m.roleIds,
            inServer: m.inServer,
            rank: m.rank,
            tier: m.tier,
            syncedAt: at,
            rankSince: m.rankSince,
          });
        }
        return 'scheduled';
      },
    },
    raids,
    members: {
      getCharacter: (g, id) => identity.getCharacter(g, id),
      listCharacters: (g, memberId) => identity.listCharacters(g, { memberId }),
      getMember: (g, id) => identity.getMember(g, id),
      getMembers: (g, ids) => identity.getMembers(g, ids),
    },
    events: createRecordingEventSink(),
    loot,
    lootWishlist: createWishlistReader(wishlist),
    wishlist,
    wishlistCharacters: {
      getCharacter: async (g, id) => {
        const c = await identity.getCharacter(g, id);
        return c && { id: c.id, memberId: c.memberId, name: c.name, class: c.class };
      },
      listCharacters: async (g, filter) =>
        (await identity.listCharacters(g, filter)).map((c) => ({
          id: c.id,
          memberId: c.memberId,
          name: c.name,
          class: c.class,
        })),
    },
    lootPeople: {
      listCharacters: async (g) => {
        const members = new Map((await identity.listMembers(g)).map((m) => [m.id, m]));
        return (await identity.listCharacters(g)).flatMap((c) => {
          const member = members.get(c.memberId);
          if (!member) return [];
          return [
            {
              id: c.id,
              name: c.name,
              class: c.class,
              memberId: c.memberId,
              memberName: member.displayName,
              isMain: c.isMain,
              raids: member.inServer && tierAllows(member.tier, 'raider'),
            },
          ];
        });
      },
    },
    lootRaids: {
      listRaids: async (g, range) =>
        (await raids.listEvents(g, range))
          .filter((e) => e.status !== 'cancelled')
          .map(({ name, startsAt }) => ({ name, startsAt })),
      getRaidContext: async (g, eventId) => {
        const event = await raids.getEvent(g, eventId);
        if (!event) return null;
        const signups = await raids.listSignups(g, eventId);
        const rostered = signups.filter((s) => s.roster === 'rostered');
        const active = rostered.length ? rostered : signups.filter((s) => s.status !== 'declined');
        return {
          eventId: event.id,
          name: event.name,
          lootMethodId: event.lootMethodId,
          attendees: active.map((s) => ({
            characterId: s.characterId,
            characterName: s.characterName,
            memberId: s.memberId,
            class: s.class,
            spec: s.spec,
            role: s.role,
            alsoRoles: s.alsoRoles,
          })),
        };
      },
    },
    raidLoot: loot,
    // Like apps/api: an export's kills go on the ledger through kill-record.
    raidProgress: {
      recordKill: async (caller, kill) =>
        (await registry.execute(
          { name: 'kill-record', input: kill, caller },
          deps,
        )) as CommandResult<KillRecorded>,
    },
    // Like apps/api: professions from armory-guild-roster.
    raidArmory: {
      professionsByCharacter: async (caller) => {
        const roster = await registry.execute(
          { name: 'armory-guild-roster', input: {}, caller },
          deps,
        );
        return professionsByCharacterFrom(roster.success ? (roster.data as RosterListing[]) : []);
      },
    },
    progress: createMemoryProgressStore(),
    site: createMemorySiteStore(),
    // Applications in dev: no labeling or Discord post; the quarters' desk reads the store.
    applications: createMemoryApplicationsStore(),
    applicationEffects: {
      submitted: async () => undefined,
      accepted: async () => undefined,
      onboard: async () => undefined,
      replied: async () => undefined,
      changed: async () => undefined,
      limitReached: async () => undefined,
    },
    // Dev has no Discord server to be in: every signed-in account counts as joined.
    applicationMembers: { inServer: async () => true },
    applicationRoles: {
      recruitRoleId: async (g) =>
        Object.entries(await identity.getRoleRankMap(g)).find(([, r]) => r === 'recruit')?.[0] ??
        null,
    },
    polls,
    pollMembers: {
      getMember: (g, id) => identity.getMember(g, id),
      listMembers: (g) => identity.listMembers(g),
    },
    pollEvents: createPollsEventSink(),
    pollChannels: {
      getRestrictedChannels: async (g) => {
        const { opsChannelId, leadsChannelId } = await coordinator.getConfig(g);
        return { opsChannelId, leadsChannelId };
      },
    },
    // Like apps/api: poll-create as the caller; there is no Discord post to put up here.
    coordinatorPolls: {
      create: (caller, input, channelId) =>
        run(caller, 'poll-create', {
          ...input,
          ...(channelId ? { channelId } : {}),
        }) as Promise<CommandResult<Poll>>,
      get: (g, id) => polls.getPoll(g, id),
    },
    coordinator,
    tickSource,
    scheduler: {
      // apps/api schedules Convex actions; here they run at once against the fake Discord.
      runTickNow: async (g) => {
        await runTick(tickPorts, g, Date.now());
      },
      // On the demo's clock, like the command that asked, so it finds the same next raid.
      sendTestDms: async (g, memberId) => {
        await sendTestDms(tickPorts, g, memberId, (options.now ?? (() => FIXTURE_NOW))());
      },
      sendReminderNow: async (g, eventId, memberId) => {
        await sendReminderNow(
          tickPorts,
          g,
          eventId,
          memberId,
          (options.now ?? (() => FIXTURE_NOW))(),
        );
      },
    },
  };
  const allCommands = [
    ...identityCommands,
    ...raidsCommands,
    ...lootCommands,
    ...progressCommands,
    ...pollsCommands,
    ...coordinatorCommands,
    ...siteCommands,
    ...applicationsCommands,
    ...agentCommands,
    ...armoryCommands,
    ...wishlistCommands,
  ];
  const mutatingCommands = new Set(allCommands.filter((c) => c.mutation).map((c) => c.name));
  const changeListeners = new Set<() => void>();
  const notifyChange = () => {
    for (const listener of [...changeListeners]) listener();
  };

  const registry = createGuildRegistry<FixtureDeps>({
    commands: allCommands,
    confirmSecret: 'development-fixtures',
    now: options.now ?? (() => FIXTURE_NOW),
  });

  const isPreview = (result: CommandResult<unknown>): boolean =>
    Boolean(result.success && (result.data as { confirmToken?: string } | undefined)?.confirmToken);

  async function execute<T>(
    caller: Caller,
    name: string,
    input: unknown = {},
    confirmToken?: string,
  ): Promise<CommandResult<T>> {
    const result = (await registry.execute(
      { name, input, caller, confirmToken },
      deps,
    )) as CommandResult<T>;
    if (result.success && mutatingCommands.has(name) && !isPreview(result)) {
      notifyChange();
    }
    return result;
  }

  async function run<T>(caller: Caller, name: string, input: unknown = {}) {
    const first = await execute<T>(caller, name, input);
    const token = first.success
      ? (first.data as { confirmToken?: string } | undefined)?.confirmToken
      : undefined;
    if (!token) return first;
    return execute<T>(caller, name, input, token);
  }

  const host: FixtureHost = {
    guildId,
    deps,
    armoryIdle: () => armoryJobs,
    armoryDelayMs: 0,
    onChange(listener) {
      changeListeners.add(listener);
      return () => {
        changeListeners.delete(listener);
      };
    },
    discord,
    run,
    execute,
    system,
    callerFor: (member) => ({
      surface: 'web',
      guildId,
      tier: member.tier,
      memberId: member.id,
      discordId: member.discordId,
    }),
    member: (displayName) =>
      identity
        .listMembers(guildId)
        .then((all) => all.find((m) => m.displayName === displayName) ?? null),
  };
  return host;
}

/** A ui-kit command client that runs every call through the host as one caller. */
/**
 * The pages' client: no auto-confirm, so a destructive command shows its preview and waits for
 * the confirm token, exactly as it will against Convex. `watch` re-reads whenever any mutating
 * command commits on the host, matching Convex's live `commands:read` subscriptions.
 */
export function createHostClient(host: FixtureHost, caller: Caller): CommandClient {
  return {
    read: (name, input) => host.execute(caller, name, input ?? {}),
    run: (name, input, options) => host.execute(caller, name, input ?? {}, options?.confirmToken),
    watch<T>(
      name: string,
      input: unknown,
      onUpdate: (result: CommandResult<T>) => void,
      onError?: (error: Error) => void,
    ): Unsubscribe {
      let active = true;
      let seq = 0;
      const pull = () => {
        const read = ++seq;
        void host.execute<T>(caller, name, input ?? {}).then(
          (result) => {
            if (active && read === seq) onUpdate(result);
          },
          (err) => {
            if (active && read === seq)
              onError?.(err instanceof Error ? err : new Error(String(err)));
          },
        );
      };
      const stopListening = host.onChange(pull);
      pull();
      return () => {
        if (!active) return;
        active = false;
        stopListening();
      };
    },
  };
}
