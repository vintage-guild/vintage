# logs module

The guild's Warcraft Logs reports: each boss fight, when it ran, whether it was a kill, and who was in
it, plus how close each wipe got and what killed the first three people. `apps/api/convex/raidLogs.ts` reads the guild's public page every 30 minutes and records them
here; the coordinator's weekly recap uses them for its takeaways and for raids nobody exported from the addon. Maturity:
**labs**.

## Shape

| Path | Holds |
|---|---|
| `src/contract.ts` | Public types, command names, events. The only import other modules may use |
| `src/store.ts` | `LogsStore` port, `LogsDeps`, and `command = commandsFor<LogsDeps>()` |
| `src/commands/` | `log-report-list` (leader) and `log-report-record` (the sync only), exported as `logsCommands` |
| `src/domain/client.ts` | `createLogsApi`: the v2 API with an injected `fetch`, and `toReport`, which keeps only boss fights |
| `src/domain/encounters.ts` | Warcraft Logs' encounter ids to our raid and boss ids |
| `src/testing.ts` | Memory store with the same behavior contract as the component |
| `convex/` | The `logs` Convex component: `reports`, and two lists kept as reports are written: `firstKills` (each boss's earliest kill) and `parses` (each character's parses by boss and spec, for personal bests) |

## Rules

- Reads only public reports, with the guild's own API client. Errors carry the status, never the
  client secret or what the sign-in answered.
- `logsSite` gives the sign-in and report link host. [Forever](https://forever.warcraftlogs.com/api/docs)
  serves GraphQL on `classic.warcraftlogs.com`. Retail uses `www.warcraftlogs.com` for all three.
- Add new Forever bosses to `encounters.ts` by id: the site names some bosses its own way. Don't put
  its ids in progress' `encounterId`, which is matched against the game's.
- An officer's addon export always wins over a log. The logs never write to raids or progress.
- The API gives 1,000 points an hour per account, so the sync reads a report's fights only when it's
  new or has grown, and at most 20 a run.
