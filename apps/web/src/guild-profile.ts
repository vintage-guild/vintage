// The guild profile the public pages show (the site module's `guild-profile-get`): the hero's
// title, facts and intro, the About page, the Discord invite, the contact email. Officers edit it
// in the quarters' Guild tab.
import { type GuildProfile, STARTER_PROFILE } from '@vintage/site/contract';
import { getCommandClient } from '@vintage/ui-kit/client';

/**
 * The profile, or the starter text when the server can't answer, so no page goes blank. A server
 * from before the headline existed answers none; the page then shows the starter headline.
 */
export async function readGuildProfile(): Promise<GuildProfile> {
  const result = await getCommandClient().read<GuildProfile>('guild-profile-get');
  if (!result.success || !result.data) return STARTER_PROFILE;
  return { ...result.data, headline: result.data.headline ?? STARTER_PROFILE.headline };
}

/** A section body's paragraphs: separated by a blank line, trimmed, empty ones dropped. */
export function paragraphs(body: string): string[] {
  return body
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}
