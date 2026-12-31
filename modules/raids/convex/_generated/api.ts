/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as absences from "../absences.js";
import type * as raidEvents from "../raidEvents.js";
import type * as raidGroups from "../raidGroups.js";
import type * as raidTypes from "../raidTypes.js";
import type * as records from "../records.js";
import type * as schedules from "../schedules.js";
import type * as signups from "../signups.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";
import { anyApi, componentsGeneric } from "convex/server";

const fullApi: ApiFromModules<{
  absences: typeof absences;
  raidEvents: typeof raidEvents;
  raidGroups: typeof raidGroups;
  raidTypes: typeof raidTypes;
  records: typeof records;
  schedules: typeof schedules;
  signups: typeof signups;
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
