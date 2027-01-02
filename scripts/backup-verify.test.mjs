import assert from 'node:assert/strict';
import { test } from 'node:test';
import { missingTables, parseListing, REQUIRED_TABLES } from './backup-verify.mjs';

const listing = (rows) =>
  [
    'Archive:  prod.zip',
    '  Length      Date    Time    Name',
    '---------  ---------- -----   ----',
    ...rows.map(([name, size]) => `${String(size).padStart(9)}  2026-12-23 11:25   ${name}`),
    '---------                     -------',
    `        1                     ${rows.length} files`,
  ].join('\n');
const full = REQUIRED_TABLES.map((table) => [`${table}/documents.jsonl`, 100]);

test('an export with every required table passes', () => {
  assert.deepEqual(missingTables(parseListing(listing(full))), []);
});

test('an absent table is reported', () => {
  assert.deepEqual(missingTables(parseListing(listing(full.slice(1)))), [REQUIRED_TABLES[0]]);
});

test('an empty table is reported', () => {
  const rows = [[full[0][0], 0], ...full.slice(1)];
  assert.deepEqual(missingTables(parseListing(listing(rows))), [REQUIRED_TABLES[0]]);
});

test('an unreadable listing reports every table', () => {
  assert.deepEqual(missingTables(parseListing('')), REQUIRED_TABLES);
});
