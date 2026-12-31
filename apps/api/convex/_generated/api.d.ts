/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as agent from "../agent.js";
import type * as applications from "../applications.js";
import type * as armory from "../armory.js";
import type * as auth from "../auth.js";
import type * as battlenet from "../battlenet.js";
import type * as commands from "../commands.js";
import type * as coordinator from "../coordinator.js";
import type * as crons from "../crons.js";
import type * as decisions from "../decisions.js";
import type * as discord from "../discord.js";
import type * as http from "../http.js";
import type * as insights from "../insights.js";
import type * as lootItems from "../lootItems.js";
import type * as mcp from "../mcp.js";
import type * as opsAlerts from "../opsAlerts.js";
import type * as pollPosts from "../pollPosts.js";
import type * as polls from "../polls.js";
import type * as raidLogs from "../raidLogs.js";
import type * as roleSync from "../roleSync.js";
import type * as stores from "../stores.js";
import type * as wording from "../wording.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  agent: typeof agent;
  applications: typeof applications;
  armory: typeof armory;
  auth: typeof auth;
  battlenet: typeof battlenet;
  commands: typeof commands;
  coordinator: typeof coordinator;
  crons: typeof crons;
  decisions: typeof decisions;
  discord: typeof discord;
  http: typeof http;
  insights: typeof insights;
  lootItems: typeof lootItems;
  mcp: typeof mcp;
  opsAlerts: typeof opsAlerts;
  pollPosts: typeof pollPosts;
  polls: typeof polls;
  raidLogs: typeof raidLogs;
  roleSync: typeof roleSync;
  stores: typeof stores;
  wording: typeof wording;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  betterAuth: import("../betterAuth/_generated/component.js").ComponentApi<"betterAuth">;
  identity: import("@vintage/identity/_generated/component.js").ComponentApi<"identity">;
  raids: import("@vintage/raids/_generated/component.js").ComponentApi<"raids">;
  coordinator: import("@vintage/coordinator/_generated/component.js").ComponentApi<"coordinator">;
  polls: import("@vintage/polls/_generated/component.js").ComponentApi<"polls">;
  progress: import("@vintage/progress/_generated/component.js").ComponentApi<"progress">;
  site: import("@vintage/site/_generated/component.js").ComponentApi<"site">;
  agent: import("@vintage/agent/_generated/component.js").ComponentApi<"agent">;
  applications: import("@vintage/applications/_generated/component.js").ComponentApi<"applications">;
  insights: import("@vintage/insights/_generated/component.js").ComponentApi<"insights">;
  loot: import("@vintage/loot/_generated/component.js").ComponentApi<"loot">;
  armory: import("@vintage/armory/_generated/component.js").ComponentApi<"armory">;
  wishlist: import("@vintage/wishlist/_generated/component.js").ComponentApi<"wishlist">;
  logs: import("@vintage/logs/_generated/component.js").ComponentApi<"logs">;
};
