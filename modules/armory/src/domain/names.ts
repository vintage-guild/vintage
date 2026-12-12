// How the armory names characters. WoW: Forever has no realms: a character is
// `{first}-{surname}`, and identity's "First Last" carries the surname. Retail finds a character
// by realm: `{name}-{realm}`, from the registered character's realm or else the guild's home realm.
import { characterRefSlug } from '@vintage/forever-api';
import { realmLabel } from '@vintage/wow-data';
import type { ArmoryCharacter } from '../store';

/**
 * The armory slug a registered character's name stands for: retail `thrall-terenas` (its realm,
 * else the guild's), Forever `bloodfen-il` from "Bloodfen Il" (just `bloodfen` without a last
 * name, which matches nothing).
 */
export function registeredSlug(
  character: Pick<ArmoryCharacter, 'name' | 'realm'>,
  guildRealm?: string,
): string {
  const realm = character.realm ?? guildRealm;
  if (realm) {
    const [first = character.name] = character.name.trim().split(/\s+/);
    return characterRefSlug({ name: first, realm });
  }
  return character.name.trim().toLowerCase().split(/\s+/).join('-');
}

/** A character as people write it: "Bloodfen Il" on Forever, "Thrall-Terenas" on retail. */
export function characterLabel(c: { name: string; surname: string; realm?: string }): string {
  if (c.surname) return `${c.name} ${c.surname}`;
  return c.realm ? `${c.name}-${realmLabel(c.realm)}` : c.name;
}
