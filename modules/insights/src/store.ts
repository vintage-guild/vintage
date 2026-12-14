import { commandsFor } from '@vintage/guild-kit';
import type { InsightFinding, InsightOptIn, InsightRun } from './contract';

/** The insights module's data port. Production: the component; tests: `./testing`. */
export interface InsightsStore {
  insertRun(run: Omit<InsightRun, 'id'>): Promise<InsightRun>;
  getRun(guildId: string, runId: string): Promise<InsightRun | null>;
  getRunByKey(guildId: string, runKey: string): Promise<InsightRun | null>;
  /** Newest first. */
  listRuns(guildId: string, limit: number): Promise<InsightRun[]>;
  markSent(guildId: string, runId: string, at: number): Promise<InsightRun>;
  /** Remove a run and all of its findings, or null if not found in this guild. */
  deleteRun(
    guildId: string,
    runId: string,
  ): Promise<{ run: InsightRun; deletedFindings: number } | null>;
  insertFindings(findings: Omit<InsightFinding, 'id'>[]): Promise<void>;
  listFindings(guildId: string, runId: string): Promise<InsightFinding[]>;
  getOptIn(guildId: string, memberId: string): Promise<InsightOptIn | null>;
  setOptIn(optIn: InsightOptIn): Promise<InsightOptIn>;
  /** Members who opted in to DMs. */
  listOptedIn(guildId: string): Promise<string[]>;
}

/**
 * Which guild member plays each player on a run's roster (identity's characters; apps/api
 * matches with `ownersByName`). `players` are the log's names, realm and all ("Thrall-Area52");
 * the answer is keyed by `characterLabel` (`shortName` on Forever, `Name-Realm` on retail).
 */
export interface CharacterOwners {
  ownersOf(guildId: string, players: readonly string[]): Promise<Map<string, string>>;
}

/** Sends a run's DMs outside the transaction (apps/api: gate, word, DM). */
export interface InsightsEffects {
  send(guildId: string, runId: string): Promise<void>;
}

export interface InsightsDeps {
  insights: InsightsStore;
  characterOwners: CharacterOwners;
  insightsEffects: InsightsEffects;
  /** The deployment's game (`forever` by default); retail keys findings by realm as well. */
  gameFlavor?: 'forever' | 'retail';
}

export const command = commandsFor<InsightsDeps>();
