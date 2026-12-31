/* eslint-disable */
/**
 * Generated `ComponentApi` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type { FunctionReference } from "convex/server";

/**
 * A utility for referencing a Convex component's exposed API.
 *
 * Useful when expecting a parameter like `components.myComponent`.
 * Usage:
 * ```ts
 * async function myFunction(ctx: QueryCtx, component: ComponentApi) {
 *   return ctx.runQuery(component.someFile.someQuery, { ...args });
 * }
 * ```
 */
export type ComponentApi<Name extends string | undefined = string | undefined> =
  {
    reports: {
      bestParses: FunctionReference<
        "query",
        "internal",
        { before: number; guildId: string; names: Array<string> },
        any,
        Name
      >;
      firstKills: FunctionReference<
        "query",
        "internal",
        { guildId: string },
        any,
        Name
      >;
      list: FunctionReference<
        "query",
        "internal",
        { from: number; guildId: string; to: number },
        any,
        Name
      >;
      put: FunctionReference<
        "mutation",
        "internal",
        {
          guildId: string;
          reports: Array<{
            code: string;
            endAt: number;
            fights: Array<{
              bossId: string | null;
              encounterId: number;
              endAt: number;
              fight: number;
              kill: boolean;
              killers: Array<string>;
              left: number | null;
              name: string;
              parses: Array<{ percent: number; player: number; spec: string }>;
              players: Array<number>;
              raidId: string | null;
              startAt: number;
            }>;
            players: Array<{ class: string | null; name: string }>;
            startAt: number;
            title: string;
          }>;
        },
        null,
        Name
      >;
    };
  };
