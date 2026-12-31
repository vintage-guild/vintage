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
    absences: {
      end: FunctionReference<
        "mutation",
        "internal",
        { absenceId: string; endedAt: number; guildId: string },
        any,
        Name
      >;
      get: FunctionReference<
        "query",
        "internal",
        { absenceId: string; guildId: string },
        any,
        Name
      >;
      insert: FunctionReference<
        "mutation",
        "internal",
        {
          createdAt: number;
          createdBy: string;
          endedAt: number | null;
          from: string | null;
          guildId: string;
          kind: "dates" | "weekly";
          memberId: string;
          nights: Array<{
            day: "sun" | "mon" | "tue" | "wed" | "thu" | "fri" | "sat";
            lateMinutes: 5 | 15 | 30 | null;
            type: "away" | "late";
          }> | null;
          reason: string | null;
          timeZone: string;
          to: string | null;
        },
        any,
        Name
      >;
      list: FunctionReference<
        "query",
        "internal",
        { activeOnly?: boolean; guildId: string; memberId?: string },
        any,
        Name
      >;
    };
    raidEvents: {
      backfillShortCodes: FunctionReference<
        "mutation",
        "internal",
        { guildId?: string; limit?: number },
        any,
        Name
      >;
      byShortCode: FunctionReference<
        "query",
        "internal",
        { guildId: string; shortCode: string },
        any,
        Name
      >;
      get: FunctionReference<
        "query",
        "internal",
        { eventId: string; guildId: string },
        any,
        Name
      >;
      getMany: FunctionReference<
        "query",
        "internal",
        { eventIds: Array<string>; guildId: string },
        any,
        Name
      >;
      insert: FunctionReference<
        "mutation",
        "internal",
        {
          access?: "guild" | "open";
          cancelledAt?: number | null;
          configVersion: number;
          difficulty?: "lfr" | "normal" | "heroic" | "mythic" | null;
          durationMinutes: number;
          guildId: string;
          instance: string;
          keystoneLevel?: number | null;
          kind?: "raid" | "dungeon" | "battleground" | "other" | "mythic-plus";
          lootMethodId: string | null;
          name: string;
          notes?: string | null;
          parts?: Array<{
            groups: number;
            name: string;
            raidTypeId: string;
            size: number;
          }> | null;
          raidGroupPicks?: Array<{
            groupId: string;
            subRaid: number | null;
          }> | null;
          raidTypeChange?: {
            at: number;
            by: string | null;
            name: string;
            raidTypeId: string | null;
            raidsCount: number;
            size: number;
          } | null;
          raidTypeId?: string | null;
          removedMembers?: Array<{
            at: number;
            by: string | null;
            memberId: string;
          }> | null;
          roleTargets:
            | { healer: number; melee: number; ranged: number; tank: number }
            | { dps: number; healer: number; tank: number }
            | null;
          rosterApprovedAt?: number | null;
          rosterApprovedBy?: string | null;
          scheduleId: string | null;
          shortCode?: string | null;
          size: number | null;
          startsAt: number;
          status: "open" | "locked" | "cancelled" | "completed";
          subRaidCount?: number | null;
          subRaidLeaders?: Array<{ memberId: string; subRaid: number }> | null;
          updatedAt?: number | null;
          updatedBy?: string | null;
        },
        any,
        Name
      >;
      list: FunctionReference<
        "query",
        "internal",
        {
          from?: number;
          guildId: string;
          scheduleId?: string;
          statuses?: Array<"open" | "locked" | "cancelled" | "completed">;
          to?: number;
        },
        any,
        Name
      >;
      remove: FunctionReference<
        "mutation",
        "internal",
        { eventId: string; guildId: string },
        any,
        Name
      >;
      update: FunctionReference<
        "mutation",
        "internal",
        {
          eventId: string;
          guildId: string;
          patch: {
            access?: "guild" | "open";
            cancelledAt?: number | null;
            configVersion?: number;
            difficulty?: "lfr" | "normal" | "heroic" | "mythic" | null;
            durationMinutes?: number;
            instance?: string;
            keystoneLevel?: number | null;
            kind?:
              "raid" | "dungeon" | "battleground" | "other" | "mythic-plus";
            lootMethodId?: string | null;
            name?: string;
            notes?: string | null;
            parts?: Array<{
              groups: number;
              name: string;
              raidTypeId: string;
              size: number;
            }> | null;
            raidGroupPicks?: Array<{
              groupId: string;
              subRaid: number | null;
            }> | null;
            raidTypeChange?: {
              at: number;
              by: string | null;
              name: string;
              raidTypeId: string | null;
              raidsCount: number;
              size: number;
            } | null;
            raidTypeId?: string | null;
            removedMembers?: Array<{
              at: number;
              by: string | null;
              memberId: string;
            }> | null;
            roleTargets?:
              | { healer: number; melee: number; ranged: number; tank: number }
              | { dps: number; healer: number; tank: number }
              | null;
            rosterApprovedAt?: number | null;
            rosterApprovedBy?: string | null;
            scheduleId?: string | null;
            shortCode?: string | null;
            size?: number | null;
            startsAt?: number;
            status?: "open" | "locked" | "cancelled" | "completed";
            subRaidCount?: number | null;
            subRaidLeaders?: Array<{
              memberId: string;
              subRaid: number;
            }> | null;
            updatedAt?: number | null;
            updatedBy?: string | null;
          };
        },
        any,
        Name
      >;
    };
    raidGroups: {
      insert: FunctionReference<
        "mutation",
        "internal",
        {
          coreMemberIds: Array<string>;
          createdAt: number;
          createdBy: string;
          guildId: string;
          name: string;
          ono: boolean;
          scheduleIds: Array<string>;
          updatedAt: number;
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
        { groupId: string; guildId: string },
        any,
        Name
      >;
      update: FunctionReference<
        "mutation",
        "internal",
        {
          coreMemberIds: Array<string>;
          createdAt: number;
          createdBy: string;
          guildId: string;
          id: string;
          name: string;
          ono: boolean;
          scheduleIds: Array<string>;
          updatedAt: number;
        },
        any,
        Name
      >;
    };
    raidTypes: {
      insert: FunctionReference<
        "mutation",
        "internal",
        {
          bosses: number;
          createdAt: number;
          createdBy: string;
          guildId: string;
          name: string;
          size: number;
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
    };
    records: {
      attendance: FunctionReference<
        "query",
        "internal",
        { eventId: string; guildId: string },
        any,
        Name
      >;
      attendanceByMember: FunctionReference<
        "query",
        "internal",
        { guildId: string; limit: number; memberId: string },
        any,
        Name
      >;
      get: FunctionReference<
        "query",
        "internal",
        { eventId: string; guildId: string; subRaid?: number | null },
        any,
        Name
      >;
      list: FunctionReference<
        "query",
        "internal",
        { eventId: string; guildId: string },
        any,
        Name
      >;
      put: FunctionReference<
        "mutation",
        "internal",
        {
          attendance: Array<{
            characterId: string | null;
            characterRealm?: string | null;
            class: string | null;
            firstSeenAt: number;
            labels: Array<string>;
            lastSeenAt: number;
            memberId: string | null;
            name: string;
            snapshots: number;
            stoodBy?: boolean;
            subRaid?: number | null;
          }>;
          record: {
            addonVersion: string;
            attended: number;
            bosses?: null | {
              firstPullAt: number;
              killed: number;
              lastEndAt: number;
              total: number | null;
              wipes: number;
            };
            drops: number;
            eventId: string;
            exportKey: string;
            exportedAt: number;
            exporter: string;
            guildId: string;
            recordedAt: number;
            recordedBy: string;
            snapshots: number;
            subRaid?: number | null;
          };
        },
        any,
        Name
      >;
    };
    schedules: {
      endPaused: FunctionReference<
        "mutation",
        "internal",
        { guildId: string; now: number },
        any,
        Name
      >;
      get: FunctionReference<
        "query",
        "internal",
        { guildId: string; scheduleId: string },
        any,
        Name
      >;
      insert: FunctionReference<
        "mutation",
        "internal",
        {
          access?: "guild" | "open";
          active?: boolean;
          configVersion: number;
          difficulty?: "lfr" | "normal" | "heroic" | "mythic" | null;
          durationMinutes: number;
          guildId: string;
          instance: string;
          keystoneLevel?: number | null;
          kind?: "raid" | "dungeon" | "battleground" | "other" | "mythic-plus";
          lootMethodId: string | null;
          name: string;
          notes?: string | null;
          parts?: Array<{
            groups: number;
            name: string;
            raidTypeId: string;
            size: number;
          }> | null;
          raidTypeId?: string | null;
          recurrence: {
            endDate?: string | null;
            skipDates?: Array<string> | null;
            startDate?: string | null;
            time: string;
            timeZone: string;
            weekdays: Array<
              "sun" | "mon" | "tue" | "wed" | "thu" | "fri" | "sat"
            >;
          };
          roleTargets:
            | { healer: number; melee: number; ranged: number; tank: number }
            | { dps: number; healer: number; tank: number }
            | null;
          size: number | null;
          timings: {
            digestHours?: number;
            leadDays: number;
            lockHours: number;
            reminderHours: Array<number>;
          };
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
        { guildId: string; scheduleId: string },
        any,
        Name
      >;
      update: FunctionReference<
        "mutation",
        "internal",
        {
          guildId: string;
          patch: {
            access?: "guild" | "open";
            active?: boolean;
            configVersion?: number;
            difficulty?: "lfr" | "normal" | "heroic" | "mythic" | null;
            durationMinutes?: number;
            instance?: string;
            keystoneLevel?: number | null;
            kind?:
              "raid" | "dungeon" | "battleground" | "other" | "mythic-plus";
            lootMethodId?: string | null;
            name?: string;
            notes?: string | null;
            parts?: Array<{
              groups: number;
              name: string;
              raidTypeId: string;
              size: number;
            }> | null;
            raidTypeId?: string | null;
            recurrence?: {
              endDate?: string | null;
              skipDates?: Array<string> | null;
              startDate?: string | null;
              time: string;
              timeZone: string;
              weekdays: Array<
                "sun" | "mon" | "tue" | "wed" | "thu" | "fri" | "sat"
              >;
            };
            roleTargets?:
              | { healer: number; melee: number; ranged: number; tank: number }
              | { dps: number; healer: number; tank: number }
              | null;
            size?: number | null;
            timings?: {
              digestHours?: number;
              leadDays: number;
              lockHours: number;
              reminderHours: Array<number>;
            };
          };
          scheduleId: string;
        },
        any,
        Name
      >;
    };
    signups: {
      byMember: FunctionReference<
        "query",
        "internal",
        { eventId: string; guildId: string; memberId: string },
        any,
        Name
      >;
      get: FunctionReference<
        "query",
        "internal",
        { guildId: string; signupId: string },
        any,
        Name
      >;
      insert: FunctionReference<
        "mutation",
        "internal",
        {
          alsoRoles?: Array<"tank" | "healer" | "melee" | "ranged">;
          characterId: string;
          characterName: string;
          characterRealm?: string | null;
          class: string;
          eventId: string;
          group: number | null;
          guildId: string;
          implicit?: boolean;
          lateMinutes?: 5 | 15 | 30 | null;
          memberId: string;
          note: string | null;
          promotedAt?: number | null;
          queued?: boolean;
          role: "tank" | "healer" | "melee" | "ranged";
          rolePicked?: boolean;
          roster: "pending" | "rostered" | "benched";
          rosterDrafted?: boolean;
          rosterRole?: "tank" | "healer" | "melee" | "ranged" | null;
          rosterSpec?: string | null;
          signedUpAt: number;
          spec: string;
          specUnseat?: {
            at: number;
            from: string;
            group: number | null;
            to: string;
          } | null;
          status: "accepted" | "late" | "tentative" | "bench" | "declined";
          updatedAt: number;
          updatedBy?: string | null;
        },
        any,
        Name
      >;
      list: FunctionReference<
        "query",
        "internal",
        { eventId: string; guildId: string },
        any,
        Name
      >;
      listByMember: FunctionReference<
        "query",
        "internal",
        { guildId: string; limit: number; memberId: string },
        any,
        Name
      >;
      remove: FunctionReference<
        "mutation",
        "internal",
        { guildId: string; signupId: string },
        any,
        Name
      >;
      update: FunctionReference<
        "mutation",
        "internal",
        {
          guildId: string;
          patch: {
            alsoRoles?: Array<"tank" | "healer" | "melee" | "ranged">;
            characterId?: string;
            characterName?: string;
            characterRealm?: string | null;
            class?: string;
            group?: number | null;
            implicit?: boolean;
            lateMinutes?: 5 | 15 | 30 | null;
            note?: string | null;
            promotedAt?: number | null;
            queued?: boolean;
            role?: "tank" | "healer" | "melee" | "ranged";
            rolePicked?: boolean;
            roster?: "pending" | "rostered" | "benched";
            rosterDrafted?: boolean;
            rosterRole?: "tank" | "healer" | "melee" | "ranged" | null;
            rosterSpec?: string | null;
            signedUpAt?: number;
            spec?: string;
            specUnseat?: {
              at: number;
              from: string;
              group: number | null;
              to: string;
            } | null;
            status?: "accepted" | "late" | "tentative" | "bench" | "declined";
            updatedAt?: number;
            updatedBy?: string | null;
          };
          signupId: string;
        },
        any,
        Name
      >;
    };
  };
