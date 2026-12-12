// The game this site plays, from the build env: `VITE_GAME_FLAVOR` (forever, the default, or
// retail). Set it to the same value as the Convex deployment's `VINTAGE_GAME_FLAVOR`. It's a
// build-time value because a site serves one guild in one game: no request, no loading state.
import { type GameFlavor, parseGameFlavor } from '@vintage/wow-data';

/** An unknown value throws, so a typo shows up in the preview build, not as the wrong game. */
export const GAME_FLAVOR: GameFlavor = parseGameFlavor(import.meta.env.VITE_GAME_FLAVOR);
