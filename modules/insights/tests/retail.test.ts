// Retail multi-realm insights (#513): two characters sharing a name on different realms stay
// separate through findings, owner matching, import, private reads, and send previews; a
// single-realm log without realms still falls back to plain names and the guild's home realm.
import type { Caller, CommandResult } from '@vintage/guild-kit';
import { fixedClock, makeCaller, previewAndConfirm, testRegistry } from '@vintage/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { insightsCommands } from '../src/commands';
import type { InsightFinding, InsightRun } from '../src/contract';
import { findingsFor } from '../src/domain/findings';
import { logRealm, type OwnedCharacter, ownersByName } from '../src/domain/owners';
import type { RunSummaryV1 } from '../src/farsight/run-summary';
import type { InsightsDeps } from '../src/store';
import { createMemoryInsightsStore } from '../src/testing';

const death = (player: string, t: number, spell = 'Shadow Nova', source = 'Dimensius') => ({
  t,
  player,
  pull: 0,
  damage_last_10s: 9000,
  killing_blow: { source, spell, amount: 4000 },
  last_hits: [],
  own_casts_last_8s: [],
  environment: false,
});

/**
 * Retail fixture with two same-named characters on different realms:
 * - Thrall-Area52-US: the tank, dies twice to Shadow Nova, misses kicks.
 * - Thrall-Terenas-US: DPS on the guild's home realm, takes heavy avoidable damage, dies once.
 * - Jaina-Kel'Thuzad-US: DPS, clean run.
 */
function retailSummary(overrides: Partial<RunSummaryV1> = {}): RunSummaryV1 {
  return {
    run_key: 'WoWCombatLog-retail-513.txt:1793100000',
    file: 'WoWCombatLog-retail-513.txt',
    start_ts: 1793100000,
    end_ts: 1793103600,
    start_offset: 0,
    end_offset: 1,
    zone_id: 2657,
    zone_name: 'The Voidspire',
    difficulty: 16,
    is_instance: true,
    map_id: null,
    map_name: null,
    map_bounds: null,
    build: '12.0.1',
    project: '1',
    events: 2000,
    duration: 3600,
    in_combat: 2400,
    between_pulls: 1200,
    avg_gap: 30,
    longest_gap: null,
    tank: 'Thrall-Area52-US',
    roster: [
      { name: 'Thrall-Area52-US', done: 40000, heal: 0, taken: 50000, deaths: 2 },
      { name: 'Thrall-Terenas-US', done: 90000, heal: 0, taken: 60000, deaths: 1 },
      { name: "Jaina-Kel'Thuzad-US", done: 85000, heal: 0, taken: 5000, deaths: 0 },
      { name: 'Baine-Terenas-US', done: 10000, heal: 90000, taken: 5000, deaths: 0 },
      { name: 'Valeera-Area52-US', done: 80000, heal: 0, taken: 5000, deaths: 0 },
    ],
    pulls: [],
    deaths: [
      death('Thrall-Area52-US', 120),
      death('Thrall-Area52-US', 480),
      death('Thrall-Terenas-US', 900, 'Void Pool', 'Void'),
    ],
    interrupts: [],
    kicks: [
      { player: 'Thrall-Area52-US', attempts: 6, landed: 2 },
      { player: 'Thrall-Terenas-US', attempts: 5, landed: 5 },
    ],
    abilities: [],
    mobs: [],
    encounters: [],
    ...overrides,
  };
}

const upload = (run = retailSummary()) => ({
  schema: 'farsight.run' as const,
  version: 1 as const,
  parser: { name: '@farsight/core', version: '0.1.0' },
  run,
});

const characters: OwnedCharacter[] = [
  { name: 'Thrall', memberId: 'm-area52', realm: 'area-52' },
  // Registered without an explicit realm: falls back to the guild's home realm (terenas).
  { name: 'Thrall', memberId: 'm-terenas' },
  { name: 'Jaina', memberId: 'm-jaina', realm: 'kelthuzad' },
];

const officer = makeCaller('officer');
const area52Raider = makeCaller('raider', { memberId: 'm-area52' });
const terenasRaider = makeCaller('raider', { memberId: 'm-terenas' });

let sent: string[];
let deps: InsightsDeps;
let registry: ReturnType<typeof testRegistry<InsightsDeps>>;

beforeEach(() => {
  sent = [];
  deps = {
    insights: createMemoryInsightsStore(),
    gameFlavor: 'retail',
    characterOwners: {
      ownersOf: async (_g, players) => ownersByName(players, characters, { guildRealm: 'terenas' }),
    },
    insightsEffects: {
      send: async (_g, runId) => {
        sent.push(runId);
      },
    },
  };
  registry = testRegistry<InsightsDeps>([...insightsCommands], fixedClock(Date.UTC(2026, 11, 14)));
});

const run = (name: string, input: unknown, caller: Caller) =>
  registry.execute({ name, input, caller }, deps);

const ok = <T>(r: CommandResult<unknown>) => {
  if (!r.success) throw new Error(`failed: ${r.error?.code}: ${r.error?.message}`);
  return r.data as T;
};

describe('retail multi-realm insights', () => {
  it('keeps findings separate for two same-named characters on different realms', () => {
    const findings = findingsFor(retailSummary(), { withRealm: true });
    const by = (character: string) =>
      findings.filter((f) => f.character === character).map((f) => f.kind);

    // Thrall-Area52 is the tank: no damage-taken finding, has 2 deaths + killed-by + missed kicks.
    expect(by('Thrall-Area52')).toEqual(expect.arrayContaining(['killed-by', 'deaths', 'kicks']));
    expect(by('Thrall-Area52')).not.toContain('damage-taken');
    expect(
      findings.find((f) => f.character === 'Thrall-Area52' && f.kind === 'deaths')?.evidence,
    ).toBe('at 2:00, 8:00');

    // Thrall-Terenas is NOT the tank: gets damage-taken + 1 death, no killed-by, no kicks.
    expect(by('Thrall-Terenas')).toEqual(expect.arrayContaining(['damage-taken', 'deaths']));
    expect(by('Thrall-Terenas')).not.toContain('killed-by');
    expect(by('Thrall-Terenas')).not.toContain('kicks');
    expect(
      findings.find((f) => f.character === 'Thrall-Terenas' && f.kind === 'deaths')?.evidence,
    ).toBe('at 15:00');

    expect(by("Jaina-Kel'Thuzad")).toEqual([]);
  });

  it('matches both same-named characters to their own members without colliding', () => {
    const owners = ownersByName(
      ['Thrall-Area52-US', 'Thrall-Terenas-US', "Jaina-Kel'Thuzad-US"],
      characters,
      { guildRealm: 'terenas' },
    );
    expect([...owners]).toEqual([
      ['Thrall-Area52', 'm-area52'],
      ['Thrall-Terenas', 'm-terenas'],
      ["Jaina-Kel'Thuzad", 'm-jaina'],
    ]);
    expect(logRealm('Thrall-Azjol-Nerub-US')).toBe('azjolnerub');
  });

  it('imports, scopes private reads, and previews DMs independently for each realm', async () => {
    // The second Thrall (Terenas) is recognized as in the run and can import it.
    const imported = ok<{ runId: string; imported: boolean; raiders: number; linked: number }>(
      await run('run-import', { upload: upload() }, terenasRaider),
    );
    expect(imported).toMatchObject({ imported: true, raiders: 5, linked: 3 });

    const area52View = ok<{ run: InsightRun; findings: InsightFinding[] }>(
      await run('insights-get', { runId: imported.runId }, area52Raider),
    );
    expect(area52View.run.roster).toEqual([
      'Thrall-Area52',
      'Thrall-Terenas',
      "Jaina-Kel'Thuzad",
      'Baine-Terenas',
      'Valeera-Area52',
    ]);
    expect(new Set(area52View.findings.map((f) => f.character))).toEqual(
      new Set(['Thrall-Area52']),
    );

    const terenasView = ok<{ findings: InsightFinding[] }>(
      await run('insights-get', { runId: imported.runId }, terenasRaider),
    );
    expect(new Set(terenasView.findings.map((f) => f.character))).toEqual(
      new Set(['Thrall-Terenas']),
    );

    await run('insights-optin-set', { dms: true }, area52Raider);
    await run('insights-optin-set', { dms: true }, terenasRaider);
    const { preview, result } = await previewAndConfirm(
      registry,
      { name: 'insights-send', input: { runId: imported.runId }, caller: officer },
      deps,
    );
    const shown = (
      preview as {
        data: {
          preview: { wouldMessage: string[]; messages: { character: string; text: string }[] };
        };
      }
    ).data.preview;
    expect(shown.wouldMessage).toEqual(['Thrall-Area52', 'Thrall-Terenas']);
    expect(shown.messages.find((m) => m.character === 'Thrall-Area52')?.text).toMatch(
      /Shadow Nova \(Dimensius\) killed you 2/,
    );
    expect(shown.messages.find((m) => m.character === 'Thrall-Terenas')?.text).toMatch(
      /Void Pool|group's damage/,
    );
    expect(result.success).toBe(true);
    expect(sent).toEqual([imported.runId]);
  });

  it('keeps private findings for an unlinked namesake out of the visitor?s view', async () => {
    const visitor = characters.slice(0, 1);
    deps.characterOwners = {
      ownersOf: async (_g, players) => ownersByName(players, visitor, { guildRealm: 'terenas' }),
    };
    const mixed = retailSummary();
    mixed.roster[1]!.name = 'Thrall';
    mixed.deaths[2]!.player = 'Thrall';
    mixed.kicks[1]!.player = 'Thrall';
    const { runId } = ok<{ runId: string }>(
      await run('run-import', { upload: upload(mixed) }, area52Raider),
    );
    const { findings } = ok<{ findings: InsightFinding[] }>(
      await run('insights-get', { runId }, area52Raider),
    );
    expect(new Set(findings.map((f) => f.character))).toEqual(new Set(['Thrall-Area52']));
    expect(ownersByName(['Thrall', 'Thrall-Area52-US'], visitor, {}).has('Thrall')).toBe(false);
  });

  it('leaves a bare name unlinked when multiple non-home candidates remain', () => {
    const candidates = [characters[0]!, { name: 'Thrall', memberId: 'm-other', realm: 'other' }];
    expect(ownersByName(['Thrall'], candidates, { guildRealm: 'terenas' }).size).toBe(0);
    expect(ownersByName(['Thrall'], candidates, {}).size).toBe(0);
  });

  it('falls back cleanly on a single-realm log without realm suffixes', async () => {
    const singleRealm = retailSummary({
      run_key: 'single-realm:1',
      tank: 'Tankard',
      roster: [
        { name: 'Tankard', done: 40000, heal: 0, taken: 50000, deaths: 0 },
        { name: 'Thrall', done: 90000, heal: 0, taken: 60000, deaths: 1 },
        { name: 'Jaina', done: 85000, heal: 0, taken: 5000, deaths: 0 },
        { name: 'Baine', done: 10000, heal: 90000, taken: 5000, deaths: 0 },
        { name: 'Valeera', done: 80000, heal: 0, taken: 5000, deaths: 0 },
      ],
      deaths: [death('Thrall', 300, 'Void Pool', 'Void')],
      kicks: [],
    });
    const imported = ok<{ runId: string; raiders: number; linked: number }>(
      await run('run-import', { upload: upload(singleRealm) }, terenasRaider),
    );
    expect(imported).toMatchObject({ raiders: 5, linked: 2 });

    // Plain "Thrall" resolves to the guild's home-realm character (m-terenas), not area-52.
    const mine = ok<{ run: InsightRun; findings: InsightFinding[] }>(
      await run('insights-get', { runId: imported.runId }, terenasRaider),
    );
    expect(mine.run.roster).toEqual(['Tankard', 'Thrall', 'Jaina', 'Baine', 'Valeera']);
    expect(mine.findings.map((f) => f.character)).toEqual(['Thrall', 'Thrall']);
    const other = ok<{ findings: InsightFinding[] }>(
      await run('insights-get', { runId: imported.runId }, area52Raider),
    );
    expect(other.findings).toEqual([]);
  });
});
