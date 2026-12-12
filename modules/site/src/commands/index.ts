import { guildProfileGet, guildProfileSet } from './profile';
import { recruitingGet, recruitingSet } from './recruiting';
import { guildThemeGet, guildThemeSet } from './theme';

export type { SiteDeps, SiteStore, StoredProfile, StoredRecruiting, StoredTheme } from '../store';

/** Every site command, registered by apps/api through guild-kit. */
export const siteCommands = [
  recruitingGet,
  recruitingSet,
  guildProfileGet,
  guildProfileSet,
  guildThemeGet,
  guildThemeSet,
] as const;
