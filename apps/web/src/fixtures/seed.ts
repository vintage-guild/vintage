// Seed the fixture host through commands only: members arrive by `member-sync` (as Discord
// would), add their characters themselves, a leader creates the raids, people answer, an
// officer points the coordinator at a channel and runs a tick, and a raid leader opens a poll.
import type { Member } from '@vintage/identity/contract';
import type { Poll } from '@vintage/polls/contract';
import {
  APPLICANTS,
  CHANNELS,
  type FixtureMember,
  MEMBERS,
  MORE_POLLS,
  POLL,
  RAIDS,
  ROLE_IDS,
} from './data';
import type { FixtureHost } from './host';
import { GEAR_LISTS, gargulExport } from './loot';
import { seedRecap } from './recap';
import { fixtureCatalog, fixtureRecipeDetails, fixtureRosterSync, fixtureSurname } from './roster';

const discordIdOf = (m: FixtureMember) =>
  `2${String([...m.name].reduce((n, c) => n * 31 + c.charCodeAt(0), 7)).padStart(16, '0')}`;

async function must<T>(promise: Promise<{ success: boolean; data?: T; error?: unknown }>) {
  const result = await promise;
  if (!result.success) throw new Error(`fixture seed failed: ${JSON.stringify(result.error)}`);
  return result.data as T;
}

/** The other roles some fixture characters also play, by class and spec. */
const FIXTURE_ALSO: Record<string, ('tank' | 'healer' | 'melee' | 'ranged')[]> = {
  'warrior:protection': ['melee'],
  'warrior:arms': ['tank'],
  'warrior:fury': ['tank'],
  'paladin:holy': ['tank', 'melee'],
  'druid:restoration': ['ranged', 'melee'],
  'shaman:restoration': ['ranged'],
};

const fixtureAlsoRoles = (cls: string, spec: string) => FIXTURE_ALSO[`${cls}:${spec}`] ?? [];

const fixtureRoleIds = (m: (typeof MEMBERS)[number]) => [
  ROLE_IDS[m.rank],
  ...(m.raidsAsOno ? [ROLE_IDS['ono-raider']] : []),
];

export async function seedFixtures(host: FixtureHost): Promise<void> {
  const members = new Map<string, Member>();
  const characters = new Map<string, string>();
  const memberNamed = (name: string) => {
    const member = members.get(name);
    if (!member) throw new Error(`fixture seed: no member ${name}`);
    return member;
  };

  for (const m of MEMBERS) {
    await must(
      host.run(host.system, 'member-sync', {
        discordId: discordIdOf(m),
        displayName: m.name,
        inServer: true,
        roleIds: fixtureRoleIds(m),
      }),
    );
    const member = await host.member(m.name);
    if (!member) throw new Error(`fixture seed: ${m.name} did not sync`);
    members.set(m.name, member);
    const character = await must<{ id: string }>(
      host.run(host.callerFor(member), 'character-add', {
        name: m.character ?? m.name,
        class: m.class,
        spec: m.spec,
        alsoRoles: fixtureAlsoRoles(m.class, m.spec),
        isMain: true,
      }),
    );
    characters.set(m.name, character.id);
  }

  await seedArmory(host, memberNamed, characters);

  const leader = memberNamed('Stridulent');
  for (const raid of RAIDS) {
    const event = await must<{ id: string }>(
      host.run(host.callerFor(leader), 'raid-create', {
        name: raid.name,
        instance: raid.instance,
        size: raid.size,
        startsAt: raid.startsAt,
        notes: raid.notes,
      }),
    );
    const answers = [
      ...raid.going.map((name) => [name, 'accepted'] as const),
      ...raid.tentative.map((name) => [name, 'tentative'] as const),
    ];
    for (const [name, status] of answers) {
      const member = members.get(name);
      const characterId = characters.get(name);
      if (!member || !characterId) continue;
      await must(
        host.run(host.callerFor(member), 'signup-set', {
          eventId: event.id,
          characterId,
          status,
        }),
      );
    }
  }

  // The coordinator: an officer sets the channels, a leader runs a tick. The posts land in
  // the host's fake Discord; the actions it logs are what the home page's feed shows.
  await must(
    host.run(host.system, 'coordinator-config-set', {
      signupChannelId: CHANNELS.signups,
      opsChannelId: CHANNELS.ops,
      recapPost: true,
      recapPostTimeZone: 'America/Chicago',
      recapChannelId: CHANNELS.news,
    }),
  );
  await must(host.run(host.callerFor(leader), 'coordinator-run'));

  // A poll for raiders and up, with most of them already voting.
  const poll = await must<Poll>(
    host.run(host.callerFor(memberNamed(POLL.createdBy)), 'poll-create', {
      question: POLL.question,
      description: POLL.description,
      options: [...POLL.options],
      eligibleTier: 'raider',
      closesAt: POLL.closesAt,
      tags: ['off-night'],
    }),
  );
  for (const [name, choice] of POLL.votes) {
    const option = poll.options[choice];
    if (!option) continue;
    await must(
      host.run(host.callerFor(memberNamed(name)), 'vote-cast', {
        pollId: poll.id,
        choices: [option.id],
      }),
    );
  }

  await seedMorePolls(host, memberNamed);
  await seedLoot(host, memberNamed, characters);

  // Open applications for the quarters' desk, each from the applicant's own Discord account.
  for (const { discordId, ...application } of APPLICANTS) {
    await must(
      host.run(
        { surface: 'web', guildId: host.guildId, tier: 'public', discordId },
        'application-submit',
        application,
      ),
    );
  }

  // The raid nights the calendar's "Raid nights are…" line reads. Made after the tick, so the
  // raids seeded above stay the whole calendar.
  await must(
    host.run(host.callerFor(leader), 'schedule-create', {
      name: 'Raid night',
      instance: "Onyxia's Lair",
      size: 40,
      weekdays: ['wed', 'thu'],
      time: '20:00',
      timeZone: 'America/New_York',
    }),
  );

  await seedRecap(host, (name) => memberNamed(name).id);
}

/**
 * Armory links and the guild roster. Bloodfen (the default persona) and the raiders and up have
 * linked their mains, so the roster shows their Discord names; recruits and members haven't.
 */
async function seedArmory(
  host: FixtureHost,
  memberNamed: (name: string) => Member,
  characters: ReadonlyMap<string, string>,
): Promise<void> {
  for (const m of MEMBERS) {
    if (m.rank === 'recruit' || m.rank === 'member') continue;
    // Bloodfen's registered "Bloodfen Il" carries its surname.
    const surname = m.character ? {} : { surname: fixtureSurname(m) };
    await must(
      host.run(host.callerFor(memberNamed(m.name)), 'armory-link', {
        characterId: characters.get(m.name),
        ...surname,
      }),
    );
  }
  await host.armoryIdle();
  // The guild roster, as one sync of Blizzard's in-game roster and the armory would record it.
  await must(host.run(host.system, 'armory-guild-roster-record', fixtureRosterSync()));
  // The recipe catalog, as the daily catalog sync would record it from Blizzard's game data.
  for (const profession of fixtureCatalog()) {
    await must(host.run(host.system, 'armory-catalog-record', profession));
  }
  await must(
    host.run(host.system, 'armory-recipe-detail-record', { details: fixtureRecipeDetails() }),
  );
}

/** Two raids of Gargul loot, as an officer would import them, and two BIS lists. */
async function seedLoot(
  host: FixtureHost,
  memberNamed: (name: string) => Member,
  characters: ReadonlyMap<string, string>,
): Promise<void> {
  const officer = host.callerFor(memberNamed('Stridulent'));
  await must(host.run(officer, 'gargul-import', { exportString: gargulExport() }));
  for (const [name, picks] of Object.entries(GEAR_LISTS)) {
    await must(
      host.run(host.callerFor(memberNamed(name)), 'gear-set', {
        characterId: characters.get(name),
        picks,
      }),
    );
  }
}

/** The other polls: a closed result, an officers-only vote, and an open ranked poll. */
async function seedMorePolls(
  host: FixtureHost,
  memberNamed: (name: string) => Member,
): Promise<void> {
  for (const extra of MORE_POLLS) {
    const creator = host.callerFor(memberNamed(extra.createdBy));
    const made = await must<Poll>(
      host.run(creator, 'poll-create', {
        question: extra.question,
        options: [...extra.options],
        method: extra.method,
        eligibleTier: extra.eligibleTier,
        anonymous: extra.anonymous ?? false,
        resultsVisible: extra.resultsVisible ?? 'live',
        closesAt: POLL.closesAt,
      }),
    );
    for (const [name, picks] of extra.votes) {
      const choices = picks.map((i) => made.options[i]?.id).filter((id): id is string => !!id);
      await must(
        host.run(host.callerFor(memberNamed(name)), 'vote-cast', { pollId: made.id, choices }),
      );
    }
    if (extra.closed) await must(host.run(creator, 'poll-close', { pollId: made.id }));
  }
}
