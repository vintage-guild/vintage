#!/usr/bin/env node
// Writes libs/loot-table/src/data.ts from Wowhead's WoW: Forever tooltip API, boss by boss, for
// the dungeons and raids listed below (#420 decisions 1-4: curated in the repo, never pulled from
// Wowhead in bulk, each item's name/slot/quality cross-checked here and, when Blizzard credentials
// are set, against Blizzard's own item lookup too).
//
// Usage: list an instance, its kind, and its bosses' item ids below (find them on each boss's
// page at wowhead.com/forever/dungeon-journal/<instance-slug>/<boss-slug>: run this script's
// extraction manually in a browser console, or open the item's tooltip link and read the id from
// its URL), then run `node scripts/fetch-wowhead-loot.mjs`.
//
// To also check against Blizzard (decision 1), set BLIZZARD_CLIENT_ID, BLIZZARD_CLIENT_SECRET,
// and optionally BLIZZARD_REGION (default `us`) — the same client armory.ts uses. Without them,
// this script still writes the Wowhead data and prints a reminder to verify later.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * What to curate, instance by instance. `kind` is 'dungeon' or 'raid' (decision 17 treats them
 * differently). Only dungeons level 50 and up are in scope for now (guild decision, 2026-12-03) —
 * list a dungeon's launch-level range in a comment so that's easy to double check later.
 *
 * Empty until a dungeon is curated. Example (do not uncomment without checking real ids first):
 *   {
 *     instance: 'Scholomance',
 *     kind: 'dungeon',
 *     bosses: {
 *       "Jandice Barov": [12345, 12346],
 *     },
 *   },
 */
const INSTANCES = [];

const TOOLTIP_API = 'https://nether.wowhead.com/forever/tooltip/item/';
const OUT = fileURLToPath(new URL('../libs/loot-table/src/data.ts', import.meta.url));

const QUALITY_BY_NUMBER = ['poor', 'common', 'uncommon', 'rare', 'epic', 'legendary'];

/** The first `<table width="100%"><tr><td>…</td>` cell in the tooltip body: the slot line. */
function parseSlot(tooltipHtml) {
  const match = tooltipHtml.match(/<table width="100%"><tr><td>([^<]+)<\/td>/);
  if (!match) return null;
  const raw = match[1].trim();
  const bySlotText = {
    Head: 'head',
    Neck: 'neck',
    Shoulder: 'shoulder',
    Back: 'back',
    Chest: 'chest',
    Shirt: 'shirt',
    Tabard: 'tabard',
    Wrist: 'wrist',
    Hands: 'hands',
    Waist: 'waist',
    Legs: 'legs',
    Feet: 'feet',
    Finger: 'finger',
    Trinket: 'trinket',
    'One-Hand': 'main-hand',
    'Off Hand': 'off-hand',
    'Held In Off-hand': 'held-in-off-hand',
    'Two-Hand': 'two-hand',
    Ranged: 'ranged',
    Relic: 'relic',
  };
  return bySlotText[raw] ?? null;
}

/** Everything after "Dropped by: " in the tooltip, comma-separated when more than one NPC drops it. */
function parseDroppedBy(tooltipHtml) {
  const match = tooltipHtml.match(/Dropped by: ([^<]+)</);
  return match ? match[1].split(',').map((s) => s.trim()) : [];
}

async function fetchItem(id) {
  const res = await fetch(`${TOOLTIP_API}${id}`, {
    headers: { 'User-Agent': 'vintage-guild-data-script' },
  });
  if (!res.ok) throw new Error(`Wowhead answered ${res.status} for item ${id}`);
  const data = await res.json();
  return {
    id,
    name: data.name,
    quality: QUALITY_BY_NUMBER[data.quality] ?? 'common',
    slot: parseSlot(data.tooltip ?? ''),
    droppedBy: parseDroppedBy(data.tooltip ?? ''),
  };
}

async function verifyAgainstBlizzard(entries) {
  const clientId = process.env.BLIZZARD_CLIENT_ID;
  const clientSecret = process.env.BLIZZARD_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    console.warn(
      '\nBLIZZARD_CLIENT_ID/BLIZZARD_CLIENT_SECRET not set: wrote Wowhead data only.\n' +
        'Set them and re-run to cross-check names, slots, and quality against Blizzard (decision 1).',
    );
    return;
  }
  const region = process.env.BLIZZARD_REGION || 'us';
  const tokenRes = await fetch('https://oauth.battle.net/token', {
    method: 'POST',
    headers: {
      authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });
  if (!tokenRes.ok) throw new Error(`Blizzard token request: ${tokenRes.status}`);
  const { access_token: token } = await tokenRes.json();

  let mismatches = 0;
  for (const entry of entries) {
    const url = `https://${region}.api.blizzard.com/data/wow/item/${entry.itemId}?namespace=static-forever-${region}&locale=en_US`;
    const res = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
    if (!res.ok) {
      console.warn(`Blizzard has no item ${entry.itemId} (${entry.itemName}): ${res.status}`);
      mismatches++;
      continue;
    }
    const item = await res.json();
    if (item.name && item.name !== entry.itemName) {
      console.warn(
        `Item ${entry.itemId} name differs: Wowhead "${entry.itemName}" vs Blizzard "${item.name}"`,
      );
      mismatches++;
    }
  }
  console.log(
    mismatches === 0
      ? `\nAll ${entries.length} items matched Blizzard's item lookup.`
      : `\n${mismatches} item(s) above need a second look before this data ships.`,
  );
}

async function main() {
  const entries = [];
  for (const { instance, kind, bosses } of INSTANCES) {
    for (const [boss, itemIds] of Object.entries(bosses)) {
      for (const itemId of itemIds) {
        const item = await fetchItem(itemId);
        if (!item.slot) {
          console.warn(`Item ${itemId} (${item.name}): couldn't read a slot, skipping`);
          continue;
        }
        if (!item.droppedBy.includes(boss)) {
          console.warn(
            `Item ${itemId} (${item.name}): Wowhead says dropped by [${item.droppedBy.join(', ')}], not "${boss}" — check the boss name`,
          );
        }
        entries.push({
          itemId,
          itemName: item.name,
          slot: item.slot,
          quality: item.quality,
          instanceKind: kind,
          instance,
          boss,
        });
      }
    }
  }

  const body = entries
    .map((e) => `  ${JSON.stringify(e, null, 2).replace(/\n/g, '\n  ')},`)
    .join('\n');
  writeFileSync(
    OUT,
    `// Generated by scripts/fetch-wowhead-loot.mjs from Wowhead's WoW: Forever tooltip API, item by
// item against the INSTANCES curation list in that script.
// Don't edit by hand: add entries to that list and run the script again.
import type { LootTableEntry } from './contract';

export const LOOT_TABLE_DATA: readonly LootTableEntry[] = ${entries.length ? `[\n${body}\n]` : '[]'};
`,
  );
  console.log(`Wrote ${entries.length} loot table entries to ${OUT}`);

  await verifyAgainstBlizzard(entries);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
