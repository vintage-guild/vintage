# Opt-out attendance

A guild where everyone of the raiding ranks is expected at every raid and only says when they're
out ([opt-out-attendance](../features/active/opt-out-attendance/opt-out-attendance.plan.md)).
Automated in `apps/api/tests/jtbd/opt-out.jtbd.test.ts`.

**Cast:** Ana (Officer), Rook (Raid Leader), Aeryn, Bram, Cade, Dara (Raiders), Pip (Member).
Each has one character, their main.

## Live setup

1. The local backend is running (`pnpm --filter @vintage/api dev:local:watch`), pointed at the
   Discord test server. Never turn opt-out on in the Vintage server: Vintage takes sign-ups.
2. A Wednesday schedule, and the coordinator set up with
   `coordinator-config-set {"signupChannelId": …, "opsChannelId": …, "attendance": "opt-out"}`.
3. Turn it back to `signup` afterwards and cancel the test raids.

## Jobs

### J89 · In without answering; say only when you're out
**When** my guild expects every raider at every raid, **I (raider) want** to be counted in
without answering and to say only when I'm out, **so I can** skip the weekly sign-up chore and
the bot's pings.
- [ ] After a tick, `signup-list` shows every expected rank in on their main, and not Pip (a
  member). The post reads "Everyone's in unless they're out" with **I'm in**, **Late**,
  **Tentative**, **I'm out**, and **Manage**.
- [ ] Bram presses **I'm out**: the private reply starts "**Out** for Raid night as Bramble".
- [ ] Cade adds an absence for the night after being counted in: within a tick the post counts
  one fewer in and lists **Out** Bramble · Cade.
- [ ] Bram presses **I'm in**: they're in again.
- [ ] Through T-72h, T-24h, and T-12h: no reminder replies in the signup channel, no DMs, and the
  officers' digest has no "Not answered" (it lists Cade as Absent with the reason).

### J90 · Officers set the night's group and bench; the bench is credited
**When** we run a fixed 20 with a rotating bench, **I (officer) want** to bench someone who was
counted in and have the night credit them, **so I can** keep attendance fair for the rotation.
- [ ] Dara is counted in without answering; Rook benches her (`roster-bench` or the Tonight
  board). The next tick leaves her on the bench and still in.
- [ ] After the raid, the officer records the addon export with Dara on standby;
  `attendance-list` shows Dara stood by (full credit).

### J91 · Officers post the week's plan with who's out
**When** our week is planned on one day (MWM posts Wednesdays), **I (officer) want** to write the
week's plan once and have the bot post it with who's out of each raid, **so I can** stop
collecting absences by hand and members read one post for the week.
- [ ] `coordinator-config-set {"planPost": true, "planPostDay": …, "planPostTime": …}`; Aeryn
  (a raider) can't run `coordinator-plan-set`, Ana can (`week: "next"` ahead of the post day).
- [ ] Before the post time, Rook's `coordinator-plan-preview` shows the plan and Cade out (an
  absence); nothing is posted yet.
- [ ] At the post time one **Plan for the week of …** post goes up with the plan text and
  **Out** Cade, and a second tick doesn't post again.
- [ ] Bram presses **I'm out** on the raid post: the plan post is edited to list Bramble too.
- [ ] On the site (`/officers/bot`), Ana does the same without the CLI: turns the plan post on
  under Settings, writes next week's plan under **Weekly plan**, and sees who's out and whether
  the post is up. Rook (a leader) sees the week without the editor.

### J92 · A leader takes someone off a raid, and it sticks
**When** a raider who's counted in shouldn't come to one night, **I (raid leader) want** to take
them off that raid and have it last, **so I can** set the night without the bot putting them
back on every tick.
- [ ] Cade says **I'm in**, and Bramble is counted in without answering. Rook removes both
  (`roster-remove`, previewed then confirmed; the preview says `staysOff: true`).
- [ ] After two ticks neither is back in `signup-list`; the post lists **Out** Bram · Cade, and
  `raid-get` shows both in `removedMembers` with Rook and the time.
- [ ] Rook runs `roster-restore` for Bram: the next tick counts Bramble in again.
- [ ] Cade presses **I'm in**: their own answer puts them back in.
