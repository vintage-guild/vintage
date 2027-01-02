# Weekly raid recap

**Status:** active (2026-12-30). Step 1 built and tested; the page is out for raiders' feedback, with no link to it, and the post is off. **Owner modules:**
coordinator (the clock, the posts, the approval), raids (raid groups), logs (Warcraft Logs reports),
apps/api (what the recap reads, the logs sync, the Discord button), web (the Bot tab).

Every Friday at 9:00 a.m. Central the bot posts the week's raids in the announcement channel. It
reads what's already recorded: the addon export, else the guild's Warcraft Logs report, Gargul loot,
and the progress ledger.

## Decisions (guild master, 2026-12-30)

- Friday 9:00 a.m. Central, since the OnO Raiders raid on Thursday nights (changed from Thursday on
  2026-12-31). The day, time, zone, and channel are settings.
- OnO Raiders get their own heading for the raids they run themselves. When they join the main raid, as
  for Onyxia, they and their loot are listed with everyone else there (2027-01-01).
- Week-to-week comparisons (step 2 on) stay inside one raid group.
- The main raid mixes people on split nights, but its tanks and healers stay the same, so each half
  is matched to a group by them.

## Step 1: what's recorded

- **Raid groups** (`raid-group-*`): a name, its recurring raids, whether it's OnO, and its regular
  tanks and healers. `groupRuns` decides who ran each raid or half; officers pick when it can't.
- **The post** (`recap-post.ts`; guild master, 2027-01-01): a title linked to the recap page over a picture of
  the week's totals. No names and no pings, since the page has the rest.
- **The picture** (`recap-card.ts`, apps/gateway `recap-picture.ts`): up to four totals (bosses down, first
  kills, faster kills, personal bests, BIS wins) and a tile per raid with its art and bosses killed. The
  gateway draws it at `/recaps/<post day>/card.png` from `GET /gateway/recap-card`. Anyone with the address
  can open it, signed in or not, from a day before the post, so it never has names. Its address in the post
  changes with the totals, so a late export gets a new picture.
- **The link card:** a pasted `/recaps/<post day>` link shows the same title and picture. Link-preview
  crawlers don't run the site, so `apps/web/vercel.json` sends them to the gateway (`recap-link.ts`). Every
  other page keeps the site's own card.
- **The page** (`/recaps/<post day>`, `/recaps` for the newest): the same week in full, a chapter
  per raid with its team over the banner, then takeaways and its loot table. Anyone signed in reads a posted recap
  (`coordinator-recap-get`); teams are for recruits and up, like `attendance-list`. Raiders
  and up also read the next one, and past weeks that never posted, as drafts. Nothing in the navigation
  links here yet (guild master, 2026-12-31: raiders and officers look it over first).
- **Item icons:** Discord needs a URL per icon, which the item table doesn't have, so the hourly
  item lookup now covers every BIS win too.
- **The draft:** the leads channel gets it the day before, with the raids still missing an addon
  export or Gargul loot and an **Approve** button. `recapApproval: false` posts without waiting.
- **Split raids** (guild master, 2026-12-31): each half is its own team in the recap ("Barrow Deeps,
  Team 1", or its raid group's name), with its own people, takeaways, and loot, and the post heads those
  by team too. A raid or half nobody logged or exported still shows once loot from that night is in, with
  who was signed up and the BIS loot they won.
- **Order** (guild master, 2026-12-31): Hyjal Summit first, then the other raids by date.
- **Late exports:** the post is edited for 48 hours. An unapproved recap goes out on approval inside
  those 48 hours, and not after.
- **Warcraft Logs** (guild master, 2026-12-31): a raid nobody exported gets its bosses, wipes, time,
  and team from the guild's log, and every raid with one links to it. `recap-logs.ts` matches a report
  to a raid by place, time, and who was in it (against the signups, or the export's attendance), so
  the main raid and OnO Raiders in the same place on one night don't share a log, and a raid two
  people logged counts once. An export always wins. A raid the same people logged that night that
  wasn't on the event (Onyxia on the way to Barrow Deeps) is added too. A first kill only the logs have is shown unless
  the ledger already lists that boss.
- **Takeaways** (guild master, 2026-12-31; `recap-takeaways.ts`), in two parts. **Highlights:** first
  kills, every boss's time beside last week's with slower ones in red, bosses that went down or no
  longer took a wipe, and personal best parses. **Lessons learned:** the three bosses that wiped the
  raid most, against last week, with the closest try and what killed people first. Last week's night is the one in the same raid with at least half of the same people.
  A half of a split raid is compared with whichever of last week's teams it shares the most people with.
  Lessons name abilities, never people.
- **Personal bests:** a parse counts when it beats that raider's best on the boss, in the same spec, in
  every earlier log on the guild's page (the logs module's `parses` table), so missing a week doesn't matter. Kills
  in other guilds' logs aren't seen. One line per raider with their highest, from 75 up; it opens to their others, and
  each parse links to that kill's parses on Warcraft Logs. Percentiles are
  Warcraft Logs' own as of the raid, so a stored one doesn't drift. A report can be ranked after its
  upload, so the sync reads one without parses again for three days.
- **Weapons first:** weapon wins lead.
- **The Bot tab:** the settings, the next and last recap, what's missing, and the raid groups.

A raid between the draft and the post (Thursday night, when the OnO Raiders raid) is added to the recap after it was approved.

## Standouts

Small boxes above the takeaways for raiders far above the raid's average (guild master, 2027-01-01): four
to eight a raid, and only good ones. What needs work is for officers, never on the recap.

- **Pool:** damage to bosses, damage to adds, healing, casts, consumables used,
  consumables at once, potions and runes, bombs, interrupts,
  dispels, healing potions and healthstones, no early deaths, least avoidable damage, no avoidable damage.
- **Cockroach** is on every raid: the fewest deaths, kills and wipes together, with everyone who tied. When
  more than five tie, the least damage taken breaks it. Only raiders in at least 80% of the fights count. It doesn't count toward a raider's two boxes.
- **Most healing** gives the next two numbers, like dispels, since only healers compete.
- **Damage tanked is never a box** (guild master, 2027-01-02): it is always the main tank.
- **Button masher** is the most casts, without auto attacks or pets, and has to pass the bar like the rest.
- **Friendly fire and Raid Piñata** are damage done to and taken from other raiders, only in fights with mind
  control. Hurting yourself and boss effects that spread between raiders don't count. Hitting a raider who is
  under mind control does. They show whenever there was mind control, with the next two numbers.
- **Eight a raid:** the highest scores first, then the best below the bar. Each further consumables box
  counts half as much as the last, so a raid isn't all potions.
- **Most consumables used** is never on a raid with Most potions and runes, Most healing potions and healthstones,
  or Most bombs (guild master, 2027-01-02). It counts all three, so the same raider would win both.
- **What a box says:** the raid's average that night, never "normal", which reads as good enough. Dispels and
  interrupts give the next two numbers instead, without names and never a zero, since few raiders do either. Different
  numbers each get their own line beside their raider; people who tied share one number. Three or more on one number
  go by first name on shared lines, so the box stays as short as the others. Each box has a game icon for its topic.
- **Score:** how many typical spreads (1.48 × the median distance from the median) someone is from
  everyone in that raid this week and last. Counts most raiders have none of need a minimum spread: 5 for
  interrupts and healing items, 6 for bombs.
- **The bar** is 1.5. Something most raiders don't manage, like no early deaths, counts when three or
  fewer did. At most two boxes a raider.
- **Damage** is from boss fights only, pets and totems included. Adds are everything in those fights that
  isn't the boss.
- **Consumables** are only buffs Warcraft Logs labels Consumable, so raid and class buffs never count. A
  number more than three raiders tie on gets no box, since nobody stood out.
- **Early death:** any on a kill, or one of the first three on a wipe, since everyone dies after that.
- **Avoidable damage** is a list of abilities per boss to keep up by hand, in
  `modules/logs/src/domain/totals.ts` with the others.
- **Where it comes from:** the logs module reads each raider's totals with a new report, four times a day.
  `recap-standouts.ts` in the coordinator picks the boxes when the recap is opened. The totals stay on the
  server; only finished boxes leave it.

## Later

2. Which early deaths were avoidable, with no names in the public post.
3. Trends over several weeks.
