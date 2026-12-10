#!/usr/bin/env node
// Writes libs/wow-data/src/retail-raids.generated.ts from Blizzard's journal API (static
// namespace): the newest expansion's raids, their difficulties, and their bosses, so no raid or
// boss name is typed by hand. The lib's parser stays pure (src/journal.ts); this runner owns the
// network and the filesystem. Runs under tsx so it can import the lib's TypeScript directly.
//
//   BLIZZARD_CLIENT_ID=… BLIZZARD_CLIENT_SECRET=… pnpm raids:retail
//   … pnpm raids:retail --expansion 516   (a journal expansion id instead of the newest)
//   … pnpm raids:retail --dry-run         (print the catalog, write nothing)
//
// BLIZZARD_REGION (us by default) picks the API host and the static-<region> namespace. Raid and
// boss ids already in the file are kept by journal id, so a refresh never orphans a kill.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  buildRaidCatalog,
  expansionRaids,
  latestExpansion,
  parseJournalEncounter,
  parseJournalInstance,
  renderRaidCatalogModule,
} from '../libs/wow-data/src/journal.ts';
import { RETAIL_RAID_CATALOG } from '../libs/wow-data/src/retail-raids.generated.ts';

const OUT = fileURLToPath(
  new URL('../libs/wow-data/src/retail-raids.generated.ts', import.meta.url),
);
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const expansionArg = args.includes('--expansion') ? args[args.indexOf('--expansion') + 1] : null;

const clientId = process.env.BLIZZARD_CLIENT_ID;
const clientSecret = process.env.BLIZZARD_CLIENT_SECRET;
const region = (process.env.BLIZZARD_REGION || 'us').toLowerCase();
if (!clientId || !clientSecret) {
  console.error('Set BLIZZARD_CLIENT_ID and BLIZZARD_CLIENT_SECRET (a Battle.net API client).');
  process.exit(1);
}

async function token() {
  const res = await fetch('https://oauth.battle.net/token', {
    method: 'POST',
    headers: {
      authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });
  if (!res.ok) throw new Error(`Battle.net token: HTTP ${res.status}`);
  return (await res.json()).access_token;
}

const bearer = await token();

async function journal(path) {
  const url = new URL(`https://${region}.api.blizzard.com/data/wow/${path}`);
  url.searchParams.set('namespace', `static-${region}`);
  url.searchParams.set('locale', 'en_US');
  const res = await fetch(url, { headers: { authorization: `Bearer ${bearer}` } });
  if (!res.ok) throw new Error(`${url.pathname}: HTTP ${res.status}`);
  return res.json();
}

const pick = expansionArg
  ? { id: Number(expansionArg), name: '' }
  : latestExpansion(await journal('journal-expansion/index'));
const { expansion, raids } = expansionRaids(await journal(`journal-expansion/${pick.id}`));

const instances = [];
const encounters = new Map();
for (const raid of raids) {
  const instance = parseJournalInstance(await journal(`journal-instance/${raid.id}`));
  instances.push(instance);
  for (const enc of instance.encounters) {
    encounters.set(enc.id, parseJournalEncounter(await journal(`journal-encounter/${enc.id}`)));
  }
}

const catalog = buildRaidCatalog({
  expansion,
  instances,
  encounters,
  generatedAt: new Date().toISOString(),
  previous: RETAIL_RAID_CATALOG,
});

const summary = catalog.raids.map((r) => `${r.name} (${r.bosses.length})`).join(', ');
if (dryRun) {
  console.log(JSON.stringify(catalog, null, 2));
  console.log(`${expansion.name}: ${summary}`);
} else {
  writeFileSync(OUT, renderRaidCatalogModule(catalog, 'RETAIL_RAID_CATALOG'));
  // The JSON body is double-quoted; Biome writes it in the repo's style.
  execFileSync('pnpm', ['exec', 'biome', 'format', '--write', OUT], {
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  console.log(`Wrote ${expansion.name}: ${summary}`);
}
