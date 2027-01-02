# Recruiting and the public site

The open roles on the website, from an officer changing them to the public recruiting band
(`docs/features/active/role-aware-views`, the Recruiting tab), and applying to the guild, from
the recruiting post to the onboarding DM. Automated in
`apps/api/tests/jtbd/recruiting.jtbd.test.ts`.

**Cast:** Ana (Officer), Rook (Raid Leader), and a visitor who isn't signed in.

## Live setup

1. The local backend is running (`pnpm --filter @vintage/api dev:local:watch`), or the website's
   dev fixtures (`pnpm --filter @vintage/web dev`) with `?as=officer`, `?as=leader`, and
   `?as=visitor`. Fixtures reset on a full page load, so move between pages with the site's own
   links after saving.
2. Without sign-in, run commands as the system caller
   (`npx convex run commands:runAsSystem '{…}'` in `apps/api`).

## Jobs

### J21 · Edit the open roles without a deploy
**When** our needs change, **I (officer) want** to edit the open roles on the site, **so** the
public recruiting band and the hero's figures change without a deploy.
- [ ] Before anyone saves, `recruiting-get` as a visitor answers the starter band with
  `updatedAt: null`.
- [ ] In the quarters' Recruiting tab, Ana changes the headline, sets Hunter to Medium, adds a
  Druid Healer line at High and a Druid Tank line at Low, and saves. The tab says it saved and
  when; the lines re-sort high, medium, low, closed. The Role menu offers only the roles the
  line's class plays, plus Any.
- [ ] The Recruitment page (`/recruitment`, in the header nav) shows the new headline under its
  "Recruitment" title, and the table has the new lines (class with its
  icon, role, special notes, demand). When the member count can't load, the visitor hero's "roles we need most" figure counts
  the high rows.
- [ ] Ana sets Warrior to Closed and saves. The tab and the Recruitment page list Warrior with the
  closed classes at the bottom: whatever order the needs are saved in, `recruiting-get` answers
  high, medium, low, closed.
- [ ] Rook sees the tab read-only ("Officers edit the recruiting band"); `recruiting-set` as Rook
  answers `COMMAND_NOT_FOUND`.
- [ ] `recruiting-set` with a class and role listed twice answers `DUPLICATE_CLASS`, and a role
  the class can't play (a Mage tank) answers `ROLE_NOT_PLAYED`. Neither changes anything.

### J23 · Set the guild's public words without a deploy
**When** our raid nights, style, or invite change, **I (officer) want** to edit the home page's
title, facts and intro, the About page, the Discord invite, and the contact email on the site, **so**
visitors read what is true now.
- [ ] Before anyone saves, `guild-profile-get` as a visitor answers the starter profile; "Join
  the Discord" points at the Recruitment page; Privacy and Terms say to ask an officer in Discord.
- [ ] In the quarters' Guild tab, Ana changes the title (its accented end too) and the intro,
  sets the invite, adds an About section with two paragraphs, and saves. The tab says when it saved.
- [ ] The home page's title, intro and "Join the Discord" link follow; a visitor sees the facts under the
  title; About shows the new section as two paragraphs.
- [ ] With a contact email set, Privacy and Terms list it under Contact.
- [ ] An invite that isn't a discord.gg or discord.com/invite link answers `VALIDATION_ERROR`.
- [ ] Rook sees the Guild tab read-only; `guild-profile-set` as Rook answers `COMMAND_NOT_FOUND`.
- [ ] For members, the calendar's line under "Coming up" names the raid nights and signup
  timings from `schedule-list` in their time zone; change a schedule and it follows.

### J93 · Put the guild's own colors on the site
**When** our guild runs its own copy of the site, **I (officer) want** to set the buttons,
highlighted words, and second accent to our brand's colors, **so** the site looks like our guild
and not like Vintage.
- [ ] Before anyone saves, `guild-theme-get` as a visitor answers no colors and empty `css`, and
  the site shows the default colors.
- [ ] In the quarters' Theme tab, Ana picks a tan accent and highlight for the dark theme and a
  red accent for the light one. Each theme's preview and contrast lines follow as she picks; she
  saves, and the site repaints at once.
- [ ] A visitor's home page shows tan buttons with dark text and tan highlighted words; switching
  to the light theme shows the red buttons. A reload shows the guild's colors from the first
  paint.
- [ ] A highlight too dark for the dark page answers `LOW_CONTRAST`, names the pair, and saves
  nothing; the Theme tab won't save it either.
- [ ] **Reset to default**, then Save, puts every color back to the default.
- [ ] Rook sees the Theme tab read-only; `guild-theme-set` as Rook answers `COMMAND_NOT_FOUND`.

### J76 · Apply from Discord and hear back

When I want to raid with Vintage, I want to apply in the guild's Discord and hear back there, so
I don't have to find a website or an officer first.

Live checklist:

- [ ] `/vintage apply character:… class:… spec:… role:raider` opens a form for the long answers;
      submitting it says the officers have it.
- [ ] The recruitment channel (`application-config-set channelId`, officers only) shows the
      application with its labels and Accept, Ask more, and Decline.
- [ ] Ask more sends me the officer's text in a DM, and the post shows it.
- [ ] Accept marks it accepted on the post; the onboarding DM waits for the role (J34).
- [ ] Applying again while one is open says it is still with the officers, and a raider is
      told they already raid with Vintage, both before the form opens.
- [ ] On the site, signed in with Discord, `/apply` shows the same form, then my application's
      status and the officers' reply; officers see it in the quarters' Applications tab, where
      Decline asks for a second click.

- [ ] In the Applications tab, Ana rewords a question, adds a "Pick one" question in place of
      another, and saves; `/apply` and the Discord form both ask the new ones. An application sent
      before the change still shows the old wording.
- [ ] Open the form on the site and from both Discord entry points. Have Ana reword a question.
      Sending the old forms saves nothing. Discord asks me to reopen the form. The site keeps
      unchanged answers, marks the new wording and removes unavailable choices. I can send again.
- [ ] Two officers edit the same questions. The second save leaves the first change in place
      and keeps the second officer's draft on screen.
- [ ] With four questions saved, Discord's Apply buttons and `/vintage apply` answer with a link
      to `/apply` instead of a form.

### J42 · Join the Discord, then apply on the site

When I find Vintage on the website, I want to be told to join the Discord before I fill in an
application, and when to come back if the officers are swamped, so I never type answers only to be
refused. Automated in `recruiting.jtbd.test.ts` (J42).

Live checklist:

- [ ] Signed in on the site with a Discord account that isn't in the server, `/apply` shows
      "Join the Vintage Discord first" with the invite (`guild-profile-set discordInvite`) and an
      "I've joined" button; no form.
- [ ] After joining, "I've joined" shows the form within a few seconds (`member-refresh`, then
      `application-check` again). Pressed before joining, it says Discord doesn't show you yet.
- [ ] With `application-config-set limitCount:1 limitWindowMinutes:5`, a second applicant sees
      "The application limit has been reached. Try again in N minutes." on the site and from
      `/vintage apply`, and the recruitment channel gets one "Applications are paused" note.
      Set the limit back afterwards.

### J34 · Apply as a raider, get accepted, get onboarded

When I want to raid with Vintage, I want to apply from the recruiting post, be accepted, and be
told where to start once I have my rank, so I go from applicant to recruit without chasing anyone.
Automated in `recruiting.jtbd.test.ts` (J34).

Live checklist:

- [ ] `/vintage recruiting` by a raid leader posts the open needs (`recruiting-get`) with **Apply
      as a raider** and **Apply as a flex raider**. A button opens one form: character, spec and
      class ("Restoration Shaman"), about, experience, availability. A spec with no class asks
      again.
- [ ] The officers' review post has Accept, Ask more, and Decline. In the quarters' Applications
      tab the same application shows with its detail; a reply there is the same `application-review`.
- [ ] Accept answers the officer privately: "Give them @Recruit in Discord" (the role mapped to
      recruit; no ping). No DM goes out yet. With no role mapped, it says to map one.
- [ ] The officer gives the role. Within one role sync (15 minutes, or
      `npx convex run roleSync:syncAllMembers`) the member is a recruit and Random DMs the
      onboarding note with the site's address, once; a later rank change sends nothing.
- [ ] Given the role before Accept, Accept sends the onboarding DM at once.
- [ ] A member who turned DMs off (`member-prefs-set dmOptOut:true`) gets no onboarding DM, then
      or later.
- [ ] Decline still asks for a Confirm click.

### J29 · Get a weekly roster check with one-click recruiting changes

When the coming raids are short on tanks or healers, I want a Monday note in the officers'
channel that says so and offers to raise those classes on the site, so recruiting keeps up with
the roster without anyone remembering to look.

Live checklist:

- [ ] With `coordinator-config-set weeklyAssessment:true`, the first tick after Monday 16:00 UTC
      posts **Weekly roster check** to the ops channel, once.
- [ ] A healer gap offers "Raise <class> healer to high" buttons; an officer's click changes the band
      on the site; a raid leader's click is refused.
- [ ] With `agent-pause`, the note is the plain facts, not reworded.
