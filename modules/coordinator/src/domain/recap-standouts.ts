// Who stood out in a raid, from what each raider did in its log: about eight cards, good ones only.
// The rules are in docs/features/active/weekly-recap/weekly-recap.plan.md. What needs work is for
// officers and never comes out of here.
import type { LogRaiderTotals } from '@vintage/logs/contract';
import type { RecapPerson, RecapStandout } from '../store';
import type { Night } from './recap-logs';

const CARDS_MAX = 8;
/** Cards one raider can be on, besides Cockroach. */
const EACH_MAX = 2;
/** How many typical spreads from the middle counts as standing out. */
const BAR = 1.5;
/** More people than this on one number isn't a standout. */
const TIED_MAX = 3;
/** Cockroach is on every raid, so a bigger tie is broken instead. */
const COCKROACH_TIED_MAX = 5;
/** The fewest of something only counts for someone there for most of the raid. */
const MOST_FIGHTS = 0.8;
/** Healers are only held against each other: those with this much of the most. */
const CONTENDER = 0.3;
/** Someone this close to the most shares the card when everyone else is far behind. */
const CLOSE_SECOND = 0.85;
const FAR_BEHIND = 0.5;

type Format = (n: number) => string;
/** "3,188" */
const count: Format = (n) => Math.round(n).toLocaleString('en-US');
/** "3.2m", "195k", "18.1k" */
const damage: Format = (n) => {
  const short = (value: number, unit: string) => `${Number(value.toFixed(1))}${unit}`;
  if (n >= 999_500) return short(n / 1_000_000, 'm');
  if (n >= 100_000) return `${Math.round(n / 1000)}k`;
  return n >= 1000 ? short(n / 1000, 'k') : count(n);
};

/** A raider's numbers from one night, and how many of its fights they were in. */
export interface StandoutRaider extends LogRaiderTotals {
  name: string;
  fights: number;
}

/** A number that stands out by being the most. */
interface Measure {
  title: string;
  icon: string;
  of: (raider: LogRaiderTotals) => number;
  /** Fewer than this is no achievement. */
  min: number;
  /** The least spread to measure by, for what most raiders have none of. */
  spread?: number;
  /** Few raiders do it, so the card has the next two numbers instead of the average. */
  next?: boolean;
  /** A job a few raiders have. */
  job?: boolean;
  about?: string;
  format?: Format;
  /** One of several cards about the same thing. */
  consumable?: boolean;
}

/** What "Most consumables used" already counts. Both cards would go to the same raider. */
const ALL_CONSUMABLES = 'Most consumables used';
const COUNTED_IN_ALL: readonly string[] = [
  'Most bombs',
  'Most potions and runes',
  'Most healing potions and healthstones',
];
const countsTwice = (a: string, b: string) =>
  (a === ALL_CONSUMABLES && COUNTED_IN_ALL.includes(b)) ||
  (b === ALL_CONSUMABLES && COUNTED_IN_ALL.includes(a));

const MEASURES: readonly Measure[] = [
  {
    title: 'Most damage to bosses',
    icon: 'inv_misc_head_dragon_01',
    of: (r) => r.bossDamage,
    format: damage,
    min: 1,
  },
  {
    title: 'Most damage to adds',
    icon: 'ability_warrior_cleave',
    of: (r) => r.addDamage,
    format: damage,
    min: 1,
  },
  {
    title: 'Most healing',
    icon: 'spell_holy_flashheal',
    of: (r) => r.healing,
    format: damage,
    min: 1,
    next: true,
    job: true,
  },
  {
    title: 'Most dispels',
    icon: 'spell_holy_dispelmagic',
    of: (r) => r.dispels,
    min: 5,
    next: true,
  },
  {
    title: 'Most interrupts',
    icon: 'ability_kick',
    of: (r) => r.interrupts,
    min: 5,
    spread: 5,
    next: true,
  },
  { title: 'Most bombs', icon: 'inv_misc_bomb_08', of: (r) => r.bombs, min: 5, spread: 6 },
  {
    title: 'Button masher',
    icon: 'inv_misc_punchcards_red',
    of: (r) => r.casts,
    min: 1,
    about: 'Most casts.',
  },
  {
    title: ALL_CONSUMABLES,
    icon: 'inv_potion_41',
    of: (r) => r.consumables,
    consumable: true,
    min: 5,
  },
  {
    title: 'Most consumables at once',
    icon: 'inv_potion_97',
    of: (r) => r.consumablesAtOnce,
    consumable: true,
    min: 4,
  },
  {
    title: 'Most potions and runes',
    icon: 'inv_potion_76',
    of: (r) => r.potions,
    consumable: true,
    min: 5,
  },
  {
    title: 'Most healing potions and healthstones',
    icon: 'inv_stone_04',
    of: (r) => r.healingItems,
    consumable: true,
    min: 5,
    spread: 5,
  },
];

/** The order cards are shown in. */
const ORDER: readonly string[] = [
  ...MEASURES.slice(0, 7).map((m) => m.title),
  'Cockroach',
  'Friendly fire',
  'Raid Piñata',
  ...MEASURES.slice(7).map((m) => m.title),
  'Least avoidable damage',
  'No avoidable hits or deaths',
  'No early deaths',
];

type Scored = { value: number; who: StandoutRaider[] };
interface Card {
  title: string;
  icon: string;
  scores: Scored[];
  detail: string;
  /** How far from everyone else. */
  score: number;
  format?: Format;
  consumable?: boolean;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2
    ? sorted[middle]!
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

/** How many typical spreads a value is from the middle of a pool. */
function distance(value: number, pool: readonly number[], least = 1): number {
  const middle = median(pool);
  const spread = Math.max(1.48 * median(pool.map((v) => Math.abs(v - middle))), least);
  return (value - middle) / spread;
}

function averageLine(values: readonly number[], format = count): string {
  const average = values.reduce((sum, v) => sum + v, 0) / values.length;
  const shown = average < 1 ? `${Number(average.toFixed(1))}` : format(average);
  return `Average for the raid was ${shown}.`;
}

/** "Next were 66 and 62." Never a zero. */
function nextLine(rest: readonly number[], format: Format): string {
  const next = rest.filter((v) => v > 0).slice(0, 2);
  if (!next.length) return 'Nobody else had any.';
  return `Next ${next.length > 1 ? 'were' : 'was'} ${next.map(format).join(' and ')}.`;
}

const withValue = (
  raid: readonly StandoutRaider[],
  of: (r: StandoutRaider) => number,
  value: number,
) => ({ value, who: raid.filter((r) => of(r) === value) });

/** The most of something, and a close second when nobody else is near. */
function topScores(
  raid: readonly StandoutRaider[],
  of: Measure['of'],
): { scores: Scored[]; rest: number[] } {
  const [top = 0, second = 0, third = 0] = raid.map(of).sort((a, b) => b - a);
  const both =
    second < top && second >= top * CLOSE_SECOND && third < second && third <= second * FAR_BEHIND;
  const shown = both ? [top, second] : [top];
  return {
    scores: shown.map((value) => withValue(raid, of, value)),
    rest: raid
      .map(of)
      .filter((v) => !shown.includes(v))
      .sort((a, b) => b - a),
  };
}

function mostCard(
  measure: Measure,
  raid: readonly StandoutRaider[],
  before: readonly LogRaiderTotals[],
): Card[] {
  const { title, icon, of, min, spread, next, job, about, consumable } = measure;
  const { scores, rest } = topScores(raid, of);
  const [first] = scores;
  if (!first || first.value < min || first.who.length > TIED_MAX) return [];
  const all = [...raid, ...before].map(of);
  const pool = job ? all.filter((v) => v >= first.value * CONTENDER) : all;
  const format = measure.format ?? count;
  const line = next ? nextLine(rest, format) : averageLine(raid.map(of), format);
  return [
    {
      title,
      icon,
      scores,
      detail: about ? `${about} ${line}` : line,
      score: distance(first.value, pool, spread),
      format,
      consumable,
    },
  ];
}

/** Raiders who kept clean all night, when few did. */
function cleanCard(
  card: Pick<Card, 'title' | 'icon'>,
  raid: readonly StandoutRaider[],
  isClean: (r: StandoutRaider) => boolean,
  average: string,
): Card[] {
  const who = raid.filter((r) => isStayer(r, raid) && isClean(r));
  if (!who.length || who.length > TIED_MAX) return [];
  return [{ ...card, scores: [{ value: 0, who }], detail: average, score: BAR }];
}

const isStayer = (r: StandoutRaider, raid: readonly StandoutRaider[]) =>
  r.fights >= Math.max(...raid.map((o) => o.fights)) * MOST_FIGHTS;

function avoidableCard(
  raid: readonly StandoutRaider[],
  before: readonly LogRaiderTotals[],
): Card[] {
  const taken = raid.map((r) => r.avoidable);
  if (taken.some((v) => v === null)) return [];
  const of = (r: LogRaiderTotals) => r.avoidable ?? 0;
  const icon = 'spell_holy_divineintervention';
  if (raid.some((r) => isStayer(r, raid) && of(r) === 0)) {
    const isClean = (r: StandoutRaider) => of(r) === 0 && r.deaths === 0;
    const average = averageLine(raid.map(of), damage).replace(/\.$/, ' damage.');
    return cleanCard({ title: 'No avoidable hits or deaths', icon }, raid, isClean, average);
  }
  const stayers = raid.filter((r) => isStayer(r, raid));
  const least = withValue(stayers, of, Math.min(...stayers.map(of)));
  return [
    {
      title: 'Least avoidable damage',
      icon,
      scores: [least],
      detail: averageLine(raid.map(of), damage),
      format: damage,
      score: -distance(least.value, [...raid, ...before].map(of)),
    },
  ];
}

/** On every raid: the fewest deaths, kills and wipes together. */
function cockroach(raid: readonly StandoutRaider[]): Card {
  const stayers = raid.filter((r) => isStayer(r, raid));
  const deaths = (r: StandoutRaider) => r.deaths;
  const least = withValue(stayers, deaths, Math.min(...stayers.map(deaths)));
  const card = { title: 'Cockroach', icon: 'spell_shadow_carrionswarm', score: 0 };
  const tied = least.who.length;
  if (tied <= COCKROACH_TIED_MAX) {
    return {
      ...card,
      scores: [least],
      detail: `Fewest deaths. ${averageLine(raid.map(deaths))}`,
    };
  }
  const taken = (r: StandoutRaider) => r.damageTaken;
  const { who } = withValue(least.who, taken, Math.min(...least.who.map(taken)));
  const what = least.value === 0 ? 'never died' : 'tied for fewest deaths';
  return {
    ...card,
    scores: [{ value: least.value, who }],
    detail: `${tied} raiders ${what}. Least damage taken breaks the tie.`,
  };
}

/** Whenever there was mind control, whoever it went worst for. The guild master asked for both. */
function mindControl(raid: readonly StandoutRaider[]): Card[] {
  const cards = [
    {
      title: 'Friendly fire',
      icon: 'spell_shadow_shadowworddominate',
      of: (r: LogRaiderTotals) => r.dealtToRaiders ?? 0,
      about: 'Most damage to other raiders during mind control.',
    },
    {
      title: 'Raid Piñata',
      icon: 'inv_misc_toy_10',
      of: (r: LogRaiderTotals) => r.takenFromRaiders ?? 0,
      about: 'Most damage taken from other raiders during mind control.',
    },
  ];
  return cards.flatMap(({ of, about, ...card }) => {
    const [top = 0, ...rest] = raid.map(of).sort((a, b) => b - a);
    const scores = [withValue(raid, of, top)];
    return top > 0
      ? [
          {
            ...card,
            scores,
            detail: `${about} ${nextLine(rest, damage)}`,
            score: 0,
            format: damage,
          },
        ]
      : [];
  });
}

/** Each further card about consumables counts half as much, so a raid isn't all potions. */
function varied(cards: readonly Card[]): Card[] {
  const byScore = [...cards].sort((a, b) => b.score - a.score);
  const potions = byScore.filter((c) => c.consumable);
  return byScore
    .map((c) => (c.consumable ? { ...c, score: c.score / 2 ** potions.indexOf(c) } : c))
    .sort((a, b) => b.score - a.score);
}

/** Chooses a raid's cards. `before` is the same group's night a week earlier, when there was one. */
export function pickStandouts(
  raid: readonly StandoutRaider[],
  before: readonly LogRaiderTotals[],
  whoIs: (name: string) => RecapPerson,
): RecapStandout[] {
  if (!raid.length) return [];
  const always = [cockroach(raid), ...mindControl(raid)];
  const counts = new Map<string, number>();
  const namesOn = (card: Card) => card.scores.flatMap((s) => s.who.map((r) => r.name));
  const take = (card: Card) => {
    for (const name of namesOn(card)) counts.set(name, (counts.get(name) ?? 0) + 1);
  };
  for (const card of always) if (card.title !== 'Cockroach') take(card);
  const ranked = varied([
    ...MEASURES.flatMap((m) => mostCard(m, raid, before)),
    ...avoidableCard(raid, before),
    ...cleanCard(
      { title: 'No early deaths', icon: 'spell_holy_guardianspirit' },
      raid,
      (r) => r.earlyDeaths === 0,
      averageLine(raid.map((r) => r.earlyDeaths)),
    ),
  ]);
  const chosen = [...always];
  for (const card of ranked) {
    if (chosen.length >= CARDS_MAX) break;
    if (chosen.some((c) => countsTwice(c.title, card.title))) continue;
    if (namesOn(card).some((name) => (counts.get(name) ?? 0) >= EACH_MAX)) continue;
    take(card);
    chosen.push(card);
  }
  return chosen
    .sort((a, b) => ORDER.indexOf(a.title) - ORDER.indexOf(b.title))
    .map(({ title, icon, detail, scores, format = count }) => ({
      title,
      icon,
      detail,
      scores: scores.map(({ value, who }) => ({
        value: format(value),
        who: who.map((r) => whoIs(r.name)).sort((a, b) => a.name.localeCompare(b.name)),
      })),
    }));
}

/** What each raider did on a night, from the report with the most of it. */
export function raidersOf(night: Night, raidIds: readonly string[]): StandoutRaider[] {
  const [best] = night.parts
    .flatMap(({ report, fights }) =>
      (report.totals ?? []).flatMap(({ raidId, raiders }) => {
        const here = fights.filter((f) => f.raidId === raidId);
        return raidIds.includes(raidId) && here.length ? [{ report, here, raiders }] : [];
      }),
    )
    .sort((a, b) => b.here.length - a.here.length);
  if (!best) return [];
  const { report, here, raiders } = best;
  return raiders.flatMap((totals) => {
    const name = report.players[totals.player]?.name;
    const fights = here.filter((f) => f.players.includes(totals.player)).length;
    return name && fights ? [{ ...totals, name, fights }] : [];
  });
}
