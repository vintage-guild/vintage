// Adapts raids + identity stores to loot's read-only LootRaidReader port.
// Pure over ports so Convex (stores.ts) and the JTBD host resolve raid attendees identically.
import {
  type ArmoryStore,
  classFromArmory,
  expectedDiscordRank,
  type RosterStore,
} from '@vintage/armory/commands';
import { tierAllows } from '@vintage/guild-kit';
import type { IdentityStore } from '@vintage/identity/commands';
import type { LootPeople, LootRaidContext, LootRaidReader } from '@vintage/loot/commands';
import type { RaidAttendee } from '@vintage/loot/contract';
import type { RaidsStore } from '@vintage/raids/commands';
import type { RaidAttendance, Signup } from '@vintage/raids/contract';

function attendeeFromSignup(
  signup: Signup,
  rankByMember: ReadonlyMap<string, string | null>,
): RaidAttendee {
  return {
    characterId: signup.characterId,
    characterName: signup.characterName,
    memberId: signup.memberId,
    class: signup.class,
    spec: signup.spec,
    role: signup.role,
    alsoRoles: signup.alsoRoles,
    rank: rankByMember.get(signup.memberId) ?? null,
  };
}

function attendeeFromAttendance(
  row: RaidAttendance,
  signupByChar: ReadonlyMap<string, Signup>,
  rankByMember: ReadonlyMap<string, string | null>,
): RaidAttendee {
  const signup = row.characterId ? signupByChar.get(row.characterId) : undefined;
  const memberId = row.memberId ?? signup?.memberId ?? null;
  return {
    characterId: row.characterId ?? row.name,
    characterName: signup?.characterName ?? row.name,
    memberId,
    class: signup?.class ?? null,
    spec: signup?.spec ?? null,
    role: signup?.role ?? null,
    alsoRoles: signup?.alsoRoles ?? [],
    rank: memberId ? (rankByMember.get(memberId) ?? null) : null,
  };
}

export function createLootRaidReader(stores: {
  raids: Pick<RaidsStore, 'getEvent' | 'listEvents' | 'listSignups' | 'listAttendance'>;
  identity: Pick<IdentityStore, 'listMembers'>;
}): LootRaidReader {
  const { raids, identity } = stores;
  return {
    async listRaids(guildId, range) {
      const events = await raids.listEvents(guildId, range);
      return events
        .filter((event) => event.status !== 'cancelled')
        .map(({ name, startsAt }) => ({ name, startsAt }));
    },
    async getRaidContext(guildId, eventId): Promise<LootRaidContext | null> {
      const event = await raids.getEvent(guildId, eventId);
      if (!event) return null;
      const [signups, attendance, members] = await Promise.all([
        raids.listSignups(guildId, eventId),
        raids.listAttendance(guildId, eventId),
        identity.listMembers(guildId),
      ]);
      const rankByMember = new Map(members.map((m) => [m.id, m.rank]));
      const signupByChar = new Map(signups.map((s) => [s.characterId, s]));

      let attendees: RaidAttendee[];
      if (attendance.length > 0) {
        attendees = attendance.map((row) =>
          attendeeFromAttendance(row, signupByChar, rankByMember),
        );
      } else {
        const rostered = signups.filter((s) => s.roster === 'rostered');
        const active = rostered.length ? rostered : signups.filter((s) => s.status !== 'declined');
        attendees = active.map((s) => attendeeFromSignup(s, rankByMember));
      }

      return {
        eventId: event.id,
        name: event.name,
        lootMethodId: event.lootMethodId,
        attendees,
      };
    },
  };
}

/** The in-game ranks that raid. */
const RAIDING_RANKS: ReadonlySet<string> = new Set([
  'officer',
  'raider',
  'ono-raider',
  'flex-raider',
]);

const fullName = (c: { name: string; surname: string }) => [c.name, c.surname].join(' ').trim();
const nameKey = (name: string) => name.trim().toLowerCase();

/**
 * The guild's characters for loot. A character raids when its member does (their Discord rank), or
 * when the character itself has a raiding rank in game, so one nobody registered still counts. A
 * registered first name takes its surname from the armory link: loot has the game's full name.
 */
export function createLootPeople(
  identity: Pick<IdentityStore, 'listMembers' | 'listCharacters'>,
  armory: Pick<ArmoryStore, 'listLinks'>,
  roster: Pick<RosterStore, 'listEntries'>,
): LootPeople {
  return {
    async listCharacters(guildId) {
      const [members, characters, links, entries] = await Promise.all([
        identity.listMembers(guildId),
        identity.listCharacters(guildId),
        armory.listLinks(guildId),
        roster.listEntries(guildId),
      ]);
      const byId = new Map(members.map((member) => [member.id, member]));
      const linkOf = new Map(links.map((link) => [link.characterId, link]));
      const inGame = new Map(
        entries.map((entry) => [
          nameKey(fullName(entry)),
          { entry, raids: RAIDING_RANKS.has(expectedDiscordRank(entry.guildRank)) },
        ]),
      );
      const registered = characters.flatMap((c) => {
        const member = byId.get(c.memberId);
        if (!member) return [];
        const link = linkOf.get(c.id);
        const name = !/\s/.test(c.name.trim()) && link?.surname ? fullName(link) : c.name;
        return [
          {
            id: c.id,
            name,
            class: c.class,
            memberId: c.memberId,
            memberName: member.displayName,
            isMain: c.isMain,
            raids:
              (member.inServer && tierAllows(member.tier, 'raider')) ||
              (inGame.get(nameKey(name))?.raids ?? false),
          },
        ];
      });
      const known = new Set(registered.map((c) => nameKey(c.name)));
      const unregistered = [...inGame].flatMap(([key, { entry, raids }]) =>
        known.has(key)
          ? []
          : [
              {
                id: null,
                name: fullName(entry),
                class: classFromArmory(entry.className),
                memberId: null,
                memberName: null,
                isMain: false,
                raids,
              },
            ],
      );
      return [...registered, ...unregistered];
    },
  };
}
