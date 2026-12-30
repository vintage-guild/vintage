# Raid types: convert or split an event on the roster board

**Status:** active (2026-12-03). Issue [#418](https://github.com/vintage-guild/vintage/issues/418).
**Owner modules:** raids (raid types, convert, split, exports), coordinator (Discord posts and
notices), ui-kit and web (the Tonight board and event management).

A raid event is made for one instance and size (Hyjal Summit, 20). Signups often don't fit: too
few to fill it, or more than it holds. Leaders need to change the raid type, and on roster
night, split one event into several smaller raids, without losing signups. Each raid in a split
has its own leader and is run and recorded in game on its own.

## Today

| Piece | Where | State |
|---|---|---|
| An event's instance (free text) and size | raids `raid-update` | ✅ changeable after signups; signups kept |
| Groups from size (5 per group) | raids `roster-move`, ui-kit Tonight board | ✅ |
| The launch raids with their bosses | progress `LAUNCH_RAIDS` | ✅ data, not editable |
| A guild's list of raid types | raids `raid-type-list`, `raid-type-add` | ✅ built (PR 1); its tests run in CI; not deployed; no UI yet |
| Convert (1x) with bench overflow, type dropdown with Add new, change notice | raids `raid-convert`, ui-kit `vintage-raid-type-select`, coordinator `raid-type-changed` | ✅ built (PR 2); tests run in CI; not deployed |
| Split, sub-raid leaders, per-raid exports | raids `raid-split`, `raid-subraid-leader`, coordinator import/post, ui-kit Tonight board | ✅ built (PR 3+4, combined); tests run in CI; not deployed; no JTBD run yet |
| Several raids in one night, set at creation | raids `parts` on `raid-create`/`-update`, `schedule-create`/`-update`, `schedule-materialize`; comp-solver `parts.ts`; the site's event forms | ✅ built; tests run in CI; not deployed; no JTBD run yet |

## Decisions (Artraex, 2026-12-03)

| # | Decision |
|---|---|
| 1 | A raid type is a name, seats, and boss count. Seats are 10, 20, or 40 for now (`RAID_TYPE_SIZES`, from comp-solver's `RAID_SIZES`), so another size is a one-line change. Bosses, buff requirements, and special comp conditions come later. |
| 2 | The launch raids (Barrow Deeps 10, Hyjal Summit 20, Onyxia's Lair 40) are built in from progress's data and never stored; the guild's own are stored in raids' `raidTypes` table. |
| 3 | Raid leaders and officers (`leader` tier) add raid types and convert or split raids. Members can list them. |
| 4 | Names are unique per guild, ignoring case, spacing, and apostrophe style, including the built-ins (`RAID_TYPE_EXISTS`). A guild may add at most 50 (`RAID_TYPE_LIMIT`). |
| 5 | "Add new" lives in the raid-type dropdown on the roster board and in event management. |
| 6 | Changing an event's type before roster time updates its Discord signup post. |
| 7 | Convert (1x): one raid of the new type; anyone who no longer fits goes to the bench and the leader drags in who they want. |
| 8 | Split (Nx), still one event: 20 into 2×10, 40 into 2×20, 40 into 4×10. Each sub-raid shows as Raid 1, Raid 2, … with its own groups. |
| 9 | Each sub-raid has its own leader, assigned on the board, shown on the signup sheet and in the roster posted to Discord. |
| 10 | Each sub-raid has its own addon import string and its own export; one sub-raid's export never replaces another's. |
| 11 | Once a leader clicks **Approve and post**, the raid can't be split or converted. |
| 12 | Any type change, convert, or split posts a notice in the event's signup channel naming the new raid and size (and the count for a split), without pinging. |

## Several raids in one night (TJ, 2026-12-04)

"Barrow Deeps ×2" or "Onyxia's Lair, then Barrow Deeps ×2", set when the event or recurring
event is made, not only on roster night.

| # | Decision |
|---|---|
| 13 | The raids run back to back with the same people, on one signup post. Leaders place people into groups after signups, as for any raid. |
| 14 | An event or schedule keeps its raids as `parts` (raid type, name, seats, groups 1, 2, or 4), at most 4. `instance` is their label ("Onyxia's Lair, then Barrow Deeps ×2", comp-solver `partsLabel`). One raid in one group is a plain raid type, not parts. |
| 15 | Seats are the largest split raid (Barrow Deeps ×2 seats 20; a 40-player Onyxia runs with whoever is there), else the largest raid (`partsSeats`). Split raids in one night split the same way into the same seats (`partsInvalid`). |
| 16 | A split raid in the night is the event's sub-raid split (`subRaidCount`), so decisions 9 and 10 apply as is: each half has its own leader, import, and export. The Discord sections read "Barrow Deeps 1 of 2" instead of "Raid 1 of 2". A night that also runs a raid with everyone together (Onyxia) gets a whole-roster import too. |
| 17 | `raid-split` refuses a night split by its raids (`SPLIT_BY_PARTS`); change its raids with `raid-update parts`. A raid type, instance, or size by hand, or `raid-convert`, makes it one raid again. New raids for the night are refused after **Approve and post**, like convert and split. |
| 18 | The site's event and recurring event forms pick the raids (Groups beside each raid type, **Add a raid**). Discord's create forms type the instance by hand and don't pick raid types, so they don't set up a night of several raids; the signup post shows the label either way. |
| 19 | Changing the instance by hand to a different name clears the old raid or schedule type and any pending type notice (#703). A type or parts chosen in the edit take precedence. Size, notes and time alone keep the type. |

## Tasks

- [x] PR 1: raid types data and commands (`raid-type-list`, `raid-type-add`), launch raids built in
- [x] PR 2: raid-type dropdown with Add new on the board and event management; convert (1x) with bench overflow; Discord post update; change notice
- [x] PR 3: split into sub-raids within one event; sub-raid leaders; board layout; roster post
- [x] PR 4: per-sub-raid import strings and export recording (attendance, loot, kills); lands with or before PR 3
- [ ] JTBD job and scenario once the board can convert (PR 2)
- [x] Loot per sub-raid ([#430](https://github.com/vintage-guild/vintage/issues/430)): drops
      are scoped per sub-raid like attendance and the raid record (decision #10), so recording a
      second sub-raid's export keeps the first one's drops.
