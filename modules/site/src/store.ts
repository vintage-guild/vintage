import { commandsFor } from '@vintage/guild-kit';
import type { GameFlavor } from '@vintage/wow-data';
import type { AboutSection, ClassNeed, GuildThemeColors, ProfileHeadline } from './contract';

/** The saved recruiting copy for one guild. */
export interface StoredRecruiting {
  guildId: string;
  headline: string;
  pitch: string;
  needs: ClassNeed[];
  updatedAt: number;
  updatedBy: string;
}

/** The saved guild profile for one guild. */
export interface StoredProfile {
  guildId: string;
  /** Missing on rows saved before the headline existed; commands read that as the starter's. */
  headline?: ProfileHeadline;
  pills: string[];
  intro: string;
  aboutLead: string;
  aboutSections: AboutSection[];
  discordInvite: string | null;
  contactEmail: string | null;
  updatedAt: number;
  updatedBy: string;
}

/** The saved guild colors for one guild (`guild-theme-set`). */
export interface StoredTheme extends GuildThemeColors {
  guildId: string;
  updatedAt: number;
  updatedBy: string;
}

/**
 * The site module's data port. Commands depend on this, not on Convex: production wires it to
 * the module's Convex component, tests use the memory store in `./testing`.
 */
export interface SiteStore {
  /** Null until an officer saves the band for the first time. */
  getRecruiting(guildId: string): Promise<StoredRecruiting | null>;
  /** Insert or replace the guild's one recruiting record. */
  putRecruiting(record: StoredRecruiting): Promise<StoredRecruiting>;
  /** Null until an officer saves the profile for the first time. */
  getProfile(guildId: string): Promise<StoredProfile | null>;
  /** Insert or replace the guild's one profile record. */
  putProfile(record: StoredProfile): Promise<StoredProfile>;
  /** Null until an officer saves the guild's colors for the first time. */
  getTheme(guildId: string): Promise<StoredTheme | null>;
  /** Insert or replace the guild's one theme record. */
  putTheme(record: StoredTheme): Promise<StoredTheme>;
}

/** Keyed `site` so it never collides with another module's deps in apps/api. */
export interface SiteDeps {
  site: SiteStore;
  /** The deployment's game; recruiting needs are checked against its classes. Default `forever`. */
  gameFlavor?: GameFlavor;
}

export const command = commandsFor<SiteDeps>();
