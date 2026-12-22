// The cross-module read (`WishlistReader`), over any store: apps/api, the demo site, and tests all
// use this one, so a loot council sees the same interest everywhere.
import { piecesOfToken } from '@vintage/loot-table';
import type { WishlistCandidateInterest, WishlistReader } from './contract';
import type { WishlistStore } from './store';

export function createWishlistReader(
  store: Pick<WishlistStore, 'listByItem' | 'listByCharacter' | 'listGearListsWith'>,
): WishlistReader {
  return {
    /** A gear list wants its items first. A tier token counts for whoever lists one of its pieces. */
    async listForItem(guildId, itemId): Promise<WishlistCandidateInterest[]> {
      const wanted = [itemId, ...piecesOfToken(itemId)];
      const [lists, entries] = await Promise.all([
        store.listGearListsWith(guildId, wanted),
        store.listByItem(guildId, itemId),
      ]);
      const listed = new Set(lists.map((list) => list.characterId));
      const fromGear = lists.map((list) => ({
        characterId: list.characterId,
        memberId: list.memberId,
        itemId,
        itemName: list.picks.find((pick) => pick.itemId === itemId)?.itemName ?? null,
        rank: 1,
        note: null,
      }));
      const ranked = entries
        .filter((entry) => !listed.has(entry.characterId))
        .map(({ characterId, memberId, itemId: id, itemName, rank, note }) => ({
          characterId,
          memberId,
          itemId: id,
          itemName,
          rank,
          note,
        }));
      return [...fromGear, ...ranked].sort((a, b) => a.rank - b.rank);
    },
    listForCharacter: (guildId, characterId) => store.listByCharacter(guildId, characterId),
  };
}
