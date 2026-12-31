import { success } from '@vintage/guild-kit';
import { findGearItem, LOOT_TABLE_QUALITIES, LOOT_TABLE_SLOTS } from '@vintage/loot-table';
import { z } from 'zod';
import { LOOT_ITEM_BATCH, type LootItemDetails } from '../contract';
import { ITEM_ICON_URL, ITEM_LIMITS } from '../domain/item-lookup';
import { command, type LootDeps, type LootStore } from '../store';

/** An item found with its icon is checked again after this long, for a patch that changed it. */
const REFRESH_MS = 30 * 24 * 3_600_000;
/** One not found, or without an icon: Forever's sources fill in as guilds loot new items. */
const RETRY_MS = 6 * 3_600_000;

const isDue = (item: LootItemDetails | undefined, at: number) =>
  !item || at - item.checkedAt >= (item.source && item.iconUrl ? REFRESH_MS : RETRY_MS);

/** The items looked up for this guild, by id, ones nobody knows included. */
export const loadItems = async (
  deps: { loot: Pick<LootStore, 'listItems'> },
  guildId: string,
): Promise<ReadonlyMap<number, LootItemDetails>> =>
  new Map((await deps.loot.listItems(guildId)).map((item) => [item.itemId, item]));

/**
 * Whether an award's item is looked up: the item table doesn't have it, or it was won as best in
 * slot, which the raid recap announces with its icon (the table has no icon Discord can load).
 */
const wantsLookup = (award: { itemId: number; rollType: string | null }) =>
  award.rollType === 'bis' || !findGearItem(award.itemId);

/** What was looked up about these awards' items that the table lacks, for a page to draw them. */
export function itemsOf(
  awards: readonly { itemId: number }[],
  items: ReadonlyMap<number, LootItemDetails>,
): LootItemDetails[] {
  const ids = new Set(awards.map((award) => award.itemId));
  return [...items.values()].filter(
    (item) => item.source !== null && ids.has(item.itemId) && !findGearItem(item.itemId),
  );
}

/** Items by id: name, quality, and boss from the item table first, the icon from the lookups. */
export async function itemFacts(
  deps: { loot: Pick<LootStore, 'listItems'> },
  guildId: string,
  itemIds: readonly number[],
) {
  const lookedUp = await loadItems(deps, guildId);
  return itemIds.map((itemId) => {
    const known = findGearItem(itemId);
    const found = lookedUp.get(itemId);
    const boss = known?.boss ?? found?.droppedBy ?? null;
    return {
      itemId,
      name: known?.itemName ?? found?.name ?? null,
      quality: known?.quality ?? found?.quality ?? null,
      iconUrl: found?.iconUrl ?? null,
      boss: boss === 'Trash or shared' ? null : boss,
      slot: known?.slot ?? found?.slot ?? null,
    };
  });
}

/** Starts a lookup when one of the awards' items wants one. */
export async function lookUpItems(
  deps: LootDeps,
  guildId: string,
  awards: readonly { itemId: number; rollType: string | null }[],
): Promise<void> {
  if (awards.some(wantsLookup)) await deps.lootItems?.lookUp(guildId);
}

export const lootItemsPending = command({
  name: 'loot-items-pending',
  description:
    'Items in the loot log that the item table doesn’t have, or that someone won as best in ' +
    'slot (the raid recap shows their icon), and that are due to be looked up: ' +
    'never asked about, still missing or without an icon after 6 hours, or a month old. Up to ' +
    `${LOOT_ITEM_BATCH}, ones never asked about first. Read by the item sync.`,
  tier: 'officer',
  systemOnly: true,
  input: z.object({}),
  handler: async (_input, { guildId, deps, now }) => {
    const [awards, items] = await Promise.all([
      deps.loot.listGargulAwards(guildId),
      loadItems(deps, guildId),
    ]);
    const at = now();
    const due = [...new Set(awards.filter(wantsLookup).map((award) => award.itemId))]
      .filter((id) => isDue(items.get(id), at))
      .sort((a, b) => (items.get(a)?.checkedAt ?? 0) - (items.get(b)?.checkedAt ?? 0));
    return success(
      { itemIds: due.slice(0, LOOT_ITEM_BATCH) },
      { reasoning: `${due.length} item${due.length === 1 ? '' : 's'} to look up` },
    );
  },
});

const itemSchema = z.object({
  itemId: z.number().int().positive(),
  name: z.string().min(1).max(ITEM_LIMITS.name).nullable(),
  quality: z.enum(LOOT_TABLE_QUALITIES).nullable(),
  itemLevel: z.number().int().min(0).max(10_000).nullable(),
  slot: z.enum(LOOT_TABLE_SLOTS).nullable(),
  lines: z.array(z.string().max(ITEM_LIMITS.line + 1)).max(ITEM_LIMITS.lines),
  iconUrl: z.string().regex(ITEM_ICON_URL).max(300).nullable(),
  droppedBy: z.string().max(ITEM_LIMITS.name).nullable(),
  source: z.enum(['blizzard', 'wowhead']).nullable(),
});

/** A failed check never loses what an earlier one found. */
function merged(
  next: z.infer<typeof itemSchema>,
  before: LootItemDetails | undefined,
  at: number,
): LootItemDetails {
  if (next.source === null && before?.source) return { ...before, checkedAt: at };
  return {
    ...next,
    iconUrl: next.iconUrl ?? before?.iconUrl ?? null,
    droppedBy: next.droppedBy ?? before?.droppedBy ?? null,
    checkedAt: at,
  };
}

export const lootItemsRecord = command({
  name: 'loot-items-record',
  description:
    'Record what Blizzard or Wowhead says about items in the loot log: name, quality, slot, ' +
    'tooltip lines, and icon. An item neither has is recorded as unknown and asked about again ' +
    'later; it never replaces what was found before. Run by the item sync.',
  tier: 'officer',
  systemOnly: true,
  mutation: true,
  // Each item is checked on its own, so one odd item doesn't cost the rest of its batch.
  input: z.object({ items: z.array(z.unknown()).max(LOOT_ITEM_BATCH) }),
  handler: async ({ items }, { guildId, deps, now }) => {
    const known = await loadItems(deps, guildId);
    const valid: LootItemDetails[] = [];
    const refused: { itemId: unknown; issue: string }[] = [];
    for (const raw of items) {
      const parsed = itemSchema.safeParse(raw);
      if (parsed.success) {
        valid.push(merged(parsed.data, known.get(parsed.data.itemId), now()));
        continue;
      }
      const issue = parsed.error.issues[0];
      refused.push({
        itemId: (raw as { itemId?: unknown } | null)?.itemId,
        issue: `${issue?.path.join('.') || 'item'}: ${issue?.message ?? 'invalid'}`,
      });
    }
    if (valid.length) await deps.loot.putItems(guildId, valid);
    return success({
      recorded: valid.length,
      unknown: valid.filter((item) => item.source === null).map((item) => item.itemId),
      refused,
    });
  },
});
