import type { SiteDeps, SiteStore, StoredProfile, StoredRecruiting, StoredTheme } from './store';

/** In-memory SiteStore for tests and local agents. Same behavior contract as the component. */
export function createMemorySiteStore(): SiteStore & {
  recruiting: Map<string, StoredRecruiting>;
  profiles: Map<string, StoredProfile>;
  themes: Map<string, StoredTheme>;
} {
  const recruiting = new Map<string, StoredRecruiting>();
  const profiles = new Map<string, StoredProfile>();
  const themes = new Map<string, StoredTheme>();
  return {
    recruiting,
    profiles,
    themes,
    async getTheme(guildId) {
      const found = themes.get(guildId);
      return found ? structuredClone(found) : null;
    },
    async putTheme(record) {
      themes.set(record.guildId, structuredClone(record));
      return structuredClone(record);
    },
    async getProfile(guildId) {
      const found = profiles.get(guildId);
      return found ? structuredClone(found) : null;
    },
    async putProfile(record) {
      profiles.set(record.guildId, structuredClone(record));
      return structuredClone(record);
    },
    async getRecruiting(guildId) {
      const found = recruiting.get(guildId);
      return found ? structuredClone(found) : null;
    },
    async putRecruiting(record) {
      recruiting.set(record.guildId, structuredClone(record));
      return structuredClone(record);
    },
  };
}

export function createMemorySiteDeps(): SiteDeps & {
  site: ReturnType<typeof createMemorySiteStore>;
} {
  return { site: createMemorySiteStore() };
}
