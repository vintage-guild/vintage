// Adapts raids + identity stores to loot's read-only LootRaidReader port.
// Pure over ports so Convex (stores.ts) and the JTBD host resolve raid attendees identically.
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

/** The guild's characters for loot, with whose they are and whether that member raids. */
export function createLootPeople(
  identity: Pick<IdentityStore, 'listMembers' | 'listCharacters'>,
): LootPeople {
  return {
    async listCharacters(guildId) {
      const [members, characters] = await Promise.all([
        identity.listMembers(guildId),
        identity.listCharacters(guildId),
      ]);
      const byId = new Map(members.map((member) => [member.id, member]));
      return characters.flatMap((c) => {
        const member = byId.get(c.memberId);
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
  };
}
