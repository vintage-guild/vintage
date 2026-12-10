import { describe, expect, it } from 'vitest';
import {
  ENCOUNTERS,
  EXPANSION,
  EXPANSION_INDEX,
  INSTANCE_LAIR,
  INSTANCE_SPIRE,
} from './fixtures/journal';
import {
  buildRaidCatalog,
  expansionRaids,
  latestExpansion,
  parseJournalEncounter,
  parseJournalInstance,
  renderRaidCatalogModule,
} from './journal';
import { catalogSlug, difficultyTally, RAID_DIFFICULTIES } from './raid-catalog';
import { RETAIL_RAID_CATALOG } from './retail-raids.generated';

const build = (previous = null as Parameters<typeof buildRaidCatalog>[0]['previous']) =>
  buildRaidCatalog({
    expansion: expansionRaids(EXPANSION).expansion,
    instances: [parseJournalInstance(INSTANCE_SPIRE), parseJournalInstance(INSTANCE_LAIR)],
    encounters: new Map(ENCOUNTERS.map((e) => [e.id, parseJournalEncounter(e)])),
    generatedAt: '2026-12-09T00:00:00.000Z',
    previous,
  });

describe('the journal parser', () => {
  it('picks the newest real expansion, not the journal’s Current Season tier', () => {
    expect(latestExpansion(EXPANSION_INDEX)).toEqual({ id: 900, name: 'Sample Expansion' });
    expect(() => latestExpansion({ tiers: [] })).toThrow(/no expansions/);
  });

  it('reads an expansion’s raids, leaving its dungeons out', () => {
    expect(expansionRaids(EXPANSION).raids.map((r) => r.id)).toEqual([9100, 9200]);
  });

  it('reads an instance’s difficulties easiest first, dropping modes the site lacks', () => {
    const spire = parseJournalInstance(INSTANCE_SPIRE);
    expect(spire.difficulties).toEqual(['lfr', 'normal', 'heroic', 'mythic']);
    expect(spire.raid).toBe(true);
    expect(parseJournalInstance(INSTANCE_LAIR).difficulties).toEqual([
      'normal',
      'heroic',
      'mythic',
    ]);
    expect(parseJournalInstance({ ...INSTANCE_LAIR, category: { type: 'DUNGEON' } }).raid).toBe(
      false,
    );
  });

  it('refuses a response that is not the journal’s shape', () => {
    expect(() => parseJournalInstance({ id: 'x' })).toThrow();
    expect(() => parseJournalEncounter({ name: 'no id' })).toThrow();
  });

  it('builds a catalog in journal order with the encounters’ own names and slug ids', () => {
    const catalog = build();
    expect(catalog.source).toBe('blizzard-journal');
    expect(catalog.needsRefresh).toBe(false);
    expect(catalog.expansion).toEqual({ id: 900, name: 'Sample Expansion' });
    expect(catalog.raids.map((r) => r.id)).toEqual(['sample-spire', 'samples-lair']);
    expect(catalog.raids[0]!.bosses).toEqual([
      { id: 'first-sample-boss', name: 'First Sample Boss', order: 1, journalEncounterId: 91001 },
      {
        id: 'second-sample-boss-renamed',
        name: 'Second Sample Boss, Renamed',
        order: 2,
        journalEncounterId: 91002,
      },
    ]);
  });

  it('leaves out the world-boss instance the journal names after the expansion', () => {
    const worldBosses = parseJournalInstance({
      ...INSTANCE_LAIR,
      id: 9300,
      name: 'Sample Expansion',
      modes: [{ mode: { type: 'NORMAL' } }],
    });
    const catalog = buildRaidCatalog({
      expansion: expansionRaids(EXPANSION).expansion,
      instances: [worldBosses, parseJournalInstance(INSTANCE_SPIRE)],
      encounters: new Map(ENCOUNTERS.map((e) => [e.id, parseJournalEncounter(e)])),
      generatedAt: '2026-12-10T00:00:00.000Z',
    });
    expect(catalog.raids.map((r) => r.id)).toEqual(['sample-spire']);
  });

  it('keeps ids from the previous catalog by journal id, so a refresh never orphans a kill', () => {
    const first = build();
    const renamed: typeof first = JSON.parse(JSON.stringify(first));
    renamed.raids[0]!.id = 'spire-kept';
    renamed.raids[0]!.bosses[0]!.id = 'boss-kept';
    const again = build(renamed);
    expect(again.raids[0]!.id).toBe('spire-kept');
    expect(again.raids[0]!.bosses[0]!.id).toBe('boss-kept');
    expect(again.raids[1]!.id).toBe('samples-lair');
  });

  it('renders a module the generated file’s shape', () => {
    const text = renderRaidCatalogModule(build(), 'RETAIL_RAID_CATALOG');
    expect(text).toContain('export const RETAIL_RAID_CATALOG: RaidCatalog = {');
    expect(text).toContain('"name": "Sample Spire"');
  });
});

describe('catalog slugs', () => {
  it('drop apostrophes and dash the rest, like the launch raids’ ids', () => {
    expect(catalogSlug("Onyxia's Lair")).toBe('onyxias-lair');
    expect(catalogSlug("March on Quel'Danas")).toBe('march-on-queldanas');
    expect(catalogSlug('  Fallen-King, the Ünbroken ')).toBe('fallen-king-the-unbroken');
  });

  it('trims edge dashes in linear time, even on a long run of them', () => {
    expect(catalogSlug('--- Halls ---')).toBe('halls');
    expect(catalogSlug('-'.repeat(50_000) + 'x')).toBe('x');
    expect(catalogSlug('---')).toBe('');
  });
});

describe('the committed retail catalog', () => {
  it('has unique raid and boss ids that are slugs, and only known difficulties', () => {
    const raidIds = RETAIL_RAID_CATALOG.raids.map((r) => r.id);
    expect(new Set(raidIds).size).toBe(raidIds.length);
    for (const raid of RETAIL_RAID_CATALOG.raids) {
      expect(raid.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      for (const d of raid.difficulties) expect(RAID_DIFFICULTIES).toContain(d);
      const bossIds = raid.bosses.map((b) => b.id);
      expect(new Set(bossIds).size).toBe(bossIds.length);
    }
  });

  it('says it needs a refresh until the script has written it', () => {
    const c = RETAIL_RAID_CATALOG;
    expect(c.needsRefresh).toBe(c.source !== 'blizzard-journal');
    if (c.source === 'hand-seeded') {
      // A hand-seeded catalog must not carry boss names nobody read from the journal.
      expect(c.raids.every((r) => r.bosses.length === 0 && r.journalInstanceId === null)).toBe(
        true,
      );
    }
  });
});

describe('difficulty tallies', () => {
  it('read hardest first and leave out difficulties with nothing down', () => {
    expect(
      difficultyTally([
        { difficulty: 'normal', killed: 8, total: 8 },
        { difficulty: 'heroic', killed: 8, total: 8 },
        { difficulty: 'mythic', killed: 3, total: 8 },
        { difficulty: 'lfr', killed: 0, total: 8 },
      ]),
    ).toBe('3/8 M · 8/8 H · 8/8 N');
    expect(difficultyTally([])).toBe('');
  });
});
