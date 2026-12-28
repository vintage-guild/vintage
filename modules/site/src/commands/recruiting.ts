import { error, success } from '@vintage/guild-kit';
import { classInFlavor, classRoles, DEFAULT_GAME_FLAVOR, flavorData } from '@vintage/wow-data';
import { classSchema } from '@vintage/wow-data/schemas';
import { z } from 'zod';
import {
  byNeed,
  NEED_LEVELS,
  NEED_ROLES,
  RECRUITING_LIMITS,
  type Recruiting,
  starterRecruiting,
} from '../contract';
import { command, type SiteDeps, type StoredRecruiting } from '../store';

const toRecruiting = (
  stored: StoredRecruiting | null,
  deps: Pick<SiteDeps, 'gameFlavor'>,
): Recruiting =>
  stored
    ? {
        headline: stored.headline,
        pitch: stored.pitch,
        needs: byNeed(stored.needs),
        updatedAt: stored.updatedAt,
      }
    : starterRecruiting(deps.gameFlavor);

export const recruitingGet = command({
  name: 'recruiting-get',
  description:
    'What the website’s recruiting band says: the headline, the pitch, and each line the ' +
    'guild is recruiting: a class, the role it’s wanted for (or any), special notes (`specs`, ' +
    'free text, empty for none), and ' +
    'how much (high, medium, low, closed). ' +
    '`updatedAt` is null while it still shows the starter text no officer has saved.',
  tier: 'public',
  input: z.object({}),
  handler: async (_input, { guildId, deps }) =>
    success(toRecruiting(await deps.site.getRecruiting(guildId), deps)),
});

const needSchema = z.object({
  wowClass: classSchema,
  role: z.enum(NEED_ROLES).default('any'),
  specs: z.string().trim().max(RECRUITING_LIMITS.specs).default(''),
  need: z.enum(NEED_LEVELS),
});

export const recruitingSet = command({
  name: 'recruiting-set',
  description:
    'Change the website’s recruiting band. Give any of: `headline`, `pitch`, and `needs` (the ' +
    'whole list, one row per class and role; the band sorts high, medium, low, closed, keeping ' +
    'your order within each): wowClass, role (tank | healer | melee | ranged, one the class ' +
    'plays, or any; default any), specs as the line’s special notes (free text like "restoration" ' +
    'or "can also off-tank"; empty for none, the default), need ' +
    'high | medium | low | closed. What you leave out stays as it is. Answers the band as it ' +
    'now reads.',
  tier: 'officer',
  mutation: true,
  input: z.object({
    headline: z.string().trim().min(1).max(RECRUITING_LIMITS.headline).optional(),
    pitch: z.string().trim().min(1).max(RECRUITING_LIMITS.pitch).optional(),
    needs: z.array(needSchema).max(RECRUITING_LIMITS.needs).optional(),
  }),
  handler: async (input, { caller, guildId, deps, now }) => {
    if (input.headline === undefined && input.pitch === undefined && input.needs === undefined) {
      return error('NOTHING_TO_CHANGE', 'Give a headline, a pitch, or the needs', {
        suggestion: 'Read the band with recruiting-get, then send the fields to change',
        retryable: false,
      });
    }
    const flavor = deps.gameFlavor ?? DEFAULT_GAME_FLAVOR;
    const foreign = (input.needs ?? []).find((n) => !classInFlavor(n.wowClass, flavor));
    if (foreign) {
      return error('INVALID_CLASS', `There are no ${foreign.wowClass} characters in this game`, {
        suggestion: `Pick one of ${flavorData(flavor).classNames.join(', ')}`,
        retryable: false,
      });
    }
    const unplayable = (input.needs ?? []).find(
      (n) => n.role !== 'any' && !classRoles(n.wowClass, flavor).includes(n.role),
    );
    if (unplayable) {
      return error('ROLE_NOT_PLAYED', `A ${unplayable.wowClass} can't play ${unplayable.role}`, {
        suggestion: `Pick one of ${classRoles(unplayable.wowClass, flavor).join(', ')}, or any`,
        retryable: false,
      });
    }
    const repeated = (input.needs ?? []).find(
      (n, i, all) => all.findIndex((m) => m.wowClass === n.wowClass && m.role === n.role) !== i,
    );
    if (repeated) {
      const which =
        repeated.role === 'any' ? repeated.wowClass : `${repeated.role} ${repeated.wowClass}`;
      return error('DUPLICATE_CLASS', `${which} is listed twice`, {
        suggestion: 'Give each class and role one row; put anything else in its special notes',
        retryable: false,
      });
    }
    const current = toRecruiting(await deps.site.getRecruiting(guildId), deps);
    const saved = await deps.site.putRecruiting({
      guildId,
      headline: input.headline ?? current.headline,
      pitch: input.pitch ?? current.pitch,
      needs: input.needs ?? current.needs,
      updatedAt: now(),
      updatedBy: caller.memberId ?? caller.surface,
    });
    const changed = (['headline', 'pitch', 'needs'] as const).filter((k) => input[k] !== undefined);
    return success(toRecruiting(saved, deps), {
      reasoning: `Updated the recruiting ${changed.join(', ')}`,
    });
  },
});
