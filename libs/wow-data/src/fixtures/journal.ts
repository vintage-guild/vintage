// The journal API's response shapes (Game Data API, static namespace), trimmed to the fields
// the parser reads plus a few it ignores. Not a live recording: no Battle.net client was at hand
// when this was written (2026-12-09), so the ids and names are made up and say so. Replace with a
// recorded response (`pnpm raids:retail --dry-run`) once one is.
const link = (path: string) => ({ href: `https://us.api.blizzard.com/data/wow/${path}` });

export const EXPANSION_INDEX = {
  _links: { self: link('journal-expansion/index') },
  tiers: [
    { key: link('journal-expansion/68'), name: 'Classic', id: 68 },
    { key: link('journal-expansion/900'), name: 'Sample Expansion', id: 900 },
    { key: link('journal-expansion/950'), name: 'Current Season', id: 950 },
    { key: link('journal-expansion/800'), name: 'Older Expansion', id: 800 },
  ],
};

export const EXPANSION = {
  _links: { self: link('journal-expansion/900') },
  id: 900,
  name: 'Sample Expansion',
  dungeons: [{ key: link('journal-instance/9001'), name: 'Sample Dungeon', id: 9001 }],
  raids: [
    { key: link('journal-instance/9100'), name: 'Sample Spire', id: 9100 },
    { key: link('journal-instance/9200'), name: "Sample's Lair", id: 9200 },
  ],
};

const mode = (type: string, name: string, players: number) => ({
  mode: { type, name },
  players,
  is_tracked: true,
});

export const INSTANCE_SPIRE = {
  _links: { self: link('journal-instance/9100') },
  id: 9100,
  name: 'Sample Spire',
  map: { name: 'Sample Spire', id: 3000 },
  description: 'A raid made up for tests.',
  encounters: [
    { key: link('journal-encounter/91001'), name: 'First Sample Boss', id: 91001 },
    { key: link('journal-encounter/91002'), name: 'Second Sample Boss', id: 91002 },
  ],
  expansion: { key: link('journal-expansion/900'), name: 'Sample Expansion', id: 900 },
  modes: [
    mode('MYTHIC', 'Mythic', 20),
    mode('LFR', 'Raid Finder', 30),
    mode('NORMAL', 'Normal', 30),
    mode('HEROIC', 'Heroic', 30),
    mode('STORY', 'Story', 30),
  ],
  minimum_level: 90,
  category: { type: 'RAID' },
  order_index: 1,
};

export const INSTANCE_LAIR = {
  _links: { self: link('journal-instance/9200') },
  id: 9200,
  name: "Sample's Lair",
  encounters: [{ key: link('journal-encounter/92001'), name: 'Lair Sample', id: 92001 }],
  modes: [mode('NORMAL', 'Normal', 30), mode('HEROIC', 'Heroic', 30), mode('MYTHIC', 'Mythic', 20)],
  category: { type: 'RAID' },
};

export const ENCOUNTERS = [
  { id: 91001, name: 'First Sample Boss', instance: { name: 'Sample Spire', id: 9100 } },
  // The encounter's own name wins over the instance's list (here they differ on purpose).
  { id: 91002, name: 'Second Sample Boss, Renamed', instance: { name: 'Sample Spire', id: 9100 } },
  { id: 92001, name: 'Lair Sample', instance: { name: "Sample's Lair", id: 9200 } },
];
