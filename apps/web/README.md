# @vintage/web

The Vintage website: a Vite SPA on FAST-AF's router (`@microsoft/fast-router`, vendored) and
[`@vintage/ui-kit`](../../packages/ui-kit/README.md).

```bash
pnpm --filter @vintage/web dev     # http://localhost:5173
pnpm --filter @vintage/web build   # dist/
```

| Route | Page |
|---|---|
| `/` | Home, one page of sections ([feature plan](../../docs/features/completed/home-page/home-page.plan.md)): the hero (identity pills, the visitor title from `guild-profile-get`'s `headline`, figures from `progress-get` and `recruiting-get`); signed out, **About** (`guild-profile-get`'s about lead and sections, linking to `/about`); **Raids** (the next raid as a `vintage-signup-card` with the member's own answer via `signup-set`, when the roster is due (`raid-list`'s `locksAt`) and, in a full raid, their place in line (`signup-list`'s `queuePosition`), the rest of the calendar from `raid-list`); **Progress** (`vintage-boss-ledger` from `progress-get`); **Recruiting** (a cream band with the open roles from `recruiting-get`, each row led by its class icon, and a "Roster" link to `/roster`); **News** (the coordinator's log from one `coordinator-log` batch for upcoming raids, and, for members and up, the first open poll from `poll-list` / `poll-get` as a `vintage-poll-card` that votes through `vote-cast`; visitors get a note without asking the server) |
| `/polls`, `/polls/<id>` | **Off while the `polls` flag is (`@vintage/features`): not routed, so a page not found, with no header link or home card.** Members and up (by the role view): open polls as voting cards, including ranked ones, which Discord links here for, and the last ten closed ones with their result when the poll shows it (`poll-list`, `poll-get`). Visitors get the sign-in card |
| `/calendar` | Friends and up, linked from the header and the home page's Coming up: the officers' Calendar desk read-only (`vintage-calendar-desk` without `can-edit`, `hide-schedules`): the month (choosing a raid opens its card) or the agenda, over `raid-list` for the month in view (every status; moving the month reads again). Each raid's name links to its raid page, where people answer; a raid Vintage hasn't posted on Discord yet is marked with when it posts (`posted`, `postsAt`). Friends see open raids only, as `raid-list` allows. No leader actions, and no `schedule-list` or `coordinator-status` read. Visitors get the sign-in card |
| `/raids/<id>`, `/r/<code>` | One raid for members and up (and open raids for Friends; visitors get the sign-in card and return to `/r/<code>` after signing in): resolved via `raid-get` (by `eventId` or case-insensitive 6-char `shortCode`); shows the name, kind, start in the member's zone, instance, size, and when the roster is due (`locksAt`, via `lockLabel`) or the status from `raid-get`; while it takes answers, the page is the home page's next-raid card (`vintage-signup-card` with the instance and size, the raid's notes, the member's answer and place in line, and `vintage-raid-post` open with who's coming from `signup-list`, or the card's counts for ranks that can't read the signups); for completed raids with a recorded export, a **Raid report** section showing bosses, attended and stood-by raiders (`attendance-list`, recruits and up), and recorded drops (`loot-list`, members and up); and, once it stops taking answers, `vintage-raid-roster` with the counts from `raid-get`, who is coming by role with the queue apart, in `queuePosition` order, from `signup-list` (recruits and up), and the comp and its gaps from `comp-suggest` (raiders and up). Where the rank can't read one, the server's refusal shows as a note in its place. Linked from the home page's Raids section, the quarters' Tonight tab, and Discord raid posts. Subscribed live through `watchCommand` (`commands:read` via Convex `onUpdate` in production, and host mutation listeners in dev fixtures), so others' answers, roster locks, and recorded reports appear without reloading; `/` Raids and `/officers` Tonight subscribe live the same way |
| `/about` | The guild in its own words: `guild-profile-get`'s lead and sections, edited in the quarters' Guild tab |
| `/profile` | Your Discord avatar, name, rank, and main, then `vintage-member-prefs`: main character (`character-update`), the time zone raid times show in, and reminder DMs (`member-prefs-set`). A change refreshes the session so times follow a new zone. Sign-in card when signed out; a note when signed in but not in the guild |
| `/characters` | Battle.net first: "Add your characters" (`vintage-battlenet-connect`: sign in with Battle.net, then Link or Add each confirmed character through `armory-battlenet-add`); "Yours", a card per character over `member-me` (`vintage-armory-card`, with `vintage-raid-setup` in its `raid` slot: make main, raid spec, role, and other roles through `character-update`; Edit details; Remove through `character-remove`, preview then confirm); and "Add one by hand", folded (`vintage-character-form`, also the edit form; hand-added characters show Unverified). Sign-in card when signed out |
| `/gear`, `/gear/<character id>` | A character's best-in-slot list by gear slot over `gear-get`, saved with `gear-set`: picked by hand from the item table, or copied from a Wowhead gear planner link through `gear-link-read`; slots used this tier (`bis-slots-get`, raiders and up) are marked. Yours from the header's raiders area (the member menu for members and recruits), others' read-only from the Roster; officers edit any. `/wishlist` redirects here |
| `/loot` | Raiders and up, linked from the header's raiders area, with a link to your own list on `/gear`. It opens on the **Loot log**: every award and its rolls over `gargul-list`, filtered by raid, player (the winner), roll type and item slot; each raid's heading counts its loot and folds it. **BIS slots** (`?view=slots`): which gear slots each raider has used with a BIS win and how many, sortable by name or count, over `bis-slots-get`, for this tier or a past one. Only raiders with loot in the tier are listed; recruits and pugs with loot are in a collapsed table below. Officers also import with `gargul-import`, correct, add, remove and restore awards with `gargul-award-*`, and start or change tiers with `loot-tier-start` and `loot-tier-update`; for everyone else `vintage-loot-desk` is `readonly` |
| `/loot/<character name>` | Raiders and up, linked from the names on `/loot`: everything that character won, by raid tier, over `loot-log-get` |
| `/roster` | Everyone, signed in or not, linked from the header: every character level 10 and up in the in-game guild from `armory-guild-roster` (the armory hides lower ones; a note under the last table says so). A fold-out Raid composition drawer on top summarizes the raid pool (toggleable between the core raid roster, raid + flex & recruits, and OnO raiders, who are never charted with raiders) with a declared role-share bar and vertical column charts by class and declared raid role (with flex counts from the other roles members can play, never guessed from armory farming specs); clicking a bar sets the Class or Role filter. Then sections by Blizzard's rank index (`RANK_NAMES` in `pages/roster.ts`): the raid roster (Guild Master 0, Officer 1, Raider 3), then OnO (One Night Only) Raiders (4), Flex Raiders (5), and Recruits (6) as sub-sections, then Members & alts (Officer Alt 2, Members & Alts 7, anything unnamed). Blizzard's index is the game's rank number minus one. Each row: the full in-game name linking to the armory page in a new tab (marked by an arrow-out-of-box icon), portrait (class icon until Blizzard's), for recruits and up, the member's Discord name from `member-list` when a member claims the character (else "Not linked"; the column is hidden for visitors and members), level, declared main raid role and the other roles it can play (inline editable by officers on any row via `character-update` or `armory-guild-roster-role-set`, and by signed-in members on their own linked character; Also plays offers only the roles its class can play, and no choice for a class with one role), spec, professions as icons with their level (primaries with a bar toward the cap, Cooking, First Aid, and Fishing smaller after a rule; the name and cap in the tooltip), each linking to the character's crafting page at that profession (`/professions/character/<slug>#<profession>`), and rank. Search by name (the character's, and its Discord name for recruits and up), rank, class, and role filters (Role matches the declared main role), and sort by name, level, or rank (by default rank, then level highest first); cards on phones. The dev fixtures seed one roster sync (`fixtures/roster.ts`) |
| `/professions`, `/professions/<name>`, `/professions/character/<slug>` | Everyone, linked from the header. The overview: a card per crafting profession from `armory-profession-list` (its icon, crafter count, how many of Blizzard's recipes someone knows, and the best three crafters), each linking to the profession, and a recipe search across them all (2+ letters, after a short pause in typing) through `armory-recipe-search`, which also finds recipes nobody knows ("No one yet"); a crafter's name opens their crafting page. A profession (`/professions/blacksmithing`, from `armory-profession-get`): every recipe in Blizzard's categories with how many of each are known, each recipe's best three crafters in class color linked to their crafting page (below) with their skill and the rest behind "+N more", or "No one yet"; a name filter and an All recipes / Known in the guild toggle. A Character search on the overview suggests roster names (level 10+, from `armory-guild-roster`) and opens `/professions/character/<slug>` (`armory-character-recipes`): the character linked to its armory page, and per crafting profession its skill and its Known and Missing recipes, with a name filter. Every recipe has its item's icon (an enchant's own; the profession's until the recipe has synced) and name in the item's quality color, as on the loot pages, over one line on what it does or makes, and links to its crafted item on Wowhead's Forever section in a new tab (a Wowhead search until the item has synced), and hovering or focusing it shows a tooltip from `armory-recipe-get`: the item in its quality color, its level and Blizzard's tooltip lines, or what the enchant does, then the reagents. It is the loot pages' tooltip (`src/gear/item-view.ts`), a popover so it sits above the footer and the fixed bars. The dev fixtures seed a small catalog with a few recipes nobody knows |
| `/privacy` | What the site keeps, why, and how to have it removed (`pages/privacy.ts`); keep it true when a module stores something new |
| `/terms` | Ground rules, the Blizzard non-affiliation notice (`pages/terms.ts`); `content/legal.ts` holds the updated date |
| `/recaps`, `/recaps/<post day>` | The weekly raid recap (`src/pages/recap.ts`): the hero, a chapter per raid with the team, highlights and lessons from its log, and BIS loot, then the OnO Raiders. Signed-in members; raiders and up also see drafts. Not in the navigation yet |
| `/recap/example` | The recap for the week of Jan 1, 2027 with log results read by hand (`content/recap-example.ts`, no names), for raiders' feedback (`src/recap-example.ts`). Raiders and up; nothing links to it. Delete both files once the site reads logs |
| `/officers/events`, `/officers/guild`, `/officers/bot` | The officers' quarters in three sections, each a header link in the officers area (`src/nav.ts`, `src/officer-sections.ts`): **Events** (Tonight, Calendar, Progress, and a link to `/loot`; older `?tab=loot` links go there too), **Guild** (Guild, Theme, Recruiting, Applications, Discord roles, and Polls when the flag is on), and **Bot** (the Bot tab, no tab bar). A bare `/officers?tab=…` (older links) opens the section holding the tab and rewrites the address; `?tab=roster` opens Discord roles. For leaders and officers (others get a sign-in card or a note): the Tonight tab (`vintage-tonight`) over `raid-list`, `signup-list`, `comp-suggest`, `coordinator-status`, the roster commands, `addon-import-get`, **Check export** over `raid-export-check` (paste the addon's export and pick the raid, the one that started last by default, from `raid-list` over the last week and the next day; read-only), and **Record export** over `raid-export-record` (officers only, preview then confirm, recording attendance, loot, and progress kills); the Calendar tab (`vintage-calendar-desk`, `?tab=calendar`) over `raid-list` (a month back, two ahead, every status) and `schedule-list`, with one-offs, moves, cancel (preview, then confirm), done, and schedules added, edited, paused, and created now, plus Random's progress on each raid coming up from `coordinator-status` and replace a signup post; the Bot tab (`vintage-coordinator-desk`, `?tab=coordinator`) over `coordinator-status` and `coordinator-log` (upcoming raids and the last week's), with pause, resume, run a check, the settings (attendance mode and the weekly plan post among them; officers save, leaders read them), the **Weekly plan** (`vintage-weekly-plan` in the desk's `plan` slot) over `coordinator-plan-preview` for this or next week (the plan, who's out of each guild raid, whether the post is up; officers save the plan with `coordinator-plan-set`, leaders read it), and the log after them; the Polls tab (`vintage-polls-desk`, `?tab=polls`) over `poll-list` and `poll-results`, with open, close and cancel (preview, then confirm) and the sweep; the Recruiting tab (`vintage-recruiting-desk`, `?tab=recruiting`) over `recruiting-get`, saving with `recruiting-set` (officers; leaders read it); the Guild tab (`vintage-guild-profile-desk`, `?tab=guild`) over `guild-profile-get`, saving with `guild-profile-set`; the Theme tab (`vintage-guild-theme-desk`, `?tab=theme`) over `guild-theme-get`, saving with `guild-theme-set` (officers; leaders read it), with a preview and the contrast of each pair per theme, then repainting the site; the Progress tab (`vintage-progress-desk`, `?tab=progress`) over `progress-get`, recording with `kill-record` (closed until the raids unlock); the Roster tab (`vintage-roster-desk`, `?tab=roster`) over `member-list` and `guild-roles-get`, saving the role map with `guild-roles-set` (officers; preview, then confirm) |
| `/oauth/sign-in` | Connecting an MCP client (Claude, Codex; #9): Better Auth sends the member here with a signed query (`vintage.oauth` from `@vintage/web-session`). Signed out, the sign-in card starts Discord sign-in, which comes back with the query intact; signed in, "Continue as <name>" (`oauth.continue()`, only on click) goes to consent, or straight back to the app if they approved it before, with "Not you? Sign out". No pending query: a note to start from the app. Errors say to start again from the app |
| `/oauth/consent` | The app's self-declared name from `oauth.client()` ("An app" without one, never styled as verified), what each scope allows (`commands`: run commands as you at your rank; `offline_access`: stay connected), where the answer goes (the host of the signed `redirect_uri`, or "an app on this computer" for loopback: the part an impostor can't disguise), and Approve / Deny (`oauth.consent()`), each back to the app. Signed out: the sign-in card, and no read. The app's name is the only read before the member acts |
| `/ui` | Dev only: every ui-kit element (and the theme switch), for checking both themes |

- `index.html` is the shell: the sticky `vintage-logo-header` (the single-color vector logo
  in the text color, section links, the section context and its action, the member menu, and
  the scroll-progress line), `<fast-router>`, and the footer with the build date. Vite inlines
  `assets/brand/vintage-logo.svg` at build time.
- **Section links.** The nav, the hero buttons, and the header's section action point at the home page's sections, which live
  inside its shadow root, so a fragment alone would find nothing and the router would read
  `/#raids` as a route. Links carry `data-section-link="<section id>"` (the header's action gets
  it from its `action-section`, set when the section's action is a fragment);
  `src/site-context.ts`
  takes the click before the router, scrolls on the home page, and from another page navigates
  home and scrolls once it mounts. The same module puts the section in view on the header and
  marks its nav link, and keeps the progress line in step with scroll.
- **The member menu** (`vintage-member-menu`) shows the session's Discord avatar, name, and
  rank with Profile and Characters links, and Sign out when signed in for real. Signed out, the
  header shows a Sign in button instead. The dev fixtures use a generated initial and no sign-out.
- **Sign-in** (`src/connect.ts`) goes through
  [`@vintage/web-session`](../../packages/web-session/README.md): Discord sign-in, the session,
  and the `CommandClient` over Convex. The shell waits for the first known session (including
  the return from Discord) before the router mounts a page, then reloads when who is signed in
  or their tier changes, so the page is composed for them; a new time zone just updates the
  session. A direct home load reuses the characters from `member-me` once. Returning home after
  editing characters reads `character-list` again. Signed-out and public visitors skip both
  `raid-list` and `character-list` on home. Tab focus re-reads the session for rank changes from role sync.
  The sign-in card and
  the header button raise `sign-in-requested` and the shell answers, so ui-kit never sees the
  auth client. Someone signed in with Discord who isn't in the guild's server has no member id
  and is `public`, so they see the storefront. The server is the build's `VITE_CONVEX_URL`
  (there is no built-in default, so one guild's site can't talk to another's server): a Vercel
  build fails without it, and any other build warns and stays signed out. If the server can't
  be reached the site stays up, signed out.
- **Guild identity** comes from build env, so a second guild's copy of the code differs only in
  env and assets. `src/brand-env.ts` reads it; `vite.config.ts` fills `index.html`'s
  `{{brand.*}}` placeholders (title, description, link previews, footer) and the header logo;
  `src/brand-init.ts` hands it to ui-kit's `setBrand` before any element renders. Unset, every
  value is Vintage's:

  | Variable | Default | Used for |
  |---|---|---|
  | `VITE_GUILD_NAME` | `Vintage` | Title, link previews, footer, router title, page copy |
  | `VITE_BOT_NAME` | the guild's name | What the site calls the bot (the coordinator's log, Ask …) |
  | `VITE_SLASH_COMMAND` | `vintage` | `/vintage …` hints on the site |
  | `VITE_SITE_URL` | `https://vintageguild.gg` | `og:url`, `og:image` |
  | `VITE_SITE_DESCRIPTION` | Vintage's line | `description`, `og:description` |
  | `VITE_OG_IMAGE_ALT` | "The <guild> logo beside an orc warrior facing a dragon" | `og:image:alt` (the image is `public/og-image.jpg`) |
  | `VITE_DEFAULT_TIME_ZONE` | `America/Chicago` | The calendar's guild clock until a schedule names a zone, and the raid form's default. Match the Convex env's `VINTAGE_DEFAULT_TIME_ZONE`; an unknown zone fails the build |
  | `VITE_HERO_ART` | `public/art/forever-dragon.webp` | The home hero's art, repo-relative `.png`/`.webp`/`.jpg`, served at `/brand/<file>`. Keep Vintage's layout: the subject right, dark low-detail space on the left where the text sits, edges falling off to the canvas |
  | `VITE_HERO_ART_PHONE` | `VITE_HERO_ART`, else `public/art/hero-phone.webp` | The hero on phones (40rem and under), portrait, dark at the top where the headline goes |
  | `VITE_BOT_ART` | `public/art/coordinator-raven.webp` | The bot's portrait beside the coordinator's news ("From <bot>"), repo-relative, square with a transparent background (640 px is plenty) |
  | `VITE_BRAND_LOGO_SCALE` | `1` | The header logo's size against Vintage's, 0.5 to 2.5 (`1.4` makes a wide wordmark read at about the same height); anything else fails the build |
  | `VITE_BRAND_LOGO` | `assets/brand/vintage-logo.svg` | Header logo, repo-relative. An `.svg` is inlined and follows the theme; a `.png`, `.webp`, or `.jpg` is an `<img>` served at `/brand/<file>` |
- **Guild colors** are data, not build env: officers set them in the quarters' Theme tab
  (`guild-theme-set`). `src/guild-theme.ts` reads `guild-theme-get` at start (the reveal waits for
  it, within its cap) and puts its `css` in one `<style id="guild-theme">` whose `:root…`
  selectors outrank the token stylesheet. It caches the colors in localStorage
  (`vintage-guild-theme`), and `public/first-paint.js` applies the cache before the first paint,
  so a later visit never flashes the default colors; `src/guild-theme.test.ts` runs that file to
  keep its copy of the rules equal. Unset, nothing is added and the site is Vintage's.
- **Game flavor:** `VITE_GAME_FLAVOR` (`forever`, the default, or `retail`; `src/game-flavor.ts`)
  is read at build time and matches the Convex env's `VINTAGE_GAME_FLAVOR`. `main.ts` hands it to
  ui-kit (`setGameFlavor`) before anything renders, so class pickers, specs, roles, the roster's
  class chart, level cap and secondary skills, and Wowhead links follow the guild's game.
- **Fonts** are self-hosted from Fontsource (Bitter variable for display, IBM Plex Sans and
  Mono), imported in `src/main.ts`; the families are design tokens. `index.html` preloads one
  file, Bitter's latin upright woff2 (variable, so every weight), for the hero headline; Vite
  emits it once, at the hashed URL the stylesheet uses. `src/preload.test.ts` keeps the preload
  pointed at the display family's file.
- **Art** (`public/art/`, Bloodfen's generated pieces, used with permission; not covered by the
  code license) is listed in `src/content/art.ts`: the hero and its portrait for phones
  (`art-phone-src`), one scene per launch raid behind its ledger row (dimmed until the raids
  unlock), the shield and staff on the Recruitment page, the coordinator's raven beside the news
  heading, and the dusk sky under the footer. The tab and home-screen icons (`public/icon-*.png`,
  `apple-touch-icon.png`) are sized from the square emblem in `assets/brand`. The link-preview
  card (`public/og-image.jpg`, 1200×630, the Open Graph tags in `index.html`) is the hero art
  scaled to the card's height, a dark fade on the left, and the color logo
  (`assets/brand/vintage-logo-color-800.png`) over it.
- Theme: `data-theme` on `<html>` (`vintage-dark` default, `vintage-parchment`), saved in
  `localStorage` and applied before first paint. The switch lives on `/ui` for now.
- **Development fixtures** (`src/fixtures/`): in dev, `main.ts` installs an in-memory guild
  behind the real command registry (identity, raids, progress, polls, applications, and coordinator commands
  over the modules' memory stores), seeded only through commands: `member-sync`,
  `character-add`, `raid-create`, `signup-set`, `coordinator-config-set` and `coordinator-run`
  (a real tick against a fake Discord, whose logged actions feed the News section),
  `poll-create` and `vote-cast`, and two open `application-submit`s from Discord accounts that
  are not members, so the quarters’ Applications tab has something to review. Random, the officers’
  side panel, answers through the real agent commands with a stand-in turn (`src/fixtures/agent.ts`):
  a progress note, a real read (or a prepared change for "lock"), then the answer, with no OpenAI. It signs in a fixture member chosen by the dev switch
  (`src/fixtures/persona.ts`): `?as=visitor|member|recruit|raider|leader|officer`, remembered
  for the tab and set by the floating "View as" control; the default is Bloodfen, a flex raider,
  and visitor signs in nobody and runs commands as a public caller. No kills are seeded (today
  is before the raids unlock), so the ledger shows the pre-launch state; `/ui` shows a raiding
  one. Pages read through the normal `CommandClient`, the same one the live server answers.
  `?as=live` uses the real server and Discord sign-in from the dev server instead: real
  members, and production data (production's `SITE_URL` allows http://localhost:5173). It
  needs `VITE_CONVEX_URL` in `apps/web/.env.local` (Vintage's is
  `https://dusty-sardine-902.convex.cloud`); without it the page stays signed out and the
  console says why.
  Production builds always connect to the server and leave the fixtures out.
- `src/session.ts` is the sign-in seam: `currentSession()`, and `signIn` / `signOut` /
  `refreshSession`, which do nothing until a backend installs handlers (`canSignIn()`).
- **Views** (`src/view.ts`, [feature plan](../../docs/features/active/role-aware-views/role-aware-views.plan.md)):
  the home page composes by the session's tier. Visitors get the storefront; members, recruits,
  and raiders get a compact hero with their own figures and "Your next raid" on top; leaders
  and officers get the same plus the officer strip above the hero. The shell loads the member
  menu only for signed-in sessions. Home waits for the elements its view needs before rendering,
  so visitors skip the signup card, raid post, poll card and officer strip. The view only
  orders sections; each command's tier is still the gate. A section the session's tier can't read
  isn't rendered at all (`HOME_SECTIONS`): visitors get Progress and About; `member` tier and up
  get Raids, Progress, and News. The open roles are their own page, `/recruitment`. While a
  read is pending, its section says it is loading, so a slow connection never reads as "nothing
  here".
- **OAuth pages** (`src/oauth.ts`, `pages/oauth-*.ts`): `connectSite` installs the connection's
  `vintage.oauth`; in dev the fixtures install a stand-in (`fixtures/oauth.ts`) that accepts any
  `sig` and walks sign-in → consent → home, so try
  `/oauth/sign-in?client_id=claude&scope=commands%20offline_access&redirect_uri=https%3A%2F%2Fclaude.ai%2Fcb&sig=x`.
  The signature covers every query parameter, so the pages never add one, and the shell leaves
  out the two controls that would (the dev "View as" switch and "Preview as") there. An app
  connects as who is really signed in. `vercel.json` forbids framing `/oauth/*`.
- **Preview as** (`src/preview.ts`): leaders and officers get a control at the bottom right, on
  the live site too, to see every page as a visitor, member, recruit, raider, or (for officers)
  raid leader. `?preview=<tier>` picks one and the tab remembers it; `?preview=self` ends it.
  The session is capped to that tier (`currentSession()`; `realSession()` is who is signed in),
  reads above it answer `COMMAND_NOT_FOUND` by the manifest's tiers, and every action answers
  `PREVIEW_ONLY`, so nothing is saved while previewing.
- **First paint** (`index.html`): a small inline style paints the theme's canvas and text and hides
  the header at its own height until its element is defined, so the inline logo never flashes
  page-wide; `src/first-paint.test.ts` keeps those literal colors equal to the tokens. The saved
  theme and a 4-second reveal fallback run from `public/first-paint.js`, a blocking script in
  `<head>` (not inline, because of the CSP below).
- **Times** (`src/dates.ts`) always show their zone, in the member's profile zone when they
  have set one (`member-prefs-set timezone`), else the browser's. The hero's "8–11 pm CT" pill is
  the guild's stated time; the cards show the viewer's.
- **Discord invite:** `DISCORD_INVITE_URL` in `src/content/recruiting.ts`, null until the GM
  sets it; the calls to action then point at the Recruitment page.
- **Deployed** on Vercel as `vintage-web`: https://vintageguild.gg (www redirects to it; https://vintage-web-pi.vercel.app also serves it). `vercel.json`
  here sets the build and an SPA fallback, so deep links like `/officers` load the app. Every push
  to `main` deploys it, and each PR gets a preview (SETUP.md → Deployments).
- **Security headers** (`vercel.json`, every path): a Content-Security-Policy, `nosniff`, and
  `strict-origin-when-cross-origin` referrers. The session token sits in localStorage, so the CSP
  is what keeps an injected script from taking it: scripts only from this origin (no inline
  script anywhere, `index.html` included), connections only to Convex deployments
  (`https`/`wss` on `*.convex.cloud`, `https` on `*.convex.site`, so each guild's deployment works
  without editing the policy), images from this origin, Discord's
  avatar CDN, and the Wowhead class and spell icons, and no framing. Styles allow `'unsafe-inline'`
  because the elements bind `style` attributes. A new third-party origin needs the policy updated
  too; `src/security-headers.test.ts` checks it.
