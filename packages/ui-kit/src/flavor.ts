// The game the website plays (`forever` or `retail`): the elements' class lists, specs and roles
// follow it. The site sets it once at startup from its build env (`VITE_GAME_FLAVOR`), before
// any element renders; read it at render time, never into a module-level constant.
import {
  DEFAULT_GAME_FLAVOR,
  flavorData,
  type GameFlavor,
  realmLabel,
  type WowClass,
} from '@vintage/wow-data';

let active: GameFlavor = DEFAULT_GAME_FLAVOR;

/** Set the site's game. Call before the first element renders. */
export function setGameFlavor(flavor: GameFlavor): void {
  active = flavor;
}

/** The site's game: `forever` unless the site set another. */
export function gameFlavor(): GameFlavor {
  return active;
}

/** The site's classes, in display order (9 for WoW: Forever, 13 for retail). */
export function flavorClasses(): readonly WowClass[] {
  return flavorData(active).classNames;
}

/** Retail characters live on realms, so forms ask for one; WoW: Forever has none. */
export function hasRealms(): boolean {
  return active === 'retail';
}

/**
 * A character as the game writes it: "Bloodfen Il" on Forever, "Thrall-Area 52" on retail (the
 * realm from its slug), or just the name.
 */
export function characterLabel(c: { name: string; surname?: string; realm?: string }): string {
  if (c.surname) return `${c.name} ${c.surname}`;
  return c.realm ? `${c.name}-${realmLabel(c.realm)}` : c.name;
}
