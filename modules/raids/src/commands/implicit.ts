// Opt-out attendance (second-guild plan, workstream D): a guild where everyone of the raiding
// ranks is expected at every raid and only posts when they're out. The coordinator decides who is
// expected (its config) and runs this on every tick; raids keeps a real signup for each of them,
// flagged `implicit`, so every reader (the card, the Tonight board, comp, the invite list, the
// export check) sees them as in without knowing about the mode.
import { success } from '@vintage/guild-kit';
import type { Character } from '@vintage/identity/contract';
import { z } from 'zod';
import {
  type Absence,
  type LateMinutes,
  type RaidEvent,
  resolveAbsenceCoverage,
  type Signup,
  takesImplicit,
} from '../contract';
import { command, type RaidsDeps } from '../store';
import { eventNotFound, raidClosed } from './shared';

/** What an expected member's implicit signup should say: in, in but late, or nothing (away). */
type Implicit = { status: 'accepted' | 'late'; lateMinutes: LateMinutes | null } | null;

/** The answer an absence leaves an expected member with for this raid. */
export function implicitAnswer(absences: readonly Absence[], startsAt: number): Implicit {
  const { coverage } = resolveAbsenceCoverage(absences, startsAt);
  if (coverage === 'away') return null;
  if (coverage) return { status: 'late', lateMinutes: coverage.lateMinutes };
  return { status: 'accepted', lateMinutes: null };
}

/** The character an implicit signup plays: the main, else the only one; null otherwise. */
export function implicitCharacter(characters: readonly Character[]): Character | null {
  return characters.find((c) => c.isMain) ?? (characters.length === 1 ? characters[0]! : null);
}

interface SyncResult {
  added: string[];
  updated: string[];
  removed: string[];
  /** Expected members a leader took off this raid (`roster-remove`), left out until restored. */
  held: string[];
  /** Expected members the sync couldn't count in, and why. */
  skipped: { memberId: string; reason: 'no-character' | 'no-main' }[];
}

async function addImplicit(
  deps: RaidsDeps,
  event: RaidEvent,
  memberId: string,
  answer: NonNullable<Implicit>,
  at: number,
): Promise<{ added: Signup } | { skipped: SyncResult['skipped'][number]['reason'] }> {
  const characters = await deps.members.listCharacters(event.guildId, memberId);
  if (!characters.length) return { skipped: 'no-character' };
  const character = implicitCharacter(characters);
  if (!character) return { skipped: 'no-main' };
  const added = await deps.raids.insertSignup({
    guildId: event.guildId,
    eventId: event.id,
    memberId,
    characterId: character.id,
    characterName: character.name,
    ...(character.realm ? { characterRealm: character.realm } : {}),
    class: character.class,
    spec: character.spec,
    role: character.role,
    rolePicked: character.rolePicked ?? false,
    alsoRoles: character.alsoRoles,
    status: answer.status,
    lateMinutes: answer.lateMinutes,
    note: null,
    signedUpAt: at,
    updatedAt: at,
    // Nobody answered: the bot counted them in.
    updatedBy: null,
    roster: 'pending',
    group: null,
    queued: false,
    promotedAt: null,
    implicit: true,
  });
  return { added };
}

/** Existing implicit signups: removed when no longer expected or now away, else kept current. */
async function reconcileImplicit(
  deps: RaidsDeps,
  event: RaidEvent,
  signups: readonly Signup[],
  expected: ReadonlySet<string>,
  answerFor: (memberId: string) => Implicit,
  at: number,
  result: SyncResult,
): Promise<void> {
  for (const signup of signups) {
    if (!signup.implicit) continue;
    const answer = expected.has(signup.memberId) ? answerFor(signup.memberId) : null;
    if (!answer) {
      await deps.raids.deleteSignup(event.guildId, signup.id);
      result.removed.push(signup.characterName);
    } else if (answer.status !== signup.status || answer.lateMinutes !== signup.lateMinutes) {
      await deps.raids.updateSignup(event.guildId, signup.id, {
        ...answer,
        updatedAt: at,
        // The member's own answer changed, so a leader's earlier move no longer owns it.
        updatedBy: null,
      });
      result.updated.push(signup.characterName);
    }
  }
}

/** Expected members with no signup and no absence covering the raid: counted in. */
async function addMissing(
  deps: RaidsDeps,
  event: RaidEvent,
  signups: readonly Signup[],
  expected: ReadonlySet<string>,
  answerFor: (memberId: string) => Implicit,
  at: number,
  result: SyncResult,
): Promise<void> {
  const answered = new Set(signups.map((s) => s.memberId));
  for (const memberId of expected) {
    if (answered.has(memberId)) continue;
    const answer = answerFor(memberId);
    if (!answer) continue;
    const out = await addImplicit(deps, event, memberId, answer, at);
    if ('added' in out) result.added.push(out.added.characterName);
    else result.skipped.push({ memberId, reason: out.skipped });
  }
}

export const signupImplicitSync = command({
  name: 'signup-implicit-sync',
  description:
    'Opt-out attendance: count the given expected members in for a guild raid. Each one with no ' +
    'answer gets a signup flagged implicit (accepted, or late on a weekly late night) for their ' +
    'main or only character, unless an absence covers the raid. Implicit signups whose member is ' +
    'no longer expected or is now away are removed; answering (signup-set) makes a signup the ' +
    "member's own, which this never touches. Members a leader removed (roster-remove) stay out " +
    'until they answer or roster-restore clears the mark. The coordinator runs it on every ' +
    'tick (system only: it trusts the member list it is given).',
  tier: 'officer',
  systemOnly: true,
  mutation: true,
  input: z.object({
    eventId: z.string().min(1),
    /** Who is expected at every raid (the coordinator's expected ranks). */
    memberIds: z.array(z.string().min(1)).max(1000),
  }),
  handler: async ({ eventId, memberIds }, { guildId, deps, now }) => {
    const at = now();
    const event = await deps.raids.getEvent(guildId, eventId);
    if (!event) return eventNotFound();
    if (event.status !== 'open' && event.status !== 'locked') {
      return raidClosed(event);
    }
    const result: SyncResult = { added: [], updated: [], removed: [], held: [], skipped: [] };
    if (!takesImplicit(event) || event.startsAt <= at) {
      return success(result, { reasoning: `${event.name}: nobody is counted in implicitly` });
    }
    // A leader's roster-remove sticks for this raid (#508): those members aren't expected here.
    const removed = new Set((event.removedMembers ?? []).map((r) => r.memberId));
    result.held = memberIds.filter((id) => removed.has(id));
    const expected = new Set(memberIds.filter((id) => !removed.has(id)));
    const [signups, absences] = await Promise.all([
      deps.raids.listSignups(guildId, eventId),
      deps.raids.listAbsences(guildId, { activeOnly: true }),
    ]);
    const answerFor = (memberId: string) =>
      implicitAnswer(
        absences.filter((a) => a.memberId === memberId),
        event.startsAt,
      );
    await reconcileImplicit(deps, event, signups, expected, answerFor, at, result);
    await addMissing(deps, event, signups, expected, answerFor, at, result);
    const changed = result.added.length + result.updated.length + result.removed.length;
    return success(result, {
      reasoning: changed
        ? `${event.name}: ${result.added.length} counted in, ${result.updated.length} updated, ` +
          `${result.removed.length} removed`
        : `${event.name}: nothing to change`,
    });
  },
});
