// The game this deployment plays (`VINTAGE_GAME_FLAVOR`: forever, the default, or retail). One
// deployment is one guild in one game, like `VINTAGE_GUILD_ID`. Modules never read env: commands
// get it as `deps.gameFlavor`, the coordinator tick as `ports.gameFlavor`.
import { type GameFlavor, parseGameFlavor } from '@vintage/wow-data';

/** Throws on an unknown value, so a typo fails the deploy instead of running the wrong game. */
export const GAME_FLAVOR: GameFlavor = parseGameFlavor(process.env.VINTAGE_GAME_FLAVOR);
