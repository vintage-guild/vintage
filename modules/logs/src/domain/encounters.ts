import { findBoss, raidsFor } from '@vintage/progress/contract';
import type { GameFlavor } from '@vintage/wow-data';

/**
 * Warcraft Logs' encounter ids for Forever's raids, read off its rankings pages on 2026-12-31. By
 * id because it names some bosses its own way ("Priestess of the Eclipse" is Anara Chillwind).
 */
const FOREVER_BOSSES: Readonly<Record<number, readonly [raidId: string, bossId: string]>> = {
  1084: ['onyxias-lair', 'onyxia'],
  3337: ['hyjal-summit', 'bandalar'],
  3338: ['hyjal-summit', 'old-gloomlurker'],
  3339: ['hyjal-summit', 'time-lost-battalion'],
  3340: ['hyjal-summit', 'sylvestris-dusksong'],
  3341: ['hyjal-summit', 'anara-chillwind'],
  3342: ['hyjal-summit', 'elder-minderel'],
  3343: ['hyjal-summit', 'tracker-stillwind'],
  3344: ['hyjal-summit', 'ancient-of-decay'],
  3345: ['hyjal-summit', 'gharalis'],
  3346: ['hyjal-summit', 'kathris'],
  3347: ['hyjal-summit', 'council-of-thorns'],
  3348: ['hyjal-summit', 'nythus'],
  3349: ['hyjal-summit', 'the-wild-king'],
  3483: ['barrow-deeps', 'well-of-sorrow'],
  3484: ['barrow-deeps', 'amethrax'],
  3485: ['barrow-deeps', 'ravus-and-darlissa'],
  3486: ['barrow-deeps', 'elder-tangleclaw'],
  3487: ['barrow-deeps', 'dellynar'],
  3488: ['barrow-deeps', 'umbrinoth'],
  3489: ['barrow-deeps', 'khalith'],
  3490: ['barrow-deeps', 'sonya-darkhallow'],
  3491: ['barrow-deeps', 'chillhowl'],
};
/** It lists some raids twice, the second time with ids this much higher (3349 and 53349). */
const ID_STEP = 50_000;

/** The guild's raid and boss for a Warcraft Logs encounter: by id, else by name. */
export function bossOf(
  encounter: { encounterId: number; name: string },
  flavor: GameFlavor = 'forever',
): { raidId: string | null; bossId: string | null } {
  const known = flavor === 'forever' ? FOREVER_BOSSES[encounter.encounterId % ID_STEP] : undefined;
  if (known) return { raidId: known[0], bossId: known[1] };
  const named = findBoss({ name: encounter.name }, raidsFor(flavor));
  return { raidId: named?.raid.id ?? null, bossId: named?.boss.id ?? null };
}
