// Looks up the items in the loot log that libs/loot-table doesn't have (recipes, shards, and gear
// first looted after the table was written): Blizzard's item API, then Wowhead's tooltip for what
// that leaves out. An import schedules `sync` (LootItemLookup in stores.ts) and the cron runs it
// hourly, which also covers awards from before this existed. Once per item, on the server: a
// visitor's browser only ever loads the icon.
//   npx convex run lootItems:sync

import { fetchItem, type ItemClients } from '@vintage/loot/commands';
import { v } from 'convex/values';
import { gameFlavor } from '../src/game-flavor';
import { internal } from './_generated/api';
import { internalAction, internalMutation, internalQuery } from './_generated/server';
import { armoryClient } from './armory';
import { runSystemCommand } from './commands';

export const pending = internalQuery({
  args: {},
  handler: (ctx) => runSystemCommand(ctx, 'loot-items-pending', {}),
});

export const record = internalMutation({
  args: { items: v.array(v.any()) },
  handler: (ctx, args) => runSystemCommand(ctx, 'loot-items-record', args),
});

const CONCURRENCY = 6;
/** Batches per run; the next run goes on where this one stopped. */
const MAX_BATCHES = 6;
const TIMEOUT_MS = 10_000;

/** Wowhead's tooltip JSON, or null when it has no such item. */
async function wowheadItem(itemId: number): Promise<unknown> {
  const game = gameFlavor() === 'retail' ? '' : 'forever/';
  const response = await fetch(`https://nether.wowhead.com/${game}tooltip/item/${itemId}`, {
    headers: { accept: 'application/json', 'user-agent': 'vintage-guild' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`answered ${response.status}`);
  return await response.json();
}

async function fetchItems(clients: ItemClients, itemIds: readonly number[]) {
  const fetched: Awaited<ReturnType<typeof fetchItem>>[] = [];
  for (let i = 0; i < itemIds.length; i += CONCURRENCY) {
    const batch = itemIds.slice(i, i + CONCURRENCY);
    fetched.push(...(await Promise.all(batch.map((id) => fetchItem(clients, id)))));
  }
  for (const { item, problems } of fetched) {
    if (problems.length) console.error(`loot items: ${item.itemId}: ${problems.join('; ')}`);
  }
  return fetched.map(({ item }) => item);
}

export const sync = internalAction({
  args: {},
  returns: v.null(),
  handler: async (ctx): Promise<null> => {
    const api = armoryClient();
    if (typeof api === 'string') console.error(`loot items: ${api}; asking Wowhead only`);
    const clients: ItemClients = {
      blizzard: typeof api === 'string' ? null : api,
      wowhead: wowheadItem,
    };
    for (let batch = 0; batch < MAX_BATCHES; batch++) {
      const due = await ctx.runQuery(internal.lootItems.pending, {});
      const { itemIds } = (due.data ?? { itemIds: [] }) as { itemIds: number[] };
      if (itemIds.length === 0) return null;
      const items = await fetchItems(clients, itemIds);
      const result = await ctx.runMutation(internal.lootItems.record, { items });
      if (!result.success) {
        console.error(`loot items: record refused: ${result.error?.message}`);
        return null;
      }
      const { recorded, unknown, refused } = result.data as {
        recorded: number;
        unknown: number[];
        refused: { itemId: unknown; issue: string }[];
      };
      console.log(`loot items: ${recorded - unknown.length} of ${itemIds.length} found`);
      if (unknown.length) console.error(`loot items: nobody knows ${unknown.join(', ')}`);
      for (const { itemId, issue } of refused) {
        console.error(`loot items: ${String(itemId)} refused: ${issue}`);
      }
      // Nothing written means the same items are still due.
      if (recorded === 0) return null;
    }
    return null;
  },
});
