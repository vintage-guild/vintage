import { z } from 'zod';
import { ALL_CLASSES, GAME_FLAVORS, ROLES } from './index';
import { RAID_DIFFICULTIES } from './raid-catalog';

export const gameFlavorSchema = z.enum(GAME_FLAVORS);

export const roleSchema = z.enum(ROLES);

export const classSchema = z.enum(ALL_CLASSES);

export const raidDifficultySchema = z.enum(RAID_DIFFICULTIES);

/**
 * Character names on WoW: Forever: a first name of 2–12 letters and, since Forever gives
 * characters first and last names, an optional last name of 1–12 letters after one space
 * ("Bloodfen Il"). Capitalization is normalized by `normalizeCharacterName`.
 */
export const characterNameSchema = z
  .string()
  .trim()
  .regex(
    /^\p{L}{2,12}( \p{L}{1,12})?$/u,
    'a first name of 2–12 letters, then an optional last name',
  );

/**
 * A retail realm as a member types it ("Area 52", "Kel'Thuzad") or as Blizzard slugs it
 * (`area-52`). WoW: Forever has no realms. Store it as `realmSlug`.
 */
export const realmSchema = z
  .string()
  .trim()
  .regex(/^[\p{L}\p{N}][\p{L}\p{N}'’ -]{0,47}$/u, 'a realm name, like Terenas or Area 52');
