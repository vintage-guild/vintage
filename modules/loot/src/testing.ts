import type { LootMethodRegistry } from '@vintage/loot-core';
import type {
  GargulAward,
  LootAward,
  LootCharacter,
  LootDrop,
  LootImportedAward,
  LootItemDetails,
  LootMethodConfigRecord,
  LootTier,
} from './contract';
import { oldestFirst } from './domain/bis-ledger';
import type { LootDeps, LootRaidContext, LootRaidReader, LootStore } from './store';

/** In-memory LootStore for tests. Same behavior contract as the Convex component. */
export function createMemoryLootStore(): LootStore & {
  drops: Map<string, LootDrop>;
  methodConfigs: Map<string, LootMethodConfigRecord>;
  awards: Map<string, LootAward>;
  importedAwards: Map<string, LootImportedAward>;
} {
  const drops = new Map<string, LootDrop>();
  const methodConfigs = new Map<string, LootMethodConfigRecord>();
  const awards = new Map<string, LootAward>();
  const importedAwards = new Map<string, LootImportedAward>();
  const gargulAwards = new Map<string, GargulAward>();
  const tiers = new Map<string, LootTier & { guildId: string }>();
  const items = new Map<string, { guildId: string; item: LootItemDetails }>();
  let seq = 0;

  const forRaid = (guildId: string, eventId: string) =>
    [...drops.values()]
      .filter((d) => d.guildId === guildId && d.eventId === eventId)
      .sort((a, b) => a.at - b.at);

  const configKey = (guildId: string, methodId: string) => `${guildId}::${methodId}`;

  return {
    drops,
    methodConfigs,
    awards,
    importedAwards,
    async listDrops(guildId, eventId) {
      return forRaid(guildId, eventId);
    },
    async replaceDrops(guildId, eventId, inputs, subRaid = null) {
      for (const d of forRaid(guildId, eventId)) {
        if (d.subRaid === subRaid) drops.delete(d.id);
      }
      for (const input of inputs) {
        const drop = { ...input, id: `drop_${++seq}`, guildId, eventId, subRaid };
        drops.set(drop.id, drop);
      }
      return forRaid(guildId, eventId);
    },
    async getMethodConfig(guildId, methodId) {
      return methodConfigs.get(configKey(guildId, methodId)) ?? null;
    },
    async listMethodConfigs(guildId) {
      return [...methodConfigs.values()].filter((c) => c.guildId === guildId);
    },
    async upsertMethodConfig(input) {
      const key = configKey(input.guildId, input.methodId);
      const existing = methodConfigs.get(key);
      const record: LootMethodConfigRecord = {
        ...input,
        id: existing?.id ?? `cfg_${++seq}`,
      };
      methodConfigs.set(key, record);
      return record;
    },
    async listAwards(guildId, filter = {}) {
      const cap = filter.limit ?? 50;
      const rows = [...awards.values()]
        .filter((a) => {
          if (a.guildId !== guildId) return false;
          if (filter.eventId && a.eventId !== filter.eventId) return false;
          if (filter.characterId && a.characterId !== filter.characterId) return false;
          return true;
        })
        .sort((a, b) => b.awardedAt - a.awardedAt || b.id.localeCompare(a.id));
      return rows.slice(0, cap);
    },
    async insertAward(input) {
      const award: LootAward = { ...input, id: `award_${++seq}` };
      awards.set(award.id, award);
      return award;
    },
    async listImportedAwards(guildId, filter = {}) {
      return [...importedAwards.values()]
        .filter(
          (a) =>
            a.guildId === guildId &&
            (!filter.eventId || a.eventId === filter.eventId) &&
            (!filter.characterId || a.characterId === filter.characterId),
        )
        .sort((a, b) => b.awardedAt - a.awardedAt || b.id.localeCompare(a.id))
        .slice(0, filter.limit ?? 50);
    },
    async replaceImportedAwards(guildId, eventId, inputs, subRaid = null) {
      for (const a of [...importedAwards.values()]) {
        if (a.guildId === guildId && a.eventId === eventId && a.subRaid === subRaid) {
          importedAwards.delete(a.id);
        }
      }
      for (const input of inputs) {
        const award = { ...input, id: `imported_${++seq}`, guildId, eventId, subRaid };
        importedAwards.set(award.id, award);
      }
      return [...importedAwards.values()].filter(
        (a) => a.guildId === guildId && a.eventId === eventId,
      ).length;
    },
    async listGargulAwards(guildId, { from = 0, to = Number.POSITIVE_INFINITY } = {}) {
      return [...gargulAwards.values()]
        .filter((a) => a.guildId === guildId && a.awardedAt >= from && a.awardedAt < to)
        .sort(oldestFirst);
    },
    async getGargulAwards(guildId, refs) {
      return [...gargulAwards.values()].filter(
        (a) => a.guildId === guildId && refs.includes(a.ref),
      );
    },
    async saveGargulAwards(guildId, list) {
      for (const award of list) gargulAwards.set(`${guildId}::${award.ref}`, { ...award, guildId });
    },
    async listTiers(guildId) {
      return [...tiers.values()]
        .filter((t) => t.guildId === guildId)
        .sort((a, b) => a.startsAt - b.startsAt)
        .map(({ guildId: _g, ...tier }) => tier);
    },
    async insertTier(guildId, input) {
      const tier = { ...input, id: `tier_${++seq}` };
      tiers.set(tier.id, { ...tier, guildId });
      return tier;
    },
    async updateTier(guildId, tier) {
      if (tiers.get(tier.id)?.guildId !== guildId) throw new Error(`No tier ${tier.id}`);
      tiers.set(tier.id, { ...tier, guildId });
      return tier;
    },
    async listItems(guildId) {
      return [...items.values()].filter((row) => row.guildId === guildId).map(({ item }) => item);
    },
    async putItems(guildId, list) {
      for (const item of list) items.set(`${guildId}::${item.itemId}`, { guildId, item });
    },
  };
}

export interface MemoryLootRaidReader extends LootRaidReader {
  raids: Map<string, LootRaidContext>;
  putRaid(guildId: string, raid: LootRaidContext): void;
  /** What `listRaids` answers from, for every guild. */
  schedule: { name: string; startsAt: number }[];
}

export function createMemoryLootRaidReader(): MemoryLootRaidReader {
  const raids = new Map<string, LootRaidContext>();
  const key = (guildId: string, eventId: string) => `${guildId}::${eventId}`;
  const schedule: { name: string; startsAt: number }[] = [];
  return {
    raids,
    schedule,
    async listRaids(_guildId, { from, to }) {
      return schedule
        .filter((raid) => raid.startsAt >= from && raid.startsAt < to)
        .sort((a, b) => a.startsAt - b.startsAt);
    },
    putRaid(guildId, raid) {
      raids.set(key(guildId, raid.eventId), raid);
    },
    async getRaidContext(guildId, eventId) {
      return raids.get(key(guildId, eventId)) ?? null;
    },
  };
}

export function createMemoryLootDeps(options?: {
  lootMethods?: LootMethodRegistry;
  characters?: LootCharacter[];
}): LootDeps & {
  loot: ReturnType<typeof createMemoryLootStore>;
  lootRaids: MemoryLootRaidReader;
} {
  return {
    loot: createMemoryLootStore(),
    lootRaids: createMemoryLootRaidReader(),
    lootPeople: { listCharacters: async () => options?.characters ?? [] },
    ...(options?.lootMethods ? { lootMethods: options.lootMethods } : {}),
  };
}
