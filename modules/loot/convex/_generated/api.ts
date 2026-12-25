/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as awards from "../awards.js";
import type * as configs from "../configs.js";
import type * as drops from "../drops.js";
import type * as gargulAwards from "../gargulAwards.js";
import type * as importedAwards from "../importedAwards.js";
import type * as items from "../items.js";
import type * as tiers from "../tiers.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";
import { anyApi, componentsGeneric } from "convex/server";

const fullApi: ApiFromModules<{
  awards: typeof awards;
  configs: typeof configs;
  drops: typeof drops;
  gargulAwards: typeof gargulAwards;
  importedAwards: typeof importedAwards;
  items: typeof items;
  tiers: typeof tiers;
}> = anyApi as any;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
> = anyApi as any;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
> = anyApi as any;

export const components = componentsGeneric() as unknown as {};
