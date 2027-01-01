import { PROFESSION_ICONS } from '@vintage/wow-data';

/**
 * Blizzard's class icon on Wowhead's image CDN, the same icons the bot's emoji use. Loaded, never
 * committed (assets/emoji/README.md); the Privacy page says the browser fetches them from Wowhead.
 * Sizes: small 18px, medium 36px, large 56px.
 */
export function classIcon(wowClass: string, size: 'small' | 'medium' | 'large' = 'medium'): string {
  const slug = wowClass.toLowerCase().replace(/[^a-z]/g, '');
  return gameIcon(`classicon_${slug}`, size);
}

/** Any of the game's icons by its name, like "ability_kick". */
export function gameIcon(name: string, size: 'small' | 'medium' | 'large' = 'large'): string {
  return `https://wow.zamimg.com/images/wow/icons/${size}/${name}.jpg`;
}

/** A profession's icon, or Wowhead's question mark for one this list doesn't know. */
export function professionIcon(
  name: string,
  size: 'small' | 'medium' | 'large' = 'medium',
): string {
  const icon = PROFESSION_ICONS[name] ?? 'inv_misc_questionmark';
  return gameIcon(icon, size);
}
