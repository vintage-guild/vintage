// What each raider did over a raid's boss fights, for the recap's standouts. Warcraft Logs adds
// most of it up: one table per number, and one of buffs per raider. Each filter was checked against
// the same numbers on the site's own pages (2027-01-01).
import { z } from 'zod';
import type { LogFight, LogRaiderTotals, LogRaidTotals, LogReport } from '../contract';

const DAY = 24 * 60 * 60 * 1000;
/** A recap compares a raid with the week before, and can be a few days old itself. */
export const TOTALS_WINDOW_MS = 21 * DAY;
/** Later than any report's last fight, counted from its start. */
const WHOLE_REPORT_MS = 7 * DAY;
/** Raiders whose buffs are asked for at once. */
const BUFFS_AT_ONCE = 10;
/** Everyone dies on a wipe, so only its first deaths are early ones. */
const EARLY_DEATHS = 3;

const named = (names: readonly string[], is = 'in') =>
  `ability.name ${is} (${names.map((n) => `"${n}"`).join(', ')})`;

/** The swings and shots nobody presses a button for. */
const AUTO_ATTACKS = ['Auto Shot', 'Attack', 'Melee', 'Auto Attack', 'Shoot'];
const HEALING_POTIONS = ['Healing Potion', 'Major Discolored Healing Potion'];
const HEALTHSTONES = ['Major Healthstone'];
/** Potions and runes that don't heal, by what using one is called in the log. */
const POTIONS = [
  'Restore Mana',
  'Mighty Rage',
  'Great Rage',
  'Greater Stoneshield',
  'Major Frenzy Potion',
  'Superior Spellblasting Potion',
  'Major Spellblasting Potion',
  'Rejuvenation Potion',
  'Potion of Elemental Purging',
  'Speed',
  'Fire Protection',
  'Dark Rune',
  'Demonic Rune',
];
const BOMBS = [
  'Goblin Sapper Charge',
  'Hi-Explosive Bomb',
  'Dense Dynamite',
  'Thorium Grenade',
  'Iron Grenade',
  'Crystal Charge',
];
/** Buffs Warcraft Logs labels Consumable. Raid and class buffs aren't, so they're never here. */
const LASTING_BUFFS = [
  'Arcane Elixir',
  'Armor',
  'Burning Shadow',
  'Distilled Wisdom',
  'Elixir of Greater Fortitude',
  'Elixir of the Grizzly',
  'Elixir of the Mongoose',
  'Elixir of the Owl',
  'Elixir of the Phalanx',
  'Fire Power',
  'Flask of Natural Accuracy',
  'Flask of Natural Aggression',
  'Flask of the Titans',
  'Gift of Arthas',
  'Greater Agility',
  'Greater Arcane Elixir',
  'Greater Armor',
  "Greater Cleric's Elixir",
  'Greater Intellect',
  'Greater Mageblood Elixir',
  'Greater Strength',
  'Holy Power',
  'Juju Power',
  'Resistance',
  'Rumsey Rum Black Label',
  'Rumsey Rum Dark',
  'Shadow Power',
  'Strength',
  'Supreme Power',
  "Troll's Blood Elixir",
  'Well Fed',
  'Winterfall Firewater',
];
/** From potions, which are counted when they're drunk. */
const SHORT_BUFFS = [
  'Fire Protection',
  'Greater Stoneshield',
  'Major Frenzy Potion',
  'Major Spellblasting Potion',
  'Mighty Rage',
  'Potion of Elemental Purging',
  'Speed',
];
const LASTING = new Set(LASTING_BUFFS);
const CONSUMABLES = new Set([...LASTING_BUFFS, ...SHORT_BUFFS]);

/** What a raider can step out of, by raid. Keep it up by hand; a raid without a list has no number. */
const AVOIDABLE: Readonly<Record<string, readonly string[]>> = {
  'hyjal-summit': [
    'Assimilation',
    'Boulder Toss',
    'Collapsing Star',
    'Cyclone',
    'Fel Fire',
    'Freezing Trap',
    'Haunt',
    'Hurricane',
    'Lucent Beam',
    'Lunar Cascade',
    'Multi-Shot',
    'Putrefaction',
    'Rain of Arrows',
    'Rotting Spit',
    'Singularity',
    'Umbral Collapse',
  ],
  'barrow-deeps': [
    'Arcane Cascade',
    'Blizzard',
    'Flame Nova',
    'Inexorable Advance',
    'Mark of the Raven',
    'Passion Nova',
    'Shadow Pool',
    'Snowlder Toss',
    'Trap of the Night',
    'Unstable Amethyst',
    'Wicked Discharge',
  ],
  'onyxias-lair': ['Breath', 'Lava Eruption', 'Tail Sweep'],
};
/** Bosses that turn raiders on each other. Elsewhere, that damage is an effect spreading. */
const MIND_CONTROL: Readonly<Record<string, readonly string[]>> = {
  'barrow-deeps': ['ravus-and-darlissa'],
};
/** Pets count for their owner, and hurting yourself doesn't count. */
const ON_EACH_OTHER =
  '(source.type = "player" or source.owner.type = "player") and target.type = "player" and source.id != target.id';

const gql = JSON.stringify;
const table = (name: string, type: string, fights: readonly number[], more = '') =>
  `${name}: table(dataType: ${type}, fightIDs: [${fights.join(', ')}], startTime: 0, endTime: ${WHOLE_REPORT_MS}${more})`;
const filtered = (filter: string) => `, filterExpression: ${gql(filter)}`;
const inReport = (fields: readonly string[]) =>
  `query ($code: String!) { reportData { report(code: $code) { ${fields.join('\n')} } } }`;

/** Everything but buffs, for one raid's fights. */
export function totalsQuery(raidId: string, fights: readonly LogFight[]): string {
  const ids = fights.map((f) => f.fight);
  const casts = (name: string, filter: string) => table(name, 'Casts', ids, filtered(filter));
  const avoidable = AVOIDABLE[raidId];
  const charmed = charmedFights(raidId, fights);
  const range = `fightIDs: [${ids.join(', ')}], startTime: 0, endTime: ${WHOLE_REPORT_MS}, limit: 10000`;
  const eachOther = (name: string, side: string, by: string) =>
    table(
      name,
      'DamageDone',
      charmed,
      `, hostilityType: ${side}, viewBy: ${by}${filtered(ON_EACH_OTHER)}`,
    );
  return inReport([
    'masterData { actors { id name type petOwner } }',
    table('damage', 'DamageDone', ids),
    table('bossDamage', 'DamageDone', ids, ', targetClass: "Boss"'),
    table('healing', 'Healing', ids),
    table('damageTaken', 'DamageTaken', ids),
    table('deaths', 'Deaths', ids),
    casts('casts', `source.type = "player" and ${named(AUTO_ATTACKS, 'not in')}`),
    casts('potions', named(POTIONS)),
    casts('healingPotions', named(HEALING_POTIONS)),
    casts('healthstones', named(HEALTHSTONES)),
    casts('bombs', named(BOMBS)),
    `dispels: events(dataType: Dispels, ${range}) { data }`,
    `interrupts: events(dataType: Interrupts, ${range}) { data }`,
    ...(avoidable ? [table('avoidable', 'DamageTaken', ids, filtered(named(avoidable)))] : []),
    // A raider under mind control is on the enemies' side while it lasts.
    ...(charmed.length
      ? [
          eachOther('dealt', 'Friendlies', 'Source'),
          eachOther('dealtCharmed', 'Enemies', 'Source'),
          eachOther('taken', 'Friendlies', 'Target'),
          eachOther('takenCharmed', 'Enemies', 'Target'),
        ]
      : []),
  ]);
}

const buffsQuery = (actors: readonly number[], fights: readonly LogFight[]) =>
  inReport(
    actors.map((id) =>
      table(
        `b${id}`,
        'Buffs',
        fights.map((f) => f.fight),
        `, sourceID: ${id}`,
      ),
    ),
  );

const charmedFights = (raidId: string, fights: readonly LogFight[]) =>
  fights.filter((f) => MIND_CONTROL[raidId]?.includes(f.bossId ?? '')).map((f) => f.fight);

const entrySchema = z.object({ name: z.string(), total: z.number() });
const tableSchema = z.object({ data: z.object({ entries: z.array(entrySchema) }) });
const eventsSchema = z.object({
  data: z.array(z.object({ type: z.string(), sourceID: z.number().nullish() })),
});
const totalsSchema = z.object({
  masterData: z.object({
    actors: z.array(
      z.object({
        id: z.number(),
        name: z.string().nullish(),
        type: z.string().nullish(),
        petOwner: z.number().nullish(),
      }),
    ),
  }),
  damage: tableSchema,
  bossDamage: tableSchema,
  healing: tableSchema,
  damageTaken: tableSchema,
  deaths: z.object({
    data: z.object({
      entries: z.array(z.object({ name: z.string(), fight: z.number(), timestamp: z.number() })),
    }),
  }),
  casts: tableSchema,
  potions: tableSchema,
  healingPotions: tableSchema,
  healthstones: tableSchema,
  bombs: tableSchema,
  dispels: eventsSchema,
  interrupts: eventsSchema,
  avoidable: tableSchema.optional(),
  dealt: tableSchema.optional(),
  dealtCharmed: tableSchema.optional(),
  taken: tableSchema.optional(),
  takenCharmed: tableSchema.optional(),
});
type Totals = z.infer<typeof totalsSchema>;
type Table = z.infer<typeof tableSchema>;
const buffsSchema = z.record(
  z.string(),
  z.object({
    data: z.object({
      auras: z.array(
        z.object({
          name: z.string(),
          bands: z.array(z.object({ startTime: z.number(), endTime: z.number() })),
        }),
      ),
    }),
  }),
);
type Auras = z.infer<typeof buffsSchema>[string]['data']['auras'];

const sumFor = (name: string, ...tables: (Table | undefined)[]) =>
  Math.round(
    tables
      .flatMap((t) => t?.data.entries ?? [])
      .filter((e) => e.name === name)
      .reduce((sum, e) => sum + e.total, 0),
  );

/** How many different consumable buffs someone had, and the most at one time. */
function buffsOf(auras: Auras): { lasting: number; atOnce: number } {
  const mine = auras.filter((a) => CONSUMABLES.has(a.name));
  // The same buff can be listed twice. One that ends as another begins isn't two at once.
  const changes = mine
    .flatMap(({ name, bands }) =>
      bands.flatMap((b) => [
        { at: b.startTime, by: 1, name },
        { at: b.endTime, by: -1, name },
      ]),
    )
    .sort((a, b) => a.at - b.at || a.by - b.by);
  const on = new Map<string, number>();
  let atOnce = 0;
  for (const { by, name } of changes) {
    on.set(name, (on.get(name) ?? 0) + by);
    atOnce = Math.max(atOnce, [...on.values()].filter((n) => n > 0).length);
  }
  return { lasting: new Set(mine.map((a) => a.name).filter((n) => LASTING.has(n))).size, atOnce };
}

/** Each raider's deaths: all of them, and the ones on a kill or first on a wipe. */
function deathsIn(raw: Totals, fights: readonly LogFight[]) {
  const all = new Map<string, number>();
  const early = new Map<string, number>();
  const add = (to: Map<string, number>, name: string) => to.set(name, (to.get(name) ?? 0) + 1);
  for (const { fight, kill } of fights) {
    raw.deaths.data.entries
      .filter((d) => d.fight === fight)
      .sort((a, b) => a.timestamp - b.timestamp)
      .forEach(({ name }, i) => {
        add(all, name);
        if (kill || i < EARLY_DEATHS) add(early, name);
      });
  }
  return { all, early };
}

/** How many events each actor did, with a pet's counted for its owner. */
function eventsBy(events: z.infer<typeof eventsSchema>, type: string, raw: Totals) {
  const ownerOf = new Map(raw.masterData.actors.map((a) => [a.id, a.petOwner ?? a.id]));
  const counts = new Map<number, number>();
  for (const event of events.data) {
    if (event.type !== type || event.sourceID == null) continue;
    const who = ownerOf.get(event.sourceID) ?? event.sourceID;
    counts.set(who, (counts.get(who) ?? 0) + 1);
  }
  return counts;
}

export type AskReport = (query: string, variables: { code: string }) => Promise<unknown>;

const answerOf = (answer: unknown) =>
  z.object({ reportData: z.object({ report: z.unknown() }) }).parse(answer).reportData.report;

async function raidTotals(
  ask: AskReport,
  report: LogReport,
  raidId: string,
  fights: readonly LogFight[],
): Promise<LogRaidTotals> {
  const { code } = report;
  const raw = totalsSchema.parse(answerOf(await ask(totalsQuery(raidId, fights), { code })));
  const actorOf = new Map(
    raw.masterData.actors.flatMap((a) => (a.type === 'Player' && a.name ? [[a.name, a.id]] : [])),
  );
  const there = [...new Set(fights.flatMap((f) => f.players))].flatMap((player) => {
    const name = report.players[player]?.name;
    const actor = name === undefined ? undefined : actorOf.get(name);
    return name === undefined || actor === undefined ? [] : [{ player, name, actor }];
  });
  const auras = new Map<number, Auras>();
  for (let i = 0; i < there.length; i += BUFFS_AT_ONCE) {
    const some = there.slice(i, i + BUFFS_AT_ONCE);
    const query = buffsQuery(
      some.map((p) => p.actor),
      fights,
    );
    const buffs = buffsSchema.parse(answerOf(await ask(query, { code })));
    for (const { actor } of some) auras.set(actor, buffs[`b${actor}`]?.data.auras ?? []);
  }
  const deaths = deathsIn(raw, fights);
  const dispels = eventsBy(raw.dispels, 'dispel', raw);
  const interrupts = eventsBy(raw.interrupts, 'interrupt', raw);
  const raiders = there.map(({ player, name, actor }): LogRaiderTotals => {
    const bossDamage = sumFor(name, raw.bossDamage);
    const healingPotions = sumFor(name, raw.healingPotions);
    const healthstones = sumFor(name, raw.healthstones);
    const potions = sumFor(name, raw.potions) + healingPotions;
    const bombs = sumFor(name, raw.bombs);
    const { lasting, atOnce } = buffsOf(auras.get(actor) ?? []);
    return {
      player,
      bossDamage,
      addDamage: Math.max(0, sumFor(name, raw.damage) - bossDamage),
      healing: sumFor(name, raw.healing),
      damageTaken: sumFor(name, raw.damageTaken),
      avoidable: raw.avoidable ? sumFor(name, raw.avoidable) : null,
      casts: sumFor(name, raw.casts),
      potions,
      healingItems: healingPotions + healthstones,
      bombs,
      consumables: lasting + potions + healthstones + bombs,
      consumablesAtOnce: atOnce,
      deaths: deaths.all.get(name) ?? 0,
      earlyDeaths: deaths.early.get(name) ?? 0,
      dispels: dispels.get(actor) ?? 0,
      interrupts: interrupts.get(actor) ?? 0,
      dealtToRaiders: raw.dealt ? sumFor(name, raw.dealt, raw.dealtCharmed) : null,
      takenFromRaiders: raw.taken ? sumFor(name, raw.taken, raw.takenCharmed) : null,
    };
  });
  return { raidId, raiders };
}

/** Every raid in a report. */
export async function reportTotals(ask: AskReport, report: LogReport): Promise<LogRaidTotals[]> {
  const raids = new Map<string, LogFight[]>();
  for (const fight of report.fights) {
    if (fight.raidId) raids.set(fight.raidId, [...(raids.get(fight.raidId) ?? []), fight]);
  }
  const out: LogRaidTotals[] = [];
  for (const [raidId, fights] of raids) out.push(await raidTotals(ask, report, raidId, fights));
  return out;
}
