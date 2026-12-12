// What a raid or a boss needs from its groups (#421, the comp-rules plan). A need names ranked
// sources (a buff from `BUFFS`, a profession, or an item) and which groups want it. Guild defaults
// only steer where providers sit; boss needs also seat providers (`seats`). Pure data and helpers.
import { DEFAULT_GAME_FLAVOR, type GameFlavor, roleSchema } from '@vintage/wow-data';
import { z } from 'zod';
import { BUFFS } from './catalog';
import type { Holder, Provider, Requirement } from './types';

/** Where a need comes from, best first: a buff in `BUFFS`, a profession, or an item. */
export const needSourceSchema = z.union([
  z.object({ buff: z.string().min(1) }).strict(),
  z.object({ profession: z.string().min(1) }).strict(),
  z.object({ item: z.string().min(1) }).strict(),
]);
export type NeedSource = z.infer<typeof needSourceSchema>;

/**
 * Which groups want a need:
 * - `'raid'`: anyone seated covers everyone (a raid-wide buff, an Engineer, two sets of gear);
 * - `'every'`: each group with players in it needs its own provider (Tremor on a fear boss);
 * - roles, in order: groups holding those roles, the first role's groups first (`['tank']` is
 *   tank only; `['healer', 'ranged']` is healer groups, then ranged ones).
 */
export const needGroupsSchema = z.union([
  z.literal('raid'),
  z.literal('every'),
  z.array(roleSchema).min(1),
]);
export type NeedGroups = z.infer<typeof needGroupsSchema>;

export const needSchema = z
  .object({
    id: z.string().min(1),
    /** Shown in gaps and coverage: "Fire Resistance". */
    label: z.string().min(1),
    /** Ranked: the first source a group can get wins. They don't stack. */
    sources: z.array(needSourceSchema).min(1),
    groups: needGroupsSchema,
    /** With `'raid'`, how many providers. Defaults to 1. */
    count: z.number().int().min(1).optional(),
    /**
     * True for a boss need: the roster seats a provider for it, pulling from Standby when the
     * caller allows. False (the default) only steers placement, like the guild defaults.
     */
    seats: z.boolean().optional(),
  })
  .refine(
    (n) => n.groups === 'raid' || n.sources.every((s) => 'buff' in s),
    'A profession or item need covers the whole raid (groups: "raid")',
  );
export type Need = z.infer<typeof needSchema>;

const buffSource = (buff: string): NeedSource => ({ buff });

/**
 * The guild's starting party-buff priorities (comp-rules plan §4, decisions 6, 7, 12, 13). Order is
 * priority: an earlier need gets a provider first. Tremor, Grounding, and Blood Pact are off until
 * a boss turns them on.
 */
export const DEFAULT_PARTY_PRIORITIES: readonly Need[] = [
  {
    id: 'mana-spring-totem',
    label: 'Mana Spring Totem',
    sources: [buffSource('mana-spring-totem')],
    groups: ['healer'],
  },
  {
    id: 'mana-tide-totem',
    label: 'Mana Tide Totem',
    sources: [buffSource('mana-tide-totem')],
    groups: ['healer'],
  },
  {
    id: 'vampiric-embrace',
    label: 'Vampiric Embrace',
    sources: [buffSource('vampiric-embrace')],
    groups: ['healer'],
  },
  {
    id: 'dark-inspiration',
    label: 'Dark Inspiration',
    sources: [buffSource('dark-inspiration')],
    groups: ['healer'],
  },
  {
    id: 'tank-aura',
    label: 'Retribution or Devotion Aura',
    sources: [buffSource('retribution-aura'), buffSource('devotion-aura')],
    groups: ['tank'],
  },
  {
    id: 'concentration-aura',
    label: 'Concentration Aura',
    sources: [buffSource('concentration-aura')],
    groups: ['healer', 'ranged'],
  },
];

/**
 * The guild's party priorities in a flavor: Forever's above, and none on retail, whose raid
 * buffs all reach the whole raid (`RETAIL_BUFFS`), so groups are placed by role only.
 */
export function partyPrioritiesFor(flavor: GameFlavor = DEFAULT_GAME_FLAVOR): readonly Need[] {
  return flavor === 'retail' ? [] : DEFAULT_PARTY_PRIORITIES;
}

/** Boss needs first (they override), then the flavor's guild defaults. */
export function needsFor(
  bossNeeds: readonly Need[] = [],
  flavor: GameFlavor = DEFAULT_GAME_FLAVOR,
): Need[] {
  return [...bossNeeds, ...partyPrioritiesFor(flavor)];
}

/** Someone who might cover a need: class and spec, and what they carry. */
export interface NeedHolder {
  class?: string;
  spec?: string;
  professions?: readonly string[];
  items?: readonly string[];
}

/** A catalog lookup by buff id; throws on an unknown buff so a typo never reads as "missing". */
export function catalogIndex(catalog: readonly Requirement[] = BUFFS): Map<string, Requirement> {
  return new Map(catalog.map((r) => [r.id, r]));
}

export function buffOf(index: Map<string, Requirement>, id: string): Requirement {
  const req = index.get(id);
  if (!req) throw new RangeError(`unknown buff: ${id}`);
  return req;
}

function matchesProvider(m: NeedHolder, p: Provider): boolean {
  return p.class === m.class && (p.spec === undefined || p.spec === m.spec);
}

/** True when `m` can supply `source`. */
export function suppliesSource(
  m: NeedHolder,
  source: NeedSource,
  index: Map<string, Requirement>,
): boolean {
  if ('buff' in source)
    return buffOf(index, source.buff).providers.some((p) => matchesProvider(m, p));
  if ('profession' in source) return m.professions?.includes(source.profession) ?? false;
  return m.items?.includes(source.item) ?? false;
}

/**
 * True when the source reaches the whole raid from anywhere (`BUFFS` scope `'raid'`: the
 * resistance auras and totems, Windfury). One provider covers every group, so nobody moves for it.
 */
export function reachesRaid(source: NeedSource, index: Map<string, Requirement>): boolean {
  return 'buff' in source && (buffOf(index, source.buff).scope ?? 'raid') === 'raid';
}

/** The slot a source uses up (`'aura'`: one per Paladin), if any. */
export function slotOf(source: NeedSource, index: Map<string, Requirement>): string | undefined {
  return 'buff' in source ? buffOf(index, source.buff).slot : undefined;
}

export function sourceKey(source: NeedSource): string {
  if ('buff' in source) return source.buff;
  if ('profession' in source) return `profession:${source.profession}`;
  return `item:${source.item}`;
}

/**
 * The requirements `solveComp` seats for needs with `seats`: who can provide any source, and how
 * many. `'every'` asks for one provider per group, unless every source reaches the raid; roles
 * and `'raid'` ask for `count` (default 1).
 */
export function needRequirements(
  needs: readonly Need[],
  options: { raidSize: number; groupSize?: number; catalog?: readonly Requirement[] },
): Requirement[] {
  const index = catalogIndex(options.catalog);
  const groupCount = Math.max(1, Math.ceil(options.raidSize / (options.groupSize ?? 5)));
  return needs
    .filter((n) => n.seats)
    .map((n) => {
      const providers: Provider[] = [];
      const holders: Holder[] = [];
      for (const s of n.sources) {
        if ('buff' in s) providers.push(...buffOf(index, s.buff).providers);
        else holders.push('profession' in s ? { profession: s.profession } : { item: s.item });
      }
      // One raid-wide provider covers every group; a party source needs one per group.
      const raidWide = n.sources.every((s) => reachesRaid(s, index));
      const count = n.groups === 'every' && !raidWide ? groupCount : (n.count ?? 1);
      return {
        id: n.id,
        label: n.label,
        providers,
        ...(holders.length ? { holders } : {}),
        count,
        fromStandby: true,
      };
    });
}
