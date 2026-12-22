// Battle.net sign-in in development: "Connect Battle.net" ends in a real browser navigation
// (window.location.href, same as production's round trip to Blizzard and back), which throws
// away every other fixture along with it. Nothing else in dev survives that reload either, but
// losing the one thing the whole flow is about would make it look broken, so the link, and the
// held sign-in the page claims on the way back, are kept in sessionStorage across the jump and
// gone the moment the tab closes.
import type { BattleNetStore } from '@vintage/armory/commands';
import type { BattleNetLink, BattleNetPending } from '@vintage/armory/contract';
import { createMemoryBattleNetStore } from '@vintage/armory/testing';

const STORAGE_KEY = 'vintage-fixtures:battlenet-links';
const PENDING_KEY = 'vintage-fixtures:battlenet-pending';

function read<T>(storageKey: string): Record<string, T> {
  try {
    return JSON.parse(sessionStorage.getItem(storageKey) ?? '{}');
  } catch {
    return {};
  }
}

function write<T>(storageKey: string, rows: Record<string, T>): void {
  try {
    sessionStorage.setItem(storageKey, JSON.stringify(rows));
  } catch {
    // Private tab or storage disabled: the connection just won't survive the redirect.
  }
}

const readPersisted = () => read<BattleNetLink>(STORAGE_KEY);
const writePersisted = (links: Record<string, BattleNetLink>) => write(STORAGE_KEY, links);

/** The memory `BattleNetStore`, backed by `sessionStorage` so it survives the connect redirect. */
export function createPersistedBattleNetStore(): BattleNetStore {
  const memory = createMemoryBattleNetStore();
  const key = (guildId: string, memberId: string) => `${guildId}:${memberId}`;
  for (const link of Object.values(readPersisted())) {
    void memory.putLink(link);
  }
  return {
    getLink: memory.getLink,
    listLinksByAccount: memory.listLinksByAccount,
    // A refusal is kept at claim time, after the redirect back: memory is enough (#461).
    putRefusal: memory.putRefusal,
    getRefusal: memory.getRefusal,
    deleteRefusal: memory.deleteRefusal,
    async holdPending(pending, now) {
      const all = read<BattleNetPending>(PENDING_KEY);
      for (const [k, p] of Object.entries(all)) if (p.expiresAt <= now) delete all[k];
      all[key(pending.guildId, pending.claimId)] = { ...pending, id: pending.claimId };
      write(PENDING_KEY, all);
    },
    async takePending(guildId, claimId) {
      const all = read<BattleNetPending>(PENDING_KEY);
      const held = all[key(guildId, claimId)] ?? null;
      delete all[key(guildId, claimId)];
      write(PENDING_KEY, all);
      return held;
    },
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
