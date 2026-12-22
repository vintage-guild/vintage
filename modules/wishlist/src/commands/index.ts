import type { AnyGuildCommand } from '@vintage/guild-kit';
import type { WishlistDeps } from '../store';
import { gearGet, gearLinkRead, gearSet } from './gear';
import { wishlistGet, wishlistList, wishlistSet } from './wishlist';

export { createWishlistReader } from '../reader';
export type {
  WishlistCharacterInfo,
  WishlistCharacters,
  WishlistDeps,
  WishlistFilter,
  WishlistStore,
} from '../store';
export { MAX_WISHLIST_ITEMS, wishlistGet, wishlistList, wishlistSet } from './wishlist';
export { gearGet, gearLinkRead, gearSet };

export const wishlistCommands: readonly AnyGuildCommand<WishlistDeps>[] = [
  wishlistSet,
  wishlistGet,
  wishlistList,
  gearSet,
  gearGet,
  gearLinkRead,
];
