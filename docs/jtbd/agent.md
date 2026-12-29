# Guild agent

Jobs for Random's answers in Discord (epic #126): asking in plain words, confirming a change the
agent prepared, officers seeing the notes that need them, and help that fits your rank (#155).
The automated scenarios run every command, tier, tool, and Discord render for real; only the
OpenAI turn is stood in for (the test calls the same registry tools the agent would). The live
checklist runs the real turn.

## Live setup

- The local backend (`pnpm --filter @vintage/api dev:local:watch`) with `OPENAI_API_KEY`,
  `VINTAGE_CONFIRM_SECRET`, and `DISCORD_GUILD_ID` (the test server) in its environment, and the
  gateway pointed at it. Register the slash command on the test server after a change to it:
  `pnpm --filter @vintage/gateway register-commands` with `DISCORD_GUILD_ID` set to the test server.
- A raider and an officer on the test server, synced (`member-sync`), and one open raid.

### J25 · Ask Random about the guild, privately

When I want to know something about raids, signups, the roster, or recruiting, I want to ask
Random in plain words and get a private answer, so I can stop digging through channels.

Live checklist:

- [ ] `/vintage ask question: when is the next raid and am I signed up?` shows "Random is thinking"
      to me only, then the answer with the raid's time in my time zone.
- [ ] `/vintage ask question: tell me a joke` answers at once that it only helps with guild things.
- [ ] As a raider, `/vintage ask question: bench <someone>` answers that it needs a raid leader.
- [ ] After the daily limit (`agent-config-set memberDailyAsks 1`), the next ask is refused at once
      with when the limit resets.

### J26 · Confirm a change Random prepared for me

When I ask Random to change something of mine, I want to see exactly what will change and press
Confirm, so nothing happens behind my back.

Live checklist:

- [ ] `/vintage ask question: mark me tentative for <raid>` answers with **Change 1** and Confirm and
      Drop buttons; my signup has not changed yet.
- [ ] Confirm updates the reply to "Done." and the signup post shows me tentative.
- [ ] Asking again and pressing Drop changes nothing and says so.
- [ ] Ask for two changes. Confirm the first. Its line says "Done." and the second still has
      Confirm and Drop. Drop the second and check that both outcomes remain, with no buttons.
- [ ] If the first change expires or fails, its line says "Not done" and the second change
      keeps its buttons while it is still pending.

### J27 · See the signup notes that need an officer

When members leave notes on their signups, I want the ones that ask me for something lifted to
the top of the officer digest, so I can answer them before raid night.

Live checklist:

- [ ] With notes like "can I bring my alt?" and "late 20 min", the digest at the last reminder
      shows **Needs an officer** with the alt question and keeps "late" in the Late line.
- [ ] With `agent-pause`, the next digest shows every note raw, as before.

### J30 · Get a private note on what the log says I could do better

When we've raided and someone has the log, I want a short private note on one or two things I
could do better, with the evidence, so I can improve without being singled out in the guild.

Live checklist:

- [ ] A raider imports the night's Farsight summary (`run-import` with the `farsight.run` upload);
      importing it again does nothing.
- [ ] `insights-get` shows me only my findings, each with its times or counts; an officer sees
      everyone's.
- [ ] With `insights-optin-set dms:true`, an officer's `insights-send` previews me as a recipient,
      and after Confirm I get one DM; without the opt-in I get none.
- [ ] An officer can remove a wrong import and its findings with `run-delete` (preview, then
      confirm), freeing its `run_key` to be imported again; already-sent runs refuse unless
      `allowSent: true`.

### J77 · Find out what I can do, for my rank

When I can't remember Random's commands, I want help inside Discord that shows what my rank can
do, with examples, so I can get on with it without asking an officer.

Live checklist:

- [ ] As a raider, `/vintage help` answers privately: polls, ask, signups, and recruiting I can
      use, and one line saying raid leaders and officers can make events.
- [ ] As a raider, `/vintage event help` says my rank can't use these yet and who can.
- [ ] As a raid leader, `/vintage help topic:Events` lists `/vintage event create` and
      `pick-night` with their options (kind, role counts) and examples, on one screen.
- [ ] `/vintage poll help` links the website's polls page (with `VINTAGE_SITE_URL` set).
- [ ] From an account Random hasn't synced yet, `/vintage help` starts with the role-sync note
      and shows only what anyone can do.
- [ ] `/vintage ask question: how do I make a dungeon run?` answers with the command to type, from
      the same page.

### J33 · Ask Random beside the work and confirm its changes

When I'm working in the officers' quarters, I want to ask Random about what's on my screen and
confirm the changes it prepares right there, so I don't have to switch to Discord or another tab.

Live checklist (https://vintageguild.gg/officers, signed in as an officer):

- [ ] **Ask Random** (or Alt+A) opens the panel at the right edge, full height; the quarters keep
      scrolling beside it and the footer sits at the bottom.
- [ ] On Tonight with a raid picked, the panel says "Looking at Tonight · <raid>", and a starter
      prompt asks with that context.
- [ ] While it works: "Working on it" with a timer, its note, the commands it reads ("Read
      signups"), then the answer as it is written and "Took Ns".
- [ ] "Lock the roster for this raid" comes back as a change to confirm; **Confirm** locks it and
      Tonight shows the raid locked without a reload.
- [ ] **Stop** (or Escape) on a long question ends it as "Stopped".
- [ ] A page reload keeps the panel open and the conversation; **New chat** starts over.

### J79 · Sign up with a character, spec, or role by asking

When I want to sign up for a raid with a specific character, spec, or role without clicking
through menus, I want to tell Random in plain words and confirm the signup it prepares, so my
chosen character, spec, and role are recorded for that raid only.

Live checklist:

- [ ] `/vintage ask question: put me down as a tank on my warrior for <raid>` routes through as
      my own change, reads `signup-suggest` and `character-list`, and replies with the character,
      spec, and role plus **Change 1** (`signup-set: status accepted, spec …, role tank`) and
      Confirm / Drop buttons; my signup has not changed yet.
- [ ] Pressing Confirm updates the reply to "Done.", records the signup with that character, spec,
      and role, and leaves the saved character's own spec and role unchanged.
