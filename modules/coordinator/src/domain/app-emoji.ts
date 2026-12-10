// Which Discord app's emoji the cards use. App emoji belong to one Discord application, so a
// deployment with its own bot uploads its own (scripts/discord-emojis.mjs --json) and the host
// passes that map in; the committed EMOJI_IDS are Vintage's (Random's) and the default. Modules
// never read env: the host calls `useAppEmoji` with a source it reads (VINTAGE_APP_EMOJI in apps/api).
import { EMOJI_IDS } from './emoji-ids';

export type AppEmojiIds = Readonly<Record<string, string>>;

/** Discord's emoji names: 2-32 letters, digits, or underscores. */
const NAME = /^\w{2,32}$/;
/** A Discord snowflake id. */
const SNOWFLAKE = /^\d{17,20}$/;

/**
 * A deployment's emoji map from JSON (`{"class_druid":"1564…", …}`), or null when unset or blank.
 * Throws on anything else, so a pasted typo fails loudly instead of posting broken icons.
 */
export function parseAppEmoji(json: string | undefined): AppEmojiIds | null {
  if (!json?.trim()) return null;
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw new Error('VINTAGE_APP_EMOJI must be a JSON object of emoji name → id');
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('VINTAGE_APP_EMOJI must be a JSON object of emoji name → id');
  }
  for (const [name, id] of Object.entries(value)) {
    if (!NAME.test(name) || typeof id !== 'string' || !SNOWFLAKE.test(id)) {
      throw new Error(
        `VINTAGE_APP_EMOJI has a bad entry "${name}": names are 2-32 word characters, ids are Discord ids`,
      );
    }
  }
  return Object.freeze({ ...(value as Record<string, string>) });
}

let source: () => AppEmojiIds | null = () => null;

/**
 * Set where the emoji map comes from. A map replaces Vintage's whole: another application can't
 * show Vintage's emoji, so a name it lacks renders as no icon rather than a broken one.
 */
export function useAppEmoji(next: () => AppEmojiIds | null): void {
  source = next;
}

/** The id of one of the app's emoji, or undefined when it isn't uploaded. */
export function appEmojiId(name: string): string | undefined {
  return (source() ?? EMOJI_IDS)[name];
}
