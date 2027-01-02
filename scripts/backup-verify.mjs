#!/usr/bin/env node
// Fails when a `convex export` zip is missing the data we could not recreate, so the nightly
// backup (.github/workflows/backup.yml) never stores an empty or partial file as a good one.
// Prints table names only: the repo is public, and so are its workflow logs.
import { execFileSync } from 'node:child_process';

/** Tables that always hold rows in production. Component tables sit under `_components/<name>/`. */
export const REQUIRED_TABLES = [
  '_components/identity/members',
  '_components/identity/characters',
  '_components/raids/raidEvents',
  '_components/raids/signups',
  '_components/loot/gargulAwards',
];

/** Required tables that are absent or empty, given each zip entry's uncompressed size. */
export function missingTables(sizes, required = REQUIRED_TABLES) {
  return required.filter((table) => !(sizes.get(`${table}/documents.jsonl`) > 0));
}

/** Entry name → uncompressed bytes, from `unzip -l` output. */
export function parseListing(listing) {
  const sizes = new Map();
  for (const line of listing.split(/\r?\n/)) {
    const match = /^\s*(\d+)\s+\S+\s+\d{2}:\d{2}\s+(.+)$/.exec(line);
    if (match) sizes.set(match[2], Number(match[1]));
  }
  return sizes;
}

if (process.argv[1]?.endsWith('backup-verify.mjs')) {
  const zip = process.argv[2];
  if (!zip) {
    console.error('Usage: node scripts/backup-verify.mjs <export.zip>');
    process.exit(2);
  }
  execFileSync('unzip', ['-tqq', zip], { stdio: ['ignore', 'ignore', 'inherit'] });
  const missing = missingTables(
    parseListing(execFileSync('unzip', ['-l', zip], { encoding: 'utf8' })),
  );
  if (missing.length) {
    console.error(`Backup check failed. Missing or empty: ${missing.join(', ')}`);
    process.exit(1);
  }
  console.log(`Backup check passed (${REQUIRED_TABLES.length} required tables have data).`);
}
