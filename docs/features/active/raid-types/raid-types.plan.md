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

## Tasks

- [x] PR 1: raid types data and commands (`raid-type-list`, `raid-type-add`), launch raids built in
- [x] PR 2: raid-type dropdown with Add new on the board and event management; convert (1x) with bench overflow; Discord post update; change notice
- [x] PR 3: split into sub-raids within one event; sub-raid leaders; board layout; roster post
- [x] PR 4: per-sub-raid import strings and export recording (attendance, loot, kills); lands with or before PR 3
- [ ] JTBD job and scenario once the board can convert (PR 2)
- [x] Follow-up filed: [#430](https://github.com/vintage-guild/vintage/issues/430) — loot has no
      sub-raid dimension of its own; recording a second sub-raid's export still replaces the
      whole event's drops. Attendance and the raid record are correctly scoped per sub-raid
      (decision #10); loot is not. Fix before split raids see real use with loot-method tracking.
