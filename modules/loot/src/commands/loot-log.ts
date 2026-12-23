import { error, success } from '@vintage/guild-kit';
import { z } from 'zod';
import type { GargulAward, LootLog } from '../contract';
import { oldestFirst, tierAt } from '../domain/bis-ledger';
import { nameKey } from '../domain/gargul-export';
import { nightOf } from '../domain/night';
import { command } from '../store';
import { nightNames } from './gargul';
import { loadTiers } from './tiers';

/** The class Gargul recorded with one of the character's rolls. */
const rolledClass = (awards: readonly GargulAward[], key: string) =>
  awards.flatMap((award) => award.rolls).find((roll) => roll.class && nameKey(roll.player) === key)
    ?.class ?? null;

export const lootLogGet = command({
  name: 'loot-log-get',
  description:
    'Every item one character won in Gargul, by raid tier, newest first: the item, the raid, when, ' +
    'and what they won it with. Takes the character’s name; "First-Last" works too.',
  tier: 'raider',
  input: z.object({ name: z.string().trim().min(2).max(48) }),
  handler: async ({ name }, { guildId, deps, brand }) => {
    const key = nameKey(name);
    const [awards, characters, tiers] = await Promise.all([
      deps.loot.listGargulAwards(guildId),
      deps.lootPeople.listCharacters(guildId),
      loadTiers(deps, guildId),
    ]);
    const character = characters.find((c) => nameKey(c.name) === key);
    const won = awards
      .filter((award) => !award.removed && award.winner !== null && nameKey(award.winner) === key)
      .sort(oldestFirst)
      .reverse();
    const shownName = character?.name ?? won[0]?.winner;
    if (!shownName) {
      return error('CHARACTER_NOT_FOUND', `No loot recorded for ${name}.`, {
        suggestion: 'bis-slots-get lists the raiders with loot',
        retryable: false,
      });
    }
    const zone = brand.defaultTimeZone;
    const nights = [...new Set(won.map((award) => nightOf(award.awardedAt, zone)))].sort();
    const names = await nightNames(deps, guildId, nights, zone);
    const log: LootLog = {
      characterId: character?.id ?? null,
      name: shownName,
      class: character?.class ?? rolledClass(won, key),
      tiers: [...tiers].reverse().flatMap((tier) => {
        const entries = won
          .filter((award) => tierAt(tiers, award.awardedAt) === tier)
          .map((award) => {
            const night = nightOf(award.awardedAt, zone);
            return {
              ref: award.ref,
              itemId: award.itemId,
              itemName: award.itemName,
              rollType: award.rollType,
              wonAt: award.awardedAt,
              night,
              raidName: names.get(night) ?? null,
            };
          });
        return entries.length ? [{ id: tier.id, name: tier.name, entries }] : [];
      }),
    };
    return success(log, {
      reasoning: `${won.length} item${won.length === 1 ? '' : 's'} won by ${shownName}`,
    });
  },
});
