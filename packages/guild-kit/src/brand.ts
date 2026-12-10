// Who the deployment is: the guild's name, its bot's name, the bot's slash command, and the
// guild's default time zone. One deployment serves one guild (PLAN §1), so these come from the
// host's environment; Vintage's values are the defaults. Pure: hosts pass their env in.

export interface GuildBrand {
  /** The guild's name as members read it ("Vintage"). */
  guildName: string;
  /** The Discord bot's name ("Random"). */
  botName: string;
  /** The bot's slash command, without the slash ("vintage"). */
  slashCommand: string;
  /** IANA time zone for the guild's clock when no schedule names one ("America/Chicago"). */
  defaultTimeZone: string;
}

export const DEFAULT_BRAND: Readonly<GuildBrand> = Object.freeze({
  guildName: 'Vintage',
  botName: 'Random',
  slashCommand: 'vintage',
  defaultTimeZone: 'America/Chicago',
});

/** Discord's rule for a slash command name (lowercase, no spaces, 1-32 characters). */
const SLASH_NAME = /^[-_\p{Ll}\p{N}]{1,32}$/u;

function isTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/**
 * The brand from env (`VINTAGE_GUILD_NAME`, `VINTAGE_BOT_NAME`, `VINTAGE_SLASH_COMMAND`,
 * `VINTAGE_DEFAULT_TIME_ZONE`). Unset or blank values fall back to Vintage's. A slash command
 * Discord would refuse, or a zone the runtime doesn't know, throws: a typo should fail loudly at
 * startup, not leave the bot answering to a command nobody can type.
 */
export function brandFromEnv(env: Record<string, string | undefined>): GuildBrand {
  const pick = (name: string, fallback: string) => {
    const value = env[name]?.trim();
    return value ? value : fallback;
  };
  const slashCommand = pick('VINTAGE_SLASH_COMMAND', DEFAULT_BRAND.slashCommand).replace(/^\//, '');
  if (!SLASH_NAME.test(slashCommand)) {
    throw new Error(
      `VINTAGE_SLASH_COMMAND "${slashCommand}" isn't a Discord command name (lowercase letters, digits, - or _, up to 32)`,
    );
  }
  const defaultTimeZone = pick('VINTAGE_DEFAULT_TIME_ZONE', DEFAULT_BRAND.defaultTimeZone);
  if (!isTimeZone(defaultTimeZone)) {
    throw new Error(`VINTAGE_DEFAULT_TIME_ZONE "${defaultTimeZone}" isn't an IANA time zone`);
  }
  return {
    guildName: pick('VINTAGE_GUILD_NAME', DEFAULT_BRAND.guildName),
    botName: pick('VINTAGE_BOT_NAME', DEFAULT_BRAND.botName),
    slashCommand,
    defaultTimeZone,
  };
}
