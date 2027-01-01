// Public surface of the logs module. Other modules import only this file.
import type { GameFlavor, WowClass } from '@vintage/wow-data';

export const LOGS_COMMANDS = ['log-report-list', 'log-report-record'] as const;

/** Events logs emits on the core event bus (PLAN §4.3): none yet. */
export type LogsEvents = Record<never, never>;

/** Someone in a report's boss fights. */
export interface LogPlayer {
  /** The game's full name, as the log has it. */
  name: string;
  class: WowClass | null;
}

/** One try at a boss. Trash isn't kept. */
export interface LogFight {
  /** Its number in the report, for a link to it. */
  fight: number;
  /** Warcraft Logs' encounter id. */
  encounterId: number;
  name: string;
  /** The guild's raid and boss (progress), or null for a boss it doesn't track. */
  raidId: string | null;
  bossId: string | null;
  kill: boolean;
  /** How much of the fight was left when it ended, in percent; null when the log doesn't say. */
  left: number | null;
  /** What killed the first people to die in a wipe, in order. Empty for a kill. */
  killers: string[];
  /** How each player's damage or healing ranked. Empty for a wipe, or until the site ranks it. */
  parses: { player: number; spec: string; percent: number }[];
  /** UTC epoch ms. */
  startAt: number;
  endAt: number;
  /** Who was in it: positions in the report's `players`. */
  players: number[];
}

/** One report on the guild's Warcraft Logs page. */
export interface LogReport {
  code: string;
  title: string;
  startAt: number;
  endAt: number;
  players: LogPlayer[];
  /** In the order they happened. */
  fights: LogFight[];
}

/** How someone did on a boss against everyone who plays their spec, in percent. */
export interface LogParse {
  name: string;
  spec: string;
  raidId: string;
  bossId: string;
  percent: number;
}

/** The earliest kill of a boss in any report. */
export interface LogKill {
  raidId: string;
  bossId: string;
  killedAt: number;
}

/** A wipe is lost by its first deaths; the ones after them say little. */
export const LOG_KILLERS_MAX = 3;

/** The most reports one `log-report-record` takes. */
export const LOG_REPORT_BATCH = 5;

/** The game's Warcraft Logs site for sign-in and report links. */
export const logsSite = (flavor: GameFlavor = 'forever') =>
  flavor === 'retail' ? 'https://www.warcraftlogs.com' : 'https://forever.warcraftlogs.com';

/** A report, or everyone's parses on one of its fights. */
export const logReportUrl = (code: string, flavor?: GameFlavor, fight?: number) =>
  `${logsSite(flavor)}/reports/${code}${fight === undefined ? '' : `?fight=${fight}&view=rankings&playermetrictimeframe=historical`}`;
