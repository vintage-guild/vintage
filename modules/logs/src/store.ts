import { commandsFor } from '@vintage/guild-kit';
import type { GameFlavor } from '@vintage/wow-data';
import type { LogKill, LogParse, LogReport } from './contract';

/** The logs module's data port. Production adapts it to the Convex component in apps/api. */
export interface LogsStore {
  /** Reports with any part between `from` and `to`, oldest first. */
  listReports(guildId: string, range: { from: number; to: number }): Promise<LogReport[]>;
  /** Writes reports whole, replacing any with the same code, and keeps the lists below current. */
  putReports(guildId: string, reports: LogReport[]): Promise<void>;
  /** Each boss's earliest kill in any report ever stored. */
  listFirstKills(guildId: string): Promise<LogKill[]>;
  /** These characters' best parse per boss and spec before a time, in any report ever stored. */
  listBestParses(guildId: string, names: string[], before: number): Promise<LogParse[]>;
}

export interface LogsDeps {
  logs: LogsStore;
  /** The deployment's game, for links to its Warcraft Logs site. Default `forever`. */
  gameFlavor?: GameFlavor;
}

export const command = commandsFor<LogsDeps>();
