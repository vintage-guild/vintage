// Battle.net sign-in in development: "Connect Battle.net" ends in a real browser navigation
// (window.location.href, same as production's round trip to Blizzard and back), which throws
// away every other fixture along with it. Nothing else in dev survives that reload either, but
// losing the one thing the whole flow is about would make it look broken, so this one link is
// kept in sessionStorage across the jump and gone the moment the tab closes.
import type { BattleNetStore } from '@vintage/armory/commands';
import type { BattleNetLink } from '@vintage/armory/contract';
import { createMemoryBattleNetStore } from '@vintage/armory/testing';

const STORAGE_KEY = 'vintage-fixtures:battlenet-links';

function readPersisted(): Record<string, BattleNetLink> {
  try {
    return JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? '{}');
  } catch {
    return {};
  }
}

function writePersisted(links: Record<string, BattleNetLink>): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(links));
  } catch {
    // Private tab or storage disabled: the connection just won't survive the redirect.
  }
}

/** The memory `BattleNetStore`, backed by `sessionStorage` so it survives the connect redirect. */
export function createPersistedBattleNetStore(): BattleNetStore {
  const memory = createMemoryBattleNetStore();
  const key = (guildId: string, memberId: string) => `${guildId}:${memberId}`;
  for (const link of Object.values(readPersisted())) {
    void memory.putLink(link);
  }
  return {
    getLink: memory.getLink,
    async putLink(link) {
      const saved = await memory.putLink(link);
      const all = readPersisted();
      all[key(saved.guildId, saved.memberId)] = saved;
      writePersisted(all);
      return saved;
    },
    async deleteLink(guildId, memberId) {
      await memory.deleteLink(guildId, memberId);
      const all = readPersisted();
      delete all[key(guildId, memberId)];
      writePersisted(all);
    },
  };
}
