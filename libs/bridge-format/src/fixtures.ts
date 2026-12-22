// Golden fixtures shared with the addon's Lua codec (`addon/Vintage/Core/BridgeFormat`). Each
// file holds the decoded value and its encoded string; both sides must decode `encoded` to
// `payload`, or to the listed error. `wow-data.json` carries the class and role lists the Lua
// schema copies. `pnpm fixtures:bridge` writes them; tests fail if they're stale.
import { CLASS_NAMES, ROLES } from '@vintage/wow-data';
import { encodeValue } from './envelope';
import type { BridgeErrorCode } from './errors';
import type { LuaValue } from './libserialize';
import type { RaidExport, RaidImport } from './schemas';
import { raidShareFromImport } from './share';

interface Fixture {
  description: string;
  /** The decoded value. For error fixtures, the raw value that was encoded. */
  payload: LuaValue;
  /** Set for fixtures that must fail to decode. */
  error?: BridgeErrorCode;
}

const raidImport: RaidImport = {
  v: 1,
  kind: 'raid-import',
  guildId: 'g_vintage',
  generatedAt: 1_793_000_000,
  raid: { eventId: 'evt_mc_0001', title: 'Molten Core — week 1', startsAt: 1_793_052_000 },
  roster: [
    { characterId: 'c_aeryn', name: 'Aeryn', class: 'warrior', spec: 'protection', role: 'tank' },
    { characterId: 'c_brann', name: 'Brann', class: 'priest', spec: 'holy', role: 'healer' },
    { characterId: 'c_cyra', name: 'Cyra', class: 'mage', role: 'ranged' },
    { characterId: 'c_doran', name: 'Doran-Stonemaul', class: 'rogue', role: 'melee' },
    {
      characterId: 'c_elowen',
      name: 'Élowen',
      class: 'druid',
      spec: 'restoration',
      role: 'healer',
    },
  ],
  groups: [
    { group: 1, characterIds: ['c_aeryn', 'c_brann', 'c_doran'] },
    { group: 2, characterIds: ['c_cyra', 'c_elowen'] },
  ],
  loot: { methodId: 'softres', methodVersion: 1, configVersion: 3, mode: 'master', threshold: 4 },
  candidates: [
    {
      itemId: 16_800,
      ranked: [
        { characterId: 'c_doran', reason: 'Soft-reserved (1 of 2)' },
        { characterId: 'c_aeryn', reason: 'Soft-reserved (2 of 2)' },
      ],
    },
    { itemId: 17_076, ranked: [] },
  ],
};

/**
 * The same raid with a bench: one per reason. Kept apart from `raidImport`, whose committed
 * strings carry no bench and so keep proving that older imports decode.
 */
const raidImportWithBis: RaidImport = {
  ...raidImport,
  bis: {
    tierStartsAt: 1_792_000_000,
    used: [
      {
        name: 'Aeryn',
        wins: [
          { slot: 'hands', itemId: 279_036, at: 1_792_400_000 },
          { slot: 'finger', itemId: 18_821, at: 1_792_400_300 },
        ],
      },
      { name: 'Brann', wins: [{ slot: 'two-hand', itemId: 18_803, at: 1_792_400_600 }] },
    ],
    corrected: [{ itemId: 17_011, at: 1_792_400_900 }],
  },
};

const raidImportWithBench: RaidImport = {
  ...raidImport,
  bench: [
    {
      characterId: 'c_fenna',
      name: 'Fenna',
      class: 'paladin',
      spec: 'holy',
      role: 'healer',
      reason: 'standby',
    },
    {
      characterId: 'c_garrick',
      name: 'Garrick',
      class: 'hunter',
      role: 'ranged',
      reason: 'queued',
    },
    {
      characterId: 'c_hollis',
      name: 'Hollis-Stonemaul',
      class: 'warlock',
      spec: 'affliction',
      role: 'ranged',
      reason: 'benched',
    },
  ],
};

const raidExport: RaidExport = {
  v: 1,
  kind: 'raid-export',
  exportedAt: 1_793_066_400,
  addonVersion: '0.1.0',
  exporter: 'Aeryn',
  guildId: 'g_vintage',
  eventId: 'evt_mc_0001',
  attendance: [
    {
      at: 1_793_052_300,
      label: 'start',
      members: [
        { name: 'Aeryn', class: 'warrior', group: 1, online: true },
        { name: 'Brann', class: 'priest', group: 1, online: true },
        { name: 'Cyra', class: 'mage', group: 2, online: false },
      ],
    },
    {
      at: 1_793_055_900,
      label: 'Lucifron',
      members: [{ name: 'Aeryn', class: 'warrior', group: 1, online: true }],
    },
  ],
  loot: [
    { itemId: 16_800, looter: 'Doran-Stonemaul', at: 1_793_056_000, source: 'Lucifron' },
    { itemId: 17_011, looter: 'Brann', at: 1_793_056_100, count: 2 },
  ],
  items: [
    {
      itemId: 16_800,
      name: 'Arcanist Boots',
      quality: 4,
      itemLevel: 66,
      equipLoc: 'INVTYPE_FEET',
      classId: 4,
      subclassId: 1,
      icon: 132_539,
    },
    { itemId: 17_011, name: 'Lava Core', quality: 3 },
  ],
};

/** The smallest valid export: an attendance-less export still carries its required fields. */
const emptyExport: RaidExport = {
  v: 1,
  kind: 'raid-export',
  exportedAt: 1_793_066_400,
  addonVersion: '0.1.0',
  exporter: 'Aeryn',
  attendance: [],
  loot: [],
  items: [],
};

/**
 * A raid night as the addon exports it, for the JTBD host's guild (apps/api/tests/jtbd): Aeryn and
 * Bramble attend, Cadence signed up but never shows, and a pick-up from another realm takes loot.
 * No guild or event id, as after a raid the addon didn't import, so a check names the raid. The
 * jobs suite uses the Lua-made string (lua-made.json), which the addon's codec writes. Times are
 * the night of that guild's Wednesday raid (2026-10-29 00:00 UTC), so a check finds them close.
 */
const raidNightExport: RaidExport = {
  v: 1,
  kind: 'raid-export',
  exportedAt: 1_793_242_800,
  addonVersion: '0.1.0',
  exporter: 'Aeryn',
  attendance: [
    {
      at: 1_793_232_100,
      label: 'start',
      members: [
        { name: 'Aeryn', class: 'warrior', group: 1, online: true },
        { name: 'Bramble', class: 'priest', group: 1, online: true },
        { name: 'Doran-Stonemaul', class: 'rogue', group: 2, online: true },
      ],
    },
    {
      at: 1_793_235_700,
      label: 'Lucifron',
      members: [
        { name: 'Aeryn', class: 'warrior', group: 1, online: true },
        { name: 'Bramble', class: 'priest', group: 1, online: false },
        { name: 'Doran-Stonemaul', class: 'rogue', group: 2, online: true },
      ],
    },
    {
      at: 1_793_239_300,
      label: 'end',
      members: [
        { name: 'Aeryn', class: 'warrior', group: 1, online: true },
        { name: 'Bramble', class: 'priest', group: 1, online: true },
      ],
    },
  ],
  loot: [
    { itemId: 16_800, looter: 'Bramble', at: 1_793_235_800, source: 'Lucifron' },
    { itemId: 17_011, looter: 'Doran-Stonemaul', at: 1_793_235_900, count: 2 },
  ],
  items: [
    {
      itemId: 16_800,
      name: 'Arcanist Boots',
      quality: 4,
      itemLevel: 66,
      equipLoc: 'INVTYPE_FEET',
      classId: 4,
      subclassId: 1,
      icon: 132_539,
    },
    { itemId: 17_011, name: 'Lava Core', quality: 3 },
  ],
};

/**
 * The same export with the bench people the leader confirmed stood by. Kept apart from
 * `raidExport`, whose committed strings carry no standby and so keep proving that older exports
 * decode.
 */
const raidExportWithStandby: RaidExport = {
  ...raidExport,
  standby: [
    { characterId: 'c_fenna', name: 'Fenna', reason: 'standby' },
    { characterId: 'c_garrick', name: 'Garrick', reason: 'queued' },
  ],
};

/**
 * The same export with its boss attempts: a wipe and a kill on Lucifron (the kill matches the
 * Lucifron snapshot), then a wipe on Magmadar, one without the game's encounter id. Kept apart
 * from `raidExport` so its committed strings keep proving older exports decode.
 */
const raidExportWithEncounters: RaidExport = {
  ...raidExport,
  encounters: [
    {
      encounterId: 663,
      name: 'Lucifron',
      startedAt: 1_793_055_000,
      endedAt: 1_793_055_300,
      killed: false,
      size: 40,
    },
    {
      encounterId: 663,
      name: 'Lucifron',
      startedAt: 1_793_055_600,
      endedAt: 1_793_055_900,
      killed: true,
      size: 40,
    },
    { name: 'Magmadar', startedAt: 1_793_057_000, endedAt: 1_793_057_400, killed: false },
  ],
};

/**
 * An export with RCLootCouncil's awards: one the game saw drop, one it didn't (traded), and one
 * given for a reason, with RCLootCouncil's string response id.
 */
const raidExportWithAwards: RaidExport = {
  ...raidExport,
  awards: [
    {
      itemId: 16_800,
      winner: 'Doran-Stonemaul',
      at: 1_793_056_000,
      source: 'rclc',
      ref: '1793056000-1',
      verified: true,
      response: 'Mainspec/Need',
      responseId: '1',
      votes: 3,
      note: 'Upgrade over my T1 boots',
      boss: 'Lucifron',
    },
    {
      itemId: 18_203,
      winner: 'Brann',
      at: 1_793_056_400,
      source: 'rclc',
      ref: '1793056400-2',
      verified: false,
      response: 'Offspec/Greed',
      responseId: '2',
      votes: 0,
      boss: 'Lucifron',
    },
    {
      itemId: 17_011,
      winner: 'Brann',
      at: 1_793_056_500,
      source: 'rclc',
      ref: '1793056500-3',
      verified: true,
      response: 'Disenchant',
      responseId: 'DISENCHANT',
      awardReason: true,
    },
  ],
};

/** The fixture the jobs suite checks on every surface (raid-export-check). */
export const RAID_NIGHT_EXPORT_FIXTURE = 'raid-export-night.v1';

export const FIXTURES: Record<string, Fixture> = {
  'raid-import.v1': {
    description: 'Web → game import: roster, groups, loot settings, ranked candidates',
    payload: raidImport,
  },
  'raid-import-bis.v1': {
    description: 'An import with the gear slots raiders have used with a BIS win this tier',
    payload: raidImportWithBis,
  },
  'raid-import-bench.v1': {
    description: 'An import with a bench: standby, queued, and benched characters off the roster',
    payload: raidImportWithBench,
  },
  'raid-share.v1': {
    description:
      "Game → game: the members' view of the bench import, cut by raidShareFromImport; the bench keeps its people and loses its reasons",
    payload: raidShareFromImport(raidImportWithBench),
  },
  'raid-export.v1': {
    description: 'Game → web export: attendance snapshots, loot received, item data seen',
    payload: raidExport,
  },
  'raid-export-standby.v1': {
    description: 'An export with the bench people who stood by: one standby, one queued',
    payload: raidExportWithStandby,
  },
  'raid-export-encounters.v1': {
    description:
      'An export with its boss attempts: a wipe and a kill on one boss, a wipe on the next',
    payload: raidExportWithEncounters,
  },
  'raid-export-awards.v1': {
    description:
      'An export with loot council awards from RCLootCouncil: verified, unverified, and a reason',
    payload: raidExportWithAwards,
  },
  [RAID_NIGHT_EXPORT_FIXTURE]: {
    description: 'A raid night with no event id: two signed-up raiders, one no-show, a pick-up',
    payload: raidNightExport,
  },
  'raid-export-empty.v1': {
    description: 'An export with nothing recorded; empty lists must round-trip',
    payload: emptyExport,
  },
  'error-newer-version': {
    description: 'A payload from a newer schema version is refused, not misread',
    payload: { ...raidExport, v: 2 },
    error: 'UNSUPPORTED_VERSION',
  },
  'error-unknown-kind': {
    description: 'An unknown kind at the current version is refused',
    payload: { v: 1, kind: 'raid-teleport', at: 1_793_000_000 },
    error: 'UNKNOWN_KIND',
  },
  'error-invalid-payload': {
    description: 'A known kind that breaks its schema (group 9 does not exist)',
    payload: { ...raidImport, groups: [{ group: 9, characterIds: ['c_aeryn'] }] },
    error: 'INVALID_PAYLOAD',
  },
};

/** Fixture files keyed by their path inside `fixtures/`. */
export function buildFixtures(): Record<string, string> {
  const files: Record<string, string> = {};
  for (const [name, fixture] of Object.entries(FIXTURES)) {
    const file = { ...fixture, encoded: encodeValue(fixture.payload) };
    files[`${name}.json`] = `${JSON.stringify(file, null, 2)}\n`;
  }
  const wowData = {
    description: 'The class and role lists from @vintage/wow-data that the addon schema checks',
    classes: CLASS_NAMES,
    roles: ROLES,
  };
  files['wow-data.json'] = `${JSON.stringify(wowData, null, 2)}\n`;
  return files;
}
