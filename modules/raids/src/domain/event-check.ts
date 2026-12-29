import { type RoleTargets, totalRoleTargets } from '@vintage/comp-solver/types';
import { DIFFICULTY_LABELS, type GameFlavor, type RaidDifficulty } from '@vintage/wow-data';
import {
  AKind,
  aKind,
  type EventKind,
  instanceOptional,
  KEYSTONE_LEVEL_MAX,
  KEYSTONE_LEVEL_MIN,
  KIND_LABELS,
  kindInFlavor,
  kindsFor,
  sizeFits,
  sizesText,
} from './kinds';

interface EventDetails {
  kind: EventKind;
  instance: string;
  size: number | null;
  difficulty?: RaidDifficulty | null;
  keystoneLevel?: number | null;
  roleTargets: RoleTargets | null;
}

/** Check the resolved event before offering a vote or saving a raid or schedule. */
export function eventProblem(flavor: GameFlavor, event: EventDetails) {
  const { kind, difficulty, keystoneLevel } = event;
  if (!kindInFlavor(kind, flavor)) {
    return {
      code: 'KIND_NOT_IN_GAME',
      message: `${KIND_LABELS[kind]} isn't in this guild's game`,
      suggestion: `Use one of ${kindsFor(flavor).join(', ')}`,
    };
  }
  if (difficulty && (flavor !== 'retail' || kind !== 'raid')) {
    return {
      code: 'DIFFICULTY_NOT_ALLOWED',
      message:
        flavor === 'retail'
          ? `Only a raid has a difficulty, not ${aKind(kind)}`
          : "This guild's raids have no difficulty",
      suggestion: 'Leave out difficulty',
    };
  }
  if (keystoneLevel && kind !== 'mythic-plus') {
    return {
      code: 'KEYSTONE_NOT_ALLOWED',
      message: 'Only a Mythic+ run has a keystone level',
      suggestion: `Leave out keystoneLevel, or use kind "mythic-plus" (+${KEYSTONE_LEVEL_MIN} to +${KEYSTONE_LEVEL_MAX})`,
    };
  }
  return eventCapacityProblem(flavor, event);
}

/** Applying a raid type changes only the size and instance. Keep the existing role targets. */
export function eventCapacityProblem(flavor: GameFlavor, event: EventDetails) {
  const { kind, size, instance, difficulty = null, roleTargets } = event;
  if (!sizeFits(kind, size, flavor, difficulty)) {
    const what = size === null ? 'have no size' : `be ${size} players`;
    const which = difficulty ? `A ${DIFFICULTY_LABELS[difficulty]} ${kind}` : AKind(kind);
    return {
      code: 'SIZE_NOT_ALLOWED',
      message: `${which} can't ${what}`,
      suggestion: `Use a size of ${sizesText(kind, flavor, difficulty)} for ${aKind(kind)}, or pick kind "other"`,
    };
  }
  if (!instance && !instanceOptional(kind)) {
    return {
      code: 'INSTANCE_REQUIRED',
      message: `${AKind(kind)} needs an instance`,
      suggestion: 'Give the instance, e.g. Molten Core, or pick kind "other"',
    };
  }
  if (roleTargets && size !== null && totalRoleTargets(roleTargets) > size) {
    return {
      code: 'ROLE_TARGETS_TOO_BIG',
      message: `Role targets add up to more than ${size}`,
      suggestion: 'Lower the role targets so they fit the size',
    };
  }
  return null;
}
