// Pure profession-filtered multi-recipe lookup and comma-aware autocomplete (#491).
//
// Tokenization & escaping:
// - Recipes are entered in a single comma-delimited string option.
// - Literal commas inside canonical recipe names are escaped as `\,` (and `\` as `\\`) when
//   emitted into autocomplete choice values, so multi-recipe strings split unambiguously.
// - On submit and during autocomplete, unescaped commas inside a canonical catalog name are also
//   recognized by coalescing adjacent non-matching segments against the profession's catalog.
//
// Discord autocomplete limits:
// - Discord caps autocomplete choice `name` and `value` at 100 characters
//   (`RECIPE_FINDER_AUTOCOMPLETE_MAX_LENGTH`) and 25 choices
//   (`RECIPE_FINDER_AUTOCOMPLETE_MAX_CHOICES`).
// - Autocomplete preserves already-selected recipes in `choice.value` and omits any candidate
//   whose combined encoded value would exceed 100 characters rather than truncating mid-recipe.
// - Manual submit accepts up to `RECIPE_FINDER_MAX_RECIPES` (10) distinct recipes and up to
//   `RECIPE_FINDER_MAX_INPUT_LENGTH` (400) characters.
import { DEFAULT_GAME_FLAVOR, flavorData, type GameFlavor } from '@vintage/wow-data';
import {
  type ArmoryLink,
  isSkillRank,
  type ProfessionCatalog,
  RECIPE_FINDER_AUTOCOMPLETE_MAX_CHOICES,
  RECIPE_FINDER_AUTOCOMPLETE_MAX_LENGTH,
  RECIPE_FINDER_MAX_RECIPES,
  type RecipeFinderMatch,
  type RecipeFinderResult,
  type RecipeMaker,
  type RosterEntry,
  type RosterRecipes,
} from '../contract';
import type { ArmoryCharacter, ArmoryMember } from '../store';
import { characterLabel, registeredSlug } from './names';

export interface RecipeSuggestion {
  name: string;
  value: string;
}

export interface ParsedRecipeSubmission {
  /** Resolved canonical recipe names in first-seen order, deduplicated. */
  resolved: string[];
  /** Unmatched requested names in first-seen order, deduplicated. */
  unknown: string[];
  /** Count of duplicate entries collapsed (case-insensitive). */
  duplicateCount: number;
}

/** Collapse internal runs of whitespace and trim ends. */
export const normalizeRecipeText = (text: string): string => text.trim().replace(/\s+/g, ' ');

/** Case- and whitespace-normalized lookup key for a recipe name. */
export const recipeKey = (name: string): string => normalizeRecipeText(name).toLowerCase();

const professionKey = (name: string): string =>
  name
    .trim()
    .toLowerCase()
    .replace(/[-\s]+/g, ' ');

/** `First Aid`, `first-aid`, and `first aid` are the same profession. */
export const sameProfession = (a: string, b: string): boolean =>
  professionKey(a) === professionKey(b);

/** Supported professions for a game flavor, sorted alphabetically. */
export function supportedProfessions(flavor: GameFlavor = DEFAULT_GAME_FLAVOR): string[] {
  const { primary, secondary } = flavorData(flavor).professions;
  return [...primary, ...secondary].sort((a, b) => a.localeCompare(b));
}

/** Resolve user-supplied profession text to its canonical name in this flavor, or null. */
export function resolveProfession(
  input: string,
  flavor: GameFlavor = DEFAULT_GAME_FLAVOR,
): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  return supportedProfessions(flavor).find((p) => sameProfession(p, trimmed)) ?? null;
}

/**
 * Encode one recipe name for a comma-delimited field: escape `\` as `\\` and `,` as `\,`.
 * Normal names without commas or backslashes are returned unchanged.
 */
export function encodeRecipeToken(name: string): string {
  return name.replace(/\\/g, '\\\\').replace(/,/g, '\\,');
}

/**
 * Split a comma-delimited recipe string into raw segments, respecting `\,` and `\\` escapes.
 * Preserves a trailing empty segment after a trailing comma so autocomplete knows a new recipe
 * segment has started.
 */
export function splitRecipeSegments(raw: string): string[] {
  const segments: string[] = [];
  let current = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (ch === '\\' && i + 1 < raw.length) {
      const next = raw[i + 1]!;
      if (next === ',' || next === '\\') {
        current += next;
        i++;
        continue;
      }
    }
    if (ch === ',') {
      segments.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  segments.push(current);
  return segments;
}

/** Build a case-insensitive key → canonical name map (first spelling wins). */
function canonicalMap(canonicalNames: readonly string[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const name of canonicalNames) {
    const normalized = normalizeRecipeText(name);
    if (!normalized) continue;
    const key = normalized.toLowerCase();
    if (!map.has(key)) map.set(key, normalized);
  }
  return map;
}

/** Find the longest catalog match starting at `start` when joining unescaped comma segments. */
function matchCoalesced(
  normalized: readonly string[],
  start: number,
  byKey: ReadonlyMap<string, string>,
): { text: string; end: number } | null {
  let matched: { text: string; end: number } | null = null;
  let combined = normalized[start]!;
  const maxLookahead = Math.min(start + 4, normalized.length - 1);
  for (let j = start + 1; j <= maxLookahead; j++) {
    const part = normalized[j]!;
    if (!part) break;
    combined = `${combined}, ${part}`;
    if (byKey.has(combined.toLowerCase())) {
      matched = { text: combined, end: j };
    }
  }
  return matched;
}

/**
 * Coalesce adjacent segments when a user typed a comma-containing canonical recipe name without
 * backslash escaping (e.g. "Elixir of Might, Greater"). Only joins when the leading segment is
 * not itself a known canonical recipe and a joined sequence matches the catalog.
 */
function coalesceCatalogSegments(
  rawSegments: readonly string[],
  byKey: ReadonlyMap<string, string>,
): string[] {
  const normalized = rawSegments.map(normalizeRecipeText);
  const out: string[] = [];
  for (let i = 0; i < normalized.length; i++) {
    const first = normalized[i]!;
    if (!first) continue;
    if (byKey.has(first.toLowerCase())) {
      out.push(first);
      continue;
    }
    const matched = matchCoalesced(normalized, i, byKey);
    if (matched) {
      out.push(matched.text);
      i = matched.end;
    } else {
      out.push(first);
    }
  }
  return out;
}

/** Parse, normalize, deduplicate, and classify a submitted comma-delimited recipe string. */
export function parseRecipeSubmission(
  raw: string,
  canonicalNames: readonly string[],
): ParsedRecipeSubmission {
  const byKey = canonicalMap(canonicalNames);
  const tokens = coalesceCatalogSegments(splitRecipeSegments(raw), byKey);
  const seen = new Set<string>();
  const resolved: string[] = [];
  const unknown: string[] = [];
  let duplicateCount = 0;

  for (const token of tokens) {
    const key = token.toLowerCase();
    if (seen.has(key)) {
      duplicateCount++;
      continue;
    }
    seen.add(key);
    const canonical = byKey.get(key);
    if (canonical) resolved.push(canonical);
    else unknown.push(token);
  }
  return { resolved, unknown, duplicateCount };
}

function matchRank(nameLower: string, queryLower: string): number {
  if (!queryLower) return 3;
  if (nameLower === queryLower) return 0;
  if (nameLower.startsWith(queryLower)) return 1;
  if (nameLower.includes(` ${queryLower}`)) return 2;
  return 3;
}

/** Split raw autocomplete text into deduplicated prior selections and the active query segment. */
function parseAutocompleteCursor(
  rawInput: string,
  byKey: ReadonlyMap<string, string>,
  allCanonical: readonly string[],
): { completed: string[]; selectedKeys: Set<string>; activeQuery: string } {
  const segments = splitRecipeSegments(rawInput);
  const beforeLast = segments.slice(0, -1);
  let activeQuery = normalizeRecipeText(segments.at(-1) ?? '');

  // Keep an unfinished unescaped comma-containing canonical name as the active query.
  const lastBefore = normalizeRecipeText(beforeLast.at(-1) ?? '');
  if (lastBefore && !byKey.has(lastBefore.toLowerCase())) {
    const candidateQuery = activeQuery ? `${lastBefore}, ${activeQuery}` : `${lastBefore},`;
    const lower = candidateQuery.toLowerCase();
    if (allCanonical.some((name) => name.toLowerCase().includes(lower))) {
      beforeLast.pop();
      activeQuery = candidateQuery;
    }
  }

  const selectedKeys = new Set<string>();
  const completed: string[] = [];
  for (const segment of coalesceCatalogSegments(beforeLast, byKey)) {
    const key = segment.toLowerCase();
    if (selectedKeys.has(key)) continue;
    selectedKeys.add(key);
    completed.push(byKey.get(key) ?? segment);
  }
  return { completed, selectedKeys, activeQuery };
}

function toCandidate(
  name: string,
  prefix: string,
  queryLower: string,
  selectedKeys: ReadonlySet<string>,
  maxLength: number,
): { name: string; value: string; rank: number } | null {
  const lower = name.toLowerCase();
  if (name.length > maxLength || selectedKeys.has(lower)) return null;
  if (queryLower && !lower.includes(queryLower)) return null;
  const encoded = encodeRecipeToken(name);
  const value = prefix ? `${prefix}, ${encoded}` : encoded;
  if (value.length > maxLength) return null;
  return { name, value, rank: matchRank(lower, queryLower) };
}

/**
 * Build comma-aware Discord autocomplete choices for the active recipe segment.
 *
 * Preserves already-selected recipes in `choice.value`, excludes already-selected recipes from
 * suggestions, escapes commas inside canonical recipe names, caps at 25 choices, and skips any
 * candidate whose combined encoded value would exceed Discord's 100-character limit so no choice
 * value is ever truncated mid-recipe.
 */
export function suggestRecipes(
  rawInput: string,
  canonicalNames: readonly string[],
  options: {
    maxChoices?: number;
    maxLength?: number;
    maxRecipes?: number;
  } = {},
): RecipeSuggestion[] {
  const maxChoices = options.maxChoices ?? RECIPE_FINDER_AUTOCOMPLETE_MAX_CHOICES;
  const maxLength = options.maxLength ?? RECIPE_FINDER_AUTOCOMPLETE_MAX_LENGTH;
  const maxRecipes = options.maxRecipes ?? RECIPE_FINDER_MAX_RECIPES;

  const byKey = canonicalMap(canonicalNames);
  const allCanonical = [...byKey.values()];
  if (allCanonical.length === 0) return [];

  const { completed, selectedKeys, activeQuery } = parseAutocompleteCursor(
    rawInput,
    byKey,
    allCanonical,
  );
  if (completed.length >= maxRecipes) return [];

  const prefix = completed.map(encodeRecipeToken).join(', ');
  if (prefix.length > 0 && prefix.length + 2 >= maxLength) return [];

  const queryLower = activeQuery.toLowerCase();
  const candidates = allCanonical
    .map((name) => toCandidate(name, prefix, queryLower, selectedKeys, maxLength))
    .filter((c): c is NonNullable<typeof c> => c !== null);

  candidates.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
  return candidates.slice(0, maxChoices).map(({ name, value }) => ({ name, value }));
}

function recordCanonicalName(byKey: Map<string, string>, name: string, profession: string): void {
  if (isSkillRank({ name }, profession)) return;
  const normalized = normalizeRecipeText(name);
  if (!normalized) return;
  const key = normalized.toLowerCase();
  if (!byKey.has(key)) byKey.set(key, normalized);
}

/** Every canonical recipe name known for one profession (catalog + roster known, skill ranks dropped). */
export function professionRecipeNames(
  profession: string,
  catalog: readonly ProfessionCatalog[],
  known: readonly RosterRecipes[],
): string[] {
  const byKey = new Map<string, string>();
  const catalogRecipes = catalog
    .filter((row) => sameProfession(row.profession, profession))
    .flatMap((row) => row.categories.flatMap((c) => c.recipes));
  for (const recipe of catalogRecipes) {
    recordCanonicalName(byKey, recipe.name, profession);
  }
  const knownInProfession = known
    .flatMap((row) => row.recipes)
    .filter((recipe) => sameProfession(recipe.profession, profession));
  for (const recipe of knownInProfession) {
    recordCanonicalName(byKey, recipe.name, profession);
  }
  return [...byKey.values()].sort((a, b) => a.localeCompare(b));
}

function buildCharBySlug(
  links: readonly ArmoryLink[],
  characters: readonly ArmoryCharacter[],
  guildRealm: string | undefined,
): Map<string, ArmoryCharacter> {
  const charById = new Map(characters.map((c) => [c.id, c]));
  const charBySlug = new Map<string, ArmoryCharacter>();
  // Explicit armory link wins over registered-name fallback (same rule as armory-guild-roster).
  for (const link of links) {
    const char = charById.get(link.characterId);
    if (char) charBySlug.set(link.slug, char);
  }
  for (const character of characters) {
    const slug = registeredSlug(character, guildRealm);
    if (!charBySlug.has(slug)) charBySlug.set(slug, character);
  }
  return charBySlug;
}

interface RecipeBucket {
  canonicalName: string;
  recipeIds: Set<number>;
  crafters: Map<string, { entry: RosterEntry; skill: number; maxSkill: number | null }>;
}

function ensureBucket(
  buckets: Map<string, RecipeBucket>,
  keyByRecipeId: Map<number, string>,
  name: string,
  id: number,
): RecipeBucket | null {
  const normalized = normalizeRecipeText(name);
  if (!normalized) return null;
  const key = keyByRecipeId.get(id) ?? normalized.toLowerCase();
  let bucket = buckets.get(key);
  if (!bucket) {
    bucket = { canonicalName: normalized, recipeIds: new Set(), crafters: new Map() };
    buckets.set(key, bucket);
  }
  bucket.recipeIds.add(id);
  keyByRecipeId.set(id, key);
  return bucket;
}

function addRosterCrafters(
  profession: string,
  entries: readonly RosterEntry[],
  known: readonly RosterRecipes[],
  buckets: Map<string, RecipeBucket>,
  keyByRecipeId: Map<number, string>,
): void {
  const entryById = new Map(entries.map((e) => [e.id, e]));
  for (const { entryId, recipes } of known) {
    const entry = entryById.get(entryId);
    if (!entry) continue;
    const profSkill = entry.professions.find((p) => sameProfession(p.name, profession));
    const matching = recipes.filter(
      (r) => sameProfession(r.profession, profession) && !isSkillRank(r, profession),
    );
    for (const recipe of matching) {
      const bucket = ensureBucket(buckets, keyByRecipeId, recipe.name, recipe.id);
      if (bucket && !bucket.crafters.has(entry.id)) {
        bucket.crafters.set(entry.id, {
          entry,
          skill: profSkill?.level ?? 0,
          maxSkill: profSkill?.maxLevel ?? null,
        });
      }
    }
  }
}

function buildProfessionIndex(
  profession: string,
  catalog: readonly ProfessionCatalog[],
  entries: readonly RosterEntry[],
  known: readonly RosterRecipes[],
): Map<string, RecipeBucket> {
  const buckets = new Map<string, RecipeBucket>();
  const keyByRecipeId = new Map<number, string>();

  const catalogRecipes = catalog
    .filter((row) => sameProfession(row.profession, profession))
    .flatMap((row) => row.categories.flatMap((c) => c.recipes))
    .filter((recipe) => !isSkillRank(recipe, profession));
  for (const recipe of catalogRecipes) {
    ensureBucket(buckets, keyByRecipeId, recipe.name, recipe.id);
  }

  addRosterCrafters(profession, entries, known, buckets, keyByRecipeId);
  return buckets;
}

function buildMakers(
  profession: string,
  bucket: RecipeBucket,
  charBySlug: ReadonlyMap<string, ArmoryCharacter>,
  memberById: ReadonlyMap<string, ArmoryMember>,
): RecipeMaker[] {
  const grouped = new Map<
    string,
    {
      member: ArmoryMember | null;
      chars: { label: string; skill: number; maxSkill: number | null }[];
    }
  >();

  for (const { entry, skill, maxSkill } of bucket.crafters.values()) {
    const char = charBySlug.get(entry.slug);
    const member = char ? memberById.get(char.memberId) : undefined;
    const activeMember = member?.inServer ? member : null;
    const key = activeMember ? `member:${activeMember.id}` : `entry:${entry.id}`;
    const current = grouped.get(key) ?? { member: activeMember, chars: [] };
    current.chars.push({ label: characterLabel(entry), skill, maxSkill });
    grouped.set(key, current);
  }

  const makers: RecipeMaker[] = [];
  for (const { member, chars } of grouped.values()) {
    chars.sort((a, b) => b.skill - a.skill || a.label.localeCompare(b.label));
    const best = chars[0]!;
    makers.push({
      memberId: member?.id ?? null,
      discordId: member?.discordId ?? null,
      displayName: member?.displayName ?? null,
      profession,
      skill: best.skill,
      maxSkill: best.maxSkill,
      characters: chars.map((c) => c.label),
    });
  }

  makers.sort((a, b) => {
    const linkedDiff = Number(b.discordId !== null) - Number(a.discordId !== null);
    if (linkedDiff !== 0) return linkedDiff;
    const skillDiff = b.skill - a.skill;
    if (skillDiff !== 0) return skillDiff;
    const nameA = a.displayName ?? a.characters[0] ?? '';
    const nameB = b.displayName ?? b.characters[0] ?? '';
    return nameA.localeCompare(nameB);
  });

  return makers;
}

export interface RecipeFinderData {
  catalog: readonly ProfessionCatalog[];
  entries: readonly RosterEntry[];
  known: readonly RosterRecipes[];
  links: readonly ArmoryLink[];
  characters: readonly ArmoryCharacter[];
  members: readonly ArmoryMember[];
  guildRealm?: string;
}

export type FindRecipeMakersOutcome =
  | { ok: true; result: RecipeFinderResult }
  | { ok: false; code: 'NO_RECIPES' | 'TOO_MANY_RECIPES'; message: string; suggestion: string };

/**
 * Offline profession-filtered lookup of guild recipe makers from stored armory + identity data.
 * Pure: no I/O, deterministic ordering, deduplicates both requested recipes and multi-alt makers.
 */
export function findRecipeMakers(
  profession: string,
  rawRecipes: string,
  data: RecipeFinderData,
  options: { maxRecipes?: number } = {},
): FindRecipeMakersOutcome {
  const maxRecipes = options.maxRecipes ?? RECIPE_FINDER_MAX_RECIPES;
  const buckets = buildProfessionIndex(profession, data.catalog, data.entries, data.known);
  const canonicalNames = [...buckets.values()].map((b) => b.canonicalName);
  const parsed = parseRecipeSubmission(rawRecipes, canonicalNames);
  const totalUnique = parsed.resolved.length + parsed.unknown.length;

  if (totalUnique === 0) {
    return {
      ok: false,
      code: 'NO_RECIPES',
      message: `Enter at least one ${profession} recipe name`,
      suggestion: 'Type one or more recipe names separated by commas',
    };
  }
  if (totalUnique > maxRecipes) {
    return {
      ok: false,
      code: 'TOO_MANY_RECIPES',
      message: `Look up at most ${maxRecipes} distinct recipes at a time (got ${totalUnique})`,
      suggestion: `Trim the list to ${maxRecipes} recipes or split it into two searches`,
    };
  }

  const charBySlug = buildCharBySlug(data.links, data.characters, data.guildRealm);
  const memberById = new Map(data.members.map((m) => [m.id, m]));

  const recipes: RecipeFinderMatch[] = parsed.resolved.map((name) => {
    const bucket = buckets.get(name.toLowerCase())!;
    return {
      name: bucket.canonicalName,
      recipeIds: [...bucket.recipeIds].sort((a, b) => a - b),
      profession,
      makers: buildMakers(profession, bucket, charBySlug, memberById),
    };
  });

  return {
    ok: true,
    result: {
      profession,
      hasCatalogData: buckets.size > 0,
      recipes,
      unknown: parsed.unknown,
      duplicateCount: parsed.duplicateCount,
    },
  };
}
