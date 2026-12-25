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
    awards: {
      insert: FunctionReference<
        "mutation",
        "internal",
        {
          awardedAt: number;
          awardedBy: string;
          characterId: string;
          characterName: string;
          configVersion: number;
          eventId: string;
          guildId: string;
          intent: "mainspec" | "offspec" | "transmog" | "disenchant" | "other";
          itemId: number;
          itemName: string | null;
          memberId: string | null;
          methodId: string;
          methodVersion: number;
          note: string | null;
          roll: number | null;
        },
        any,
        Name
      >;
      list: FunctionReference<
        "query",
        "internal",
        {
          characterId?: string;
          eventId?: string;
          guildId: string;
          limit?: number;
        },
        any,
        Name
      >;
    };
    configs: {
      get: FunctionReference<
        "query",
        "internal",
        { guildId: string; methodId: string },
        any,
        Name
      >;
      list: FunctionReference<
        "query",
        "internal",
        { guildId: string },
        any,
        Name
      >;
      upsert: FunctionReference<
        "mutation",
        "internal",
        {
          config: any;
          configVersion: number;
          guildId: string;
          methodId: string;
          methodVersion: number;
          state: any;
          updatedAt: number;
          updatedBy: string;
        },
        any,
        Name
      >;
    };
    drops: {
      list: FunctionReference<
        "query",
        "internal",
        { eventId: string; guildId: string },
        any,
        Name
      >;
      replace: FunctionReference<
        "mutation",
        "internal",
        {
          drops: Array<{
            at: number;
            characterId: string | null;
            count: number;
            itemId: number;
            itemName: string | null;
            lootMethodId: string | null;
            looter: string;
            memberId: string | null;
            recordedAt: number;
            source: string | null;
          }>;
          eventId: string;
          guildId: string;
          subRaid?: number | null;
        },
        any,
        Name
      >;
    };
    gargulAwards: {
      get: FunctionReference<
        "query",
        "internal",
        { guildId: string; refs: Array<string> },
        any,
        Name
      >;
      list: FunctionReference<
        "query",
        "internal",
        { from?: number; guildId: string; to?: number },
        any,
        Name
      >;
      save: FunctionReference<
        "mutation",
        "internal",
        {
          awards: Array<{
            awardedAt: number;
            awardedBy: string | null;
            changes: Array<{
              action: "added" | "edited" | "removed" | "restored";
              after: {
                itemId: number;
                itemName: string | null;
                rollType: "bis" | "ms" | "os" | null;
                winner: string | null;
              } | null;
              at: number;
              before: {
                itemId: number;
                itemName: string | null;
                rollType: "bis" | "ms" | "os" | null;
                winner: string | null;
              } | null;
              by: string;
              reason: string;
            }>;
            exported: {
              itemId: number;
              itemName: string | null;
              rollType: "bis" | "ms" | "os" | null;
              winner: string | null;
            } | null;
            guildId: string;
            itemGuid?: string;
            itemId: number;
            itemName: string | null;
            recordedAt: number;
            ref: string;
            removed: boolean;
            rollType: "bis" | "ms" | "os" | null;
            rolls: Array<{
              amount: number;
              at: number | null;
              class: string | null;
              player: string;
              type: "bis" | "ms" | "os" | null;
            }>;
            winner: string | null;
          }>;
          guildId: string;
        },
        null,
        Name
      >;
    };
    importedAwards: {
      list: FunctionReference<
        "query",
        "internal",
        {
          characterId?: string;
          eventId?: string;
          guildId: string;
          limit?: number;
        },
        any,
        Name
      >;
      replace: FunctionReference<
        "mutation",
        "internal",
        {
          awards: Array<{
            awardReason: boolean;
            awardedAt: number;
            boss: string | null;
            characterId: string | null;
            itemId: number;
            itemName: string | null;
            memberId: string | null;
            note: string | null;
            recordedAt: number;
            ref: string;
            response: string | null;
            responseId: string | null;
            source: "rclc" | "vintage";
            verified: boolean;
            votes: number | null;
            winner: string;
          }>;
          eventId: string;
          guildId: string;
          subRaid?: number | null;
        },
        any,
        Name
      >;
    };
    items: {
      list: FunctionReference<
        "query",
        "internal",
        { guildId: string },
        any,
        Name
      >;
      put: FunctionReference<
        "mutation",
        "internal",
        {
          guildId: string;
          items: Array<{
            checkedAt: number;
            droppedBy: string | null;
            iconUrl: string | null;
            itemId: number;
            itemLevel: number | null;
            lines: Array<string>;
            name: string | null;
            quality:
              | "poor"
              | "common"
              | "uncommon"
              | "rare"
              | "epic"
              | "legendary"
              | null;
            slot: string | null;
            source: "blizzard" | "wowhead" | null;
          }>;
        },
        null,
        Name
      >;
    };
    tiers: {
      insert: FunctionReference<
        "mutation",
        "internal",
        {
          guildId: string;
          name: string;
          startsAt: number;
          startsOn: string | null;
        },
        any,
        Name
      >;
      list: FunctionReference<
        "query",
        "internal",
        { guildId: string },
        any,
        Name
      >;
      update: FunctionReference<
        "mutation",
        "internal",
        {
          guildId: string;
          id: string;
          name: string;
          startsAt: number;
          startsOn: string | null;
        },
        any,
        Name
      >;
    };
  };
