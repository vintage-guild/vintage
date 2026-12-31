// Every command Vintage exposes, from every module. One list feeds every surface:
// Convex functions, /mcp, Discord, the CLI, the hosted agent, and the command manifest.

import { type AgentDeps, agentCommands } from '@vintage/agent/commands';
import { type ApplicationsDeps, applicationsCommands } from '@vintage/applications/commands';
import { type ArmoryDeps, armoryCommands } from '@vintage/armory/commands';
import {
  type CoordinatorDeps,
  coordinatorCommands,
  useAppEmoji,
} from '@vintage/coordinator/commands';
import type { AnyGuildCommand } from '@vintage/guild-kit';
import { type IdentityDeps, identityCommands } from '@vintage/identity/commands';
import { type InsightsDeps, insightsCommands } from '@vintage/insights/commands';
import { type LogsDeps, logsCommands } from '@vintage/logs/commands';
import { type LootDeps, lootCommands } from '@vintage/loot/commands';
import { type PollsDeps, pollsCommands } from '@vintage/polls/commands';
import { type ProgressDeps, progressCommands } from '@vintage/progress/commands';
import { type RaidsDeps, raidsCommands } from '@vintage/raids/commands';
import { type SiteDeps, siteCommands } from '@vintage/site/commands';
import { type WishlistDeps, wishlistCommands } from '@vintage/wishlist/commands';
import { appEmoji } from './brand';
import { helpGetCommand } from './help';

/** Union of every module's deps. Each host builds this from its own stores. */
export type VintageDeps = IdentityDeps &
  RaidsDeps &
  CoordinatorDeps &
  PollsDeps &
  ProgressDeps &
  SiteDeps &
  AgentDeps &
  ApplicationsDeps &
  InsightsDeps &
  LootDeps &
  LogsDeps &
  ArmoryDeps &
  WishlistDeps;

const moduleCommands: readonly AnyGuildCommand<VintageDeps>[] = [
  ...identityCommands,
  ...raidsCommands,
  ...coordinatorCommands,
  ...pollsCommands,
  ...progressCommands,
  ...siteCommands,
  ...agentCommands,
  ...applicationsCommands,
  ...insightsCommands,
  ...lootCommands,
  ...logsCommands,
  ...armoryCommands,
  ...wishlistCommands,
];

/** Every module's commands, plus `help-get`, which reads their tiers to fit help to each reader. */
export const commands: readonly AnyGuildCommand<VintageDeps>[] = [
  ...moduleCommands,
  helpGetCommand(moduleCommands, () => process.env.VINTAGE_SITE_URL ?? null),
];

// Cards and posts use this deployment's own app emoji when VINTAGE_APP_EMOJI is set. Every path
// that renders them (commands, the coordinator tick, Discord replies) loads this module first.
useAppEmoji(appEmoji);
