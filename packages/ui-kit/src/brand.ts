// The guild's identity on the website: one source for every element that names the guild or its
// bot, so a second guild's copy of the code differs only in build env (VITE_GUILD_NAME, …).
// The app sets it once at startup, before the elements render (apps/web/src/brand-init.ts);
// unset, it is Vintage's.

export interface Brand {
  /** The guild's name, e.g. "Vintage". */
  readonly guildName: string;
  /** The Discord bot's name, e.g. "Random". */
  readonly botName: string;
  /**
   * What the website calls the guild's bot and assistant (the coordinator's log, Ask …). Vintage's
   * site calls it by the guild's name, so it defaults to that.
   */
  readonly assistantName: string;
  /** The Discord slash command, without the slash, e.g. "vintage". */
  readonly slashCommand: string;
  /** The public site address, without a trailing slash. */
  readonly siteUrl: string;
  /** IANA time zone for the guild's clock when no schedule names one, e.g. "America/Chicago". */
  readonly timeZone: string;
}

/** Vintage's identity: what every field is when nothing sets it. */
export const DEFAULT_BRAND: Brand = Object.freeze({
  guildName: 'Vintage',
  botName: 'Random',
  assistantName: 'Vintage',
  slashCommand: 'vintage',
  siteUrl: 'https://vintageguild.gg',
  timeZone: 'America/Chicago',
});

let current: Brand = DEFAULT_BRAND;

/** The guild's identity as set at startup. */
export function brand(): Brand {
  return current;
}

/**
 * Set the guild's identity. Missing or blank fields keep their defaults. Call before the elements
 * render; rendered text doesn't change afterwards. Returns the identity now in use.
 */
export function setBrand(over: Partial<Brand>): Brand {
  const next: Record<string, string> = { ...DEFAULT_BRAND };
  for (const [key, value] of Object.entries(over)) {
    if (typeof value === 'string' && value.trim()) next[key] = value.trim();
  }
  next.slashCommand = (next.slashCommand ?? '').replace(/^\//, '');
  next.siteUrl = (next.siteUrl ?? '').replace(/\/+$/, '');
  current = Object.freeze(next as unknown as Brand);
  return current;
}

/** Back to Vintage's identity (tests). */
export function resetBrand(): void {
  current = DEFAULT_BRAND;
}

/** A slash command as typed in Discord: `slash('poll create')` → "/vintage poll create". */
export function slash(rest = ''): string {
  return rest ? `/${current.slashCommand} ${rest}` : `/${current.slashCommand}`;
}
