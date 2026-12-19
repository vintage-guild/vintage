# site module

The website's editable copy: the recruiting band on the Recruitment page (headline, pitch, and
the lines the guild is recruiting: a class, the role it's wanted for, special notes, and how much)
and the guild profile (the
hero's title, facts and intro, the About page, the Discord invite, the contact email), and the guild's
colors over the site's themes. Officers set them from the officers' quarters (Recruiting, Guild,
and Theme tabs), Discord, or an agent; everyone reads them.
Maturity: **official**.

## Shape

| Path | Holds |
|---|---|
| `src/contract.ts` | `ClassNeed`, `NEED_LEVELS` (high, medium, low, closed), `NEED_ROLES` (any, tank, healer, melee, ranged), `RECRUITING_LIMITS`, the `Recruiting` view, `STARTER_RECRUITING`; `ProfileHeadline`, `PROFILE_LIMITS`, the `GuildProfile` view, `STARTER_PROFILE`. The only import other modules may use |
| `src/theme.ts` | The guild colors' view (`GuildTheme`, `GUILD_THEMES`, `STARTER_THEME`), re-exported by the contract |
| `src/store.ts` | `SiteStore` port (`getRecruiting`, `putRecruiting`, `getProfile`, `putProfile`, `getTheme`, `putTheme`), `SiteDeps`, `command` |
| `src/commands/` | `recruiting-get` / `guild-profile-get` / `guild-theme-get` (public) and `recruiting-set` / `guild-profile-set` / `guild-theme-set` (officer) |
| `src/testing.ts` | Memory store, same behavior as the component |
| `convex/` | The `site` Convex component: the `recruiting`, `profile`, and `theme` tables, one row each per guild |

## Rules

- **One recruiting row per guild.** `put` replaces it; there is no history yet. Until the first
  save, `recruiting-get` answers `STARTER_RECRUITING` with `updatedAt: null`, so the band never
  goes blank and a fresh deployment shows the copy the site shipped with.
- **`recruiting-set` merges.** Fields left out keep their saved value; `needs` is the whole list
  when given. One row per class and role (`DUPLICATE_CLASS`), so a class can have a line per
  role; the role must be one the class plays, or any (`ROLE_NOT_PLAYED`). An input with no
  field is `NOTHING_TO_CHANGE`.
- **Lines saved before roles existed read as `any`.** The component's `role` is optional and
  `recruiting.get` fills it in, so every reader gets a role without a data migration.
- **`recruiting-get` sorts the needs** high, medium, low, closed (`byNeed`), keeping the saved order
  within a level, so no surface can show a closed class above an open one.
- **Classes come from `@vintage/wow-data`.** The component's `wowClass` validator lists the same
  nine; change both together.
- **A line's `specs` is its special notes.** The site shows it as "Special notes": free text, up to 100 characters, empty for none (the default). The field kept its name so the command contract didn't change; lines saved when it held specs may say "any", which every surface reads as no note (`needNote`).
- **The pitch and the About bodies are markdown**, shown with ui-kit's `vintage-markdown` (built as elements, never parsed as HTML; https links only). The pitch takes up to 2,000 characters, enough for the guiding principles in full.
- **The guiding principles are the GM's words.** `GUIDING_PRINCIPLES` holds them, and they read word for word (`tests/principles.test.ts` pins every character). Never reword them. They're in the recruiting pitch on the Recruitment page and nowhere else, so the starter About page doesn't list them.
- **`recruiting-get` is public.** It answers the band and when it was saved, never who saved it
  (`updatedBy` stays in the row).
- **The profile works like the band.** `guild-profile-get` answers `STARTER_PROFILE` until the
  first save, never `updatedBy`; `guild-profile-set` merges, `aboutSections` is the whole list, and
  `discordInvite` / `contactEmail` take null to clear. The invite must match
  `DISCORD_INVITE_PATTERN` (https discord.gg or discord.com/invite), so the site's "Join the
  Discord" can never point anywhere else.
- **The headline is two plain-text parts.** `headline` is `{ lead, accent }`: the visitor
  hero's title reads lead then accent, the accent in the accent color ("Forming for" +
  "Forever."). Pages bind each part as text, never HTML, so there is no markup to escape or
  sanitize; an empty accent shows no `<em>`. `lead` is required (60 characters), `accent` may be
  empty (40). The component's `headline` is optional, and profiles saved before it existed read
  as `STARTER_PROFILE.headline` (in the command, so the memory store and the component agree);
  the next `guild-profile-set` writes it.
- **Raid nights mostly aren't here.** Signed-in pages derive them and the signup timings from
  the raids module's `schedule-list`. That command is members-only, so the public pages keep
  them as copy officers keep true: the hero's `pills` and the About page's Raid Schedule
  section. Don't swap that section for `schedule-list`, or visitors lose the schedule.
- **No text on two pages.** `aboutSections` are the About page and nothing else; the home page
  has no About block. `aboutLead` is stored but shown nowhere, kept so `guild-profile-set` keeps
  its contract.
- **The theme is the guild's accent colors, nothing more.** Per theme (`dark` is
  `vintage-dark`, `light` is `vintage-parchment`): `accent` (buttons and focus), `highlight`
  (highlighted words and links), `secondary` (the second accent), each `#rrggbb` or absent for
  Vintage's. Surfaces, text, and game colors stay Vintage's. The derivation and the contrast
  checks live in `@vintage/design-tokens` (`accentOverrides`, `accentChecks`), so the command, the
  site, and the Theme tab's preview agree.
- **`guild-theme-set` replaces the whole theme.** A color left out goes back to Vintage's, so `{}`
  resets. Every pair the colors make must pass (text 4.5:1, the accent 3:1 against the page and cards) or
  it answers `LOW_CONTRAST` and saves nothing. Saved themes remain readable until replaced.
  Unknown roles or themes are `VALIDATION_ERROR`
  (the input is strict), so a misspelling can't save silently.
- **`guild-theme-get` answers `css`,** the custom properties the site sets per `data-theme`; the
  site applies them as given and never derives colors itself.
- **`guildId` on every row**, read through `by_guild`.
