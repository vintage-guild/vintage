// This deployment's guild name, bot name, slash command, and default time zone, from the Convex
// environment (VINTAGE_GUILD_NAME, VINTAGE_BOT_NAME, VINTAGE_SLASH_COMMAND,
// VINTAGE_DEFAULT_TIME_ZONE). Unset means Vintage's own. Read at call time, so a changed env var
// takes effect without a redeploy and tests can stub it. Modules never read env: they get this
// through the registry (`ctx.brand`) or as an argument.
import { type AppEmojiIds, parseAppEmoji } from '@vintage/coordinator/commands';
import { brandFromEnv, type GuildBrand } from '@vintage/guild-kit';

export const brand = (): GuildBrand => brandFromEnv(process.env);

/** The bot's slash command name, without the slash ("vintage"). */
export const slashCommand = (): string => brand().slashCommand;

/** `/vintage event create` for this deployment: the slash command, then the rest. */
export const slash = (rest: string): string => `/${slashCommand()} ${rest}`;

let emojiCache: { raw: string | undefined; ids: AppEmojiIds | null } | null = null;

/** No emoji at all: what a bad VINTAGE_APP_EMOJI falls back to. */
const NO_EMOJI: AppEmojiIds = Object.freeze({});

/**
 * This deployment's own app emoji (VINTAGE_APP_EMOJI, the JSON `scripts/discord-emojis.mjs --json`
 * prints), or null for Vintage's committed map. Parsed once per value. A value that doesn't parse
 * is logged once and means no icons: emoji render inside the coordinator's tick and the roster
 * reply, so a typo here must not stop raid posts, reminders, or locks.
 */
export function appEmoji(): AppEmojiIds | null {
  const raw = process.env.VINTAGE_APP_EMOJI;
  if (emojiCache && emojiCache.raw === raw) return emojiCache.ids;
  let ids: AppEmojiIds | null;
  try {
    ids = parseAppEmoji(raw);
  } catch (error) {
    console.error(`${(error as Error).message}; posting without app emoji until it's fixed`);
    ids = NO_EMOJI;
  }
  emojiCache = { raw, ids };
  return ids;
}
