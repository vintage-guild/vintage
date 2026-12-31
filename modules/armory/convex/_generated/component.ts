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
    battlenet: {
      byAccount: FunctionReference<
        "query",
        "internal",
        { bnetAccountId: number; guildId: string },
        any,
        Name
      >;
      forgetRefusal: FunctionReference<
        "mutation",
        "internal",
        { guildId: string; memberId: string },
        any,
        Name
      >;
      get: FunctionReference<
        "query",
        "internal",
        { guildId: string; memberId: string },
        any,
        Name
      >;
      hold: FunctionReference<
        "mutation",
        "internal",
        {
          now: number;
          pending: {
            bnetAccountId: number;
            characters: Array<{
              activeSpec?: string | null;
              className?: string | null;
              level: number | null;
              name: string;
              realm?: string;
              slug: string;
              surname: string;
            }>;
            claimId: string;
            expiresAt: number;
            guildId: string;
            memberId: string;
          };
        },
        any,
        Name
      >;
      put: FunctionReference<
        "mutation",
        "internal",
        {
          bnetAccountId: number;
          characters: Array<{
            activeSpec?: string | null;
            className?: string | null;
            level: number | null;
            name: string;
            realm?: string;
            slug: string;
            surname: string;
          }>;
          guildId: string;
          linkedAt: number;
          memberId: string;
        },
        any,
        Name
      >;
      refusal: FunctionReference<
        "query",
        "internal",
        { guildId: string; memberId: string; now: number },
        any,
        Name
      >;
      refuse: FunctionReference<
        "mutation",
        "internal",
        {
          now: number;
          refusal: {
            bnetAccountId: number;
            expiresAt: number;
            guildId: string;
            memberId: string;
            refusedAt: number;
          };
        },
        any,
        Name
      >;
      remove: FunctionReference<
        "mutation",
        "internal",
        { guildId: string; memberId: string },
        any,
        Name
      >;
      take: FunctionReference<
        "mutation",
        "internal",
        { claimId: string; guildId: string },
        any,
        Name
      >;
    };
    catalog: {
      getRecipeDetail: FunctionReference<
        "query",
        "internal",
        { guildId: string; recipeId: number },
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
      listRecipeItems: FunctionReference<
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
          categories: Array<{
            name: string;
            recipes: Array<{ id: number; name: string }>;
          }>;
          guildId: string;
          profession: string;
          professionId: number;
          syncedAt: number;
        },
        any,
        Name
      >;
      putRecipeDetails: FunctionReference<
        "mutation",
        "internal",
        {
          details: Array<{
            guildId: string;
            iconUrl?: string | null;
            itemId: number | null;
            itemLevel?: number | null;
            itemName: string | null;
            lines: Array<string>;
            quality: string | null;
            quantity: number;
            reagents: Array<{ name: string; quantity: number }>;
            recipeId: number;
            summary?: string | null;
            syncedAt: number;
          }>;
        },
        any,
        Name
      >;
    };
    links: {
      byCharacter: FunctionReference<
        "query",
        "internal",
        { characterId: string; guildId: string },
        any,
        Name
      >;
      bySlug: FunctionReference<
        "query",
        "internal",
        { guildId: string; slug: string },
        any,
        Name
      >;
      get: FunctionReference<
        "query",
        "internal",
        { guildId: string; linkId: string },
        any,
        Name
      >;
      insert: FunctionReference<
        "mutation",
        "internal",
        {
          avatarUrl: string | null;
          characterId: string;
          checkedAt: number | null;
          classMismatch: boolean;
          equipment: Array<{
            itemId: number;
            itemLevel: number | null;
            name: string | null;
            quality: string | null;
            slot: string;
          }>;
          error: string | null;
          fetchedAt: number | null;
          guildId: string;
          linkedAt: number;
          linkedBy: string;
          name: string;
          profile: {
            activeSpec: string | null;
            averageItemLevel: number | null;
            blizzardId: number;
            className: string | null;
            equippedItemLevel: number | null;
            faction: string | null;
            guildName: string | null;
            guildSlug: string | null;
            lastLoginAt: number | null;
            level: number;
            name: string;
            raceName: string | null;
            realm?: string;
            surname: string;
          } | null;
          realm?: string;
          requestedAt: number;
          slug: string;
          status: "pending" | "found" | "not-found" | "error";
          surname: string;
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
      remove: FunctionReference<
        "mutation",
        "internal",
        { guildId: string; linkId: string },
        any,
        Name
      >;
      update: FunctionReference<
        "mutation",
        "internal",
        {
          guildId: string;
          linkId: string;
          patch: {
            avatarUrl?: string | null;
            checkedAt?: number | null;
            classMismatch?: boolean;
            equipment?: Array<{
              itemId: number;
              itemLevel: number | null;
              name: string | null;
              quality: string | null;
              slot: string;
            }>;
            error?: string | null;
            fetchedAt?: number | null;
            linkedAt?: number;
            linkedBy?: string;
            name?: string;
            profile?: {
              activeSpec: string | null;
              averageItemLevel: number | null;
              blizzardId: number;
              className: string | null;
              equippedItemLevel: number | null;
              faction: string | null;
              guildName: string | null;
              guildSlug: string | null;
              lastLoginAt: number | null;
              level: number;
              name: string;
              raceName: string | null;
              realm?: string;
              surname: string;
            } | null;
            realm?: string;
            requestedAt?: number;
            slug?: string;
            status?: "pending" | "found" | "not-found" | "error";
            surname?: string;
          };
        },
        any,
        Name
      >;
    };
    roster: {
      bySlug: FunctionReference<
        "query",
        "internal",
        { guildId: string; slug: string },
        any,
        Name
      >;
      insert: FunctionReference<
        "mutation",
        "internal",
        {
          activeSpec: string | null;
          alsoRoles?: Array<"tank" | "healer" | "melee" | "ranged">;
          avatarUrl: string | null;
          blizzardId: number;
          checkedAt: number | null;
          className: string | null;
          error: string | null;
          guildId: string;
          guildRank: number;
          level: number;
          name: string;
          preferredRole?: "tank" | "healer" | "melee" | "ranged" | null;
          professions: Array<{
            level: number;
            maxLevel: number | null;
            name: string;
          }>;
          profileUrl: string | null;
          raceName: string | null;
          realm?: string;
          slug: string;
          status: "pending" | "found" | "error";
          surname: string;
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
      listRecipes: FunctionReference<
        "query",
        "internal",
        { guildId: string },
        any,
        Name
      >;
      remove: FunctionReference<
        "mutation",
        "internal",
        { entryId: string; guildId: string },
        any,
        Name
      >;
      setRecipes: FunctionReference<
        "mutation",
        "internal",
        {
          entryId: string;
          guildId: string;
          recipes: Array<{ id: number; name: string; profession: string }>;
        },
        any,
        Name
      >;
      update: FunctionReference<
        "mutation",
        "internal",
        {
          entryId: string;
          guildId: string;
          patch: {
            activeSpec?: string | null;
            alsoRoles?: Array<"tank" | "healer" | "melee" | "ranged">;
            avatarUrl?: string | null;
            checkedAt?: number | null;
            className?: string | null;
            error?: string | null;
            guildRank?: number;
            level?: number;
            name?: string;
            preferredRole?: "tank" | "healer" | "melee" | "ranged" | null;
            professions?: Array<{
              level: number;
              maxLevel: number | null;
              name: string;
            }>;
            profileUrl?: string | null;
            raceName?: string | null;
            realm?: string;
            slug?: string;
            status?: "pending" | "found" | "error";
            surname?: string;
          };
        },
        any,
        Name
      >;
    };
  };
