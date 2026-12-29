import {
  type Interaction,
  type InteractionResponse,
  type Label,
  label,
  labelledTextInput,
  modal,
  modalSelections,
  modalValues,
  radioGroup,
  stringSelect,
} from '@vintage/discord-kit';
import {
  AKind,
  defaultRoleTargets,
  type EventKind,
  hasSplitDpsTargets,
  KEYSTONE_LEVEL_MAX,
  KEYSTONE_LEVEL_MIN,
  KIND_LABELS,
  kindSizes,
  MAX_EVENT_SIZE,
  type RoleTargets,
  sizeFits,
  sizesText,
  totalRoleTargets,
} from '@vintage/raids/contract';
import { DIFFICULTY_LABELS, isRaidDifficulty, type RaidDifficulty } from '@vintage/wow-data';
import type { z } from 'zod';
import type { OptionValues } from './discord-common';
import { DEFAULT_RAID_HOURS, roleTargetsFrom } from './discord-events';
import { gameFlavor } from './game-flavor';

const COUNTS = ['tanks', 'healers', 'melee', 'ranged'] as const;
export type Count = (typeof COUNTS)[number];
const COUNT_LABELS: Record<Count, string> = {
  tanks: 'Tanks',
  healers: 'Healers',
  melee: 'Melee',
  ranged: 'Ranged',
};

export const COUNT_LENGTH = 2;
type Composition = Record<Count, string> & {
  kind: EventKind;
  size: string;
  difficulty: RaidDifficulty | '';
  keystone: string;
  step: 1 | 2;
  /** Only schedules carry a saved combined DPS count. */
  dps?: number | null;
};

// ── The draft in the message ─────────────────────────────────────────────────────────────────

const toBase64Url = (text: string) => {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const fromBase64Url = (text: string) => {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
};

/** Validate untrusted footer JSON against the originating form's tag, budget and schema. */
export function draftCodec<T>(tag: string, schema: z.ZodType<T>, limit = 1500) {
  return {
    encode: (draft: T) => tag + toBase64Url(JSON.stringify(draft)),
    decode(footer: string | undefined): T | null {
      const match = /(?:^|\s)([a-z]\d+\.)([A-Za-z0-9_-]{1,1800})$/.exec(footer ?? '');
      if (!match || match[1] !== tag || match[2]!.length > limit) return null;
      try {
        const parsed = schema.safeParse(JSON.parse(fromBase64Url(match[2]!)));
        return parsed.success ? parsed.data : null;
      } catch {
        return null;
      }
    },
  };
}

export const footerOf = (interaction: Interaction) =>
  interaction.message?.embeds?.[0]?.footer?.text;
// ── Reading the draft ────────────────────────────────────────────────────────────────────────

/** The size picked when none was: 40 on Forever, 20 on retail raids, else the kind's first. */
export function usualSize(
  kind: EventKind,
  difficulty: RaidDifficulty | null = null,
): number | null {
  if (kind === 'other') return null;
  const flavor = gameFlavor();
  if (sizeFits(kind, 40, flavor, difficulty)) return 40;
  if (kind === 'raid' && sizeFits(kind, 20, flavor, difficulty)) return 20;
  return kindSizes(kind, flavor, difficulty)[0]!;
}

const isWhole = (s: string) => /^\d{1,2}$/.test(s);

/** The raid's difficulty when it applies (retail raids only); null otherwise. */
export function difficultyOf(
  draft: Pick<Composition, 'kind' | 'difficulty'>,
): RaidDifficulty | null {
  return gameFlavor() === 'retail' && draft.kind === 'raid' && isRaidDifficulty(draft.difficulty)
    ? draft.difficulty
    : null;
}

/** The Mythic+ keystone level as typed: null when empty/other kind, NaN when unreadable. */
export function keystoneOf(draft: Pick<Composition, 'kind' | 'keystone'>): number | null {
  if (gameFlavor() !== 'retail' || draft.kind !== 'mythic-plus') return null;
  const typed = draft.keystone.trim();
  if (!typed) return null;
  return isWhole(typed) ? Number(typed) : Number.NaN;
}

/** The size the draft says: null is open (Event only), NaN is something unreadable. */
export function sizeOf(draft: Pick<Composition, 'kind' | 'size' | 'difficulty'>): number | null {
  const typed = draft.size.trim();
  if (!typed) return usualSize(draft.kind, difficultyOf(draft));
  return isWhole(typed) ? Number(typed) : Number.NaN;
}

/** The counts typed, as the slash command's options (numbers, or left out). */
function countValues(draft: Composition, size: number | null): OptionValues {
  const values: OptionValues = {};
  if (size !== null) values.size = size;
  for (const c of COUNTS) {
    const typed = draft[c].trim();
    if (isWhole(typed)) values[c] = Number(typed);
  }
  if (draft.dps != null) values.dps = draft.dps;
  return values;
}

/** The targets the event would play to: the counts typed, filled in from the kind's usual comp. */
function targetsOfDraft(draft: Composition, size: number | null): RoleTargets {
  const diff = difficultyOf(draft);
  const usual = defaultRoleTargets(draft.kind, size, gameFlavor(), diff);
  return roleTargetsFrom(countValues(draft, size), draft.kind, diff) ?? usual;
}

export const sameTargets = (a: RoleTargets | null, b: RoleTargets | null) => {
  if (a === null || b === null) return a === b;
  if (a.tank !== b.tank || a.healer !== b.healer) return false;
  if (hasSplitDpsTargets(a) && hasSplitDpsTargets(b)) {
    return a.melee === b.melee && a.ranged === b.ranged;
  }
  return !hasSplitDpsTargets(a) && !hasSplitDpsTargets(b) && a.dps === b.dps;
};

/** Length in hours: "3", "2.5", "3h". Empty is the usual 3. */
export function minutesOf(draft: { hours: string }): number | null {
  const typed = draft.hours.trim().toLowerCase().replace(/\s*h$/, '');
  if (!typed) return DEFAULT_RAID_HOURS * 60;
  if (!/^\d+(\.\d+)?$/.test(typed)) return null;
  const minutes = Math.round(Number(typed) * 60);
  return minutes >= 30 && minutes <= 8 * 60 ? minutes : null;
}

export const hoursText = (minutes: number) => {
  const hours = Number((minutes / 60).toFixed(2));
  return `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
};

/** Stage 2's problems: a size the kind takes, keystone bounds, whole counts, and counts that fit. */
export function compProblems(
  draft: Pick<Composition, 'kind' | Count>,
  size: number | null,
  targets: RoleTargets,
  difficulty: RaidDifficulty | null,
  keystone: number | null,
) {
  const problems: string[] = [];
  if (Number.isNaN(size) || !sizeFits(draft.kind, size, gameFlavor(), difficulty)) {
    problems.push(
      draft.kind === 'other'
        ? `An event is 1 to ${MAX_EVENT_SIZE} players, or leave the size empty for an open one.`
        : `${difficulty ? `A ${DIFFICULTY_LABELS[difficulty]} raid` : AKind(draft.kind)} is ${sizesText(draft.kind, gameFlavor(), difficulty)} players.`,
    );
  }
  if (
    keystone !== null &&
    (Number.isNaN(keystone) || keystone < KEYSTONE_LEVEL_MIN || keystone > KEYSTONE_LEVEL_MAX)
  ) {
    problems.push(
      `Keystone level is a whole number from ${KEYSTONE_LEVEL_MIN} to ${KEYSTONE_LEVEL_MAX}.`,
    );
  }
  if (COUNTS.some((c) => draft[c].trim() && !isWhole(draft[c].trim()))) {
    problems.push('Tank, healer, melee, and ranged counts are whole numbers, 0 or more.');
  }
  if (size !== null && !Number.isNaN(size) && totalRoleTargets(targets) > size) {
    problems.push(`The counts add up to more than ${size} players.`);
  }
  return problems;
}

export function checkComposition(draft: Composition) {
  const difficulty = difficultyOf(draft);
  const typedKeystone = keystoneOf(draft);
  const keystone = typedKeystone === null || Number.isNaN(typedKeystone) ? null : typedKeystone;
  const typedSize = sizeOf(draft);
  const size = Number.isNaN(typedSize) ? null : typedSize;
  const targets = targetsOfDraft(draft, size);
  const countsTyped = !sameTargets(
    targets,
    defaultRoleTargets(draft.kind, size, gameFlavor(), difficulty),
  );

  return {
    size,
    targets,
    difficulty,
    keystone,
    countsTyped,
    problems: compProblems(draft, typedSize, targets, difficulty, typedKeystone),
  };
}

const value = (text: string | undefined) => (text ? { value: text } : {});

const HINT_STAGE_2 = 'Submit to preview, then Post event.';

/** A kind with one size (dungeon, Mythic+, or a Mythic raid) asks for none: the title says it. */
export const onlySize = (kind: EventKind, difficulty: RaidDifficulty | null = null) =>
  kind !== 'other' && kindSizes(kind, gameFlavor(), difficulty).length === 1
    ? kindSizes(kind, gameFlavor(), difficulty)[0]!
    : null;

/**
 * The counts the stage 2 form shows: tanks and healers default to the usual comp, while melee and
 * ranged stay blank until set so legacy/default comps keep DPS combined (#323). A fixed-size
 * kind (such as a Mythic raid locked to 20 players) uses that size even if the draft still holds
 * an older flex size from before the difficulty changed.
 */
function shownCounts(draft: Composition): Record<Count, string> {
  const size = onlySize(draft.kind, difficultyOf(draft)) ?? sizeOf(draft);
  const targets = targetsOfDraft(draft, Number.isInteger(size) ? size : null);
  const split = hasSplitDpsTargets(targets);
  return {
    tanks: draft.tanks.trim() || String(targets.tank),
    healers: draft.healers.trim() || String(targets.healer),
    melee: draft.melee.trim() || (split ? String(targets.melee) : ''),
    ranged: draft.ranged.trim() || (split ? String(targets.ranged) : ''),
  };
}

/** The note on the first count: what leaving the counts alone does. */
function countsHint(draft: Composition): string {
  if (draft.kind === 'other') {
    return 'Optional: leave them empty and the card lists everyone in one column.';
  }
  // Usual counts follow the size; counts the member set stay as set, whatever size is picked.
  return COUNTS.some((c) => draft[c].trim())
    ? 'Set by you: they stay as they are, so change them to fit a new size.'
    : 'Left as they are, they follow the size you pick.';
}

/** Which counts the kind asks for: battlegrounds have no tanks. */
const countsFor = (kind: EventKind): readonly Count[] =>
  kind === 'battleground' ? ['healers', 'melee', 'ranged'] : COUNTS;

/** The size field for the kind: a box for Event, radio for 2-10 sizes, else a select. */
export function sizeField(
  draft: Pick<Composition, 'kind' | 'size' | 'difficulty'>,
  hint: string | null = HINT_STAGE_2,
  placeholder = 'Empty for open: no cap, no queue',
): Label | null {
  const { kind } = draft;
  if (kind === 'other') {
    return label(
      'Size',
      labelledTextInput('size', {
        required: false,
        max_length: COUNT_LENGTH,
        placeholder,
        ...value(draft.size.trim()),
      }),
      hint ?? undefined,
    );
  }
  const diff = difficultyOf(draft);
  if (onlySize(kind, diff) !== null) return null;
  const size = sizeOf(draft);
  const options = kindSizes(kind, gameFlavor(), diff).map((n) => ({
    label: `${n} players`,
    value: String(n),
    ...(n === size ? { default: true } : {}),
  }));
  return label(
    'Size',
    options.length <= 10 ? radioGroup('size', options) : stringSelect('size', options),
    hint ?? undefined,
  );
}

/** The keystone level input for Mythic+ runs (fits slot 1 since Mythic+ is always 5 players). */
export function keystoneField(
  draft: Pick<Composition, 'kind' | 'keystone'>,
  hint: string | null = HINT_STAGE_2,
): Label | null {
  if (draft.kind !== 'mythic-plus') return null;
  return label(
    'Keystone level',
    labelledTextInput('keystone', {
      required: false,
      max_length: COUNT_LENGTH,
      placeholder: `Optional, ${KEYSTONE_LEVEL_MIN}–${KEYSTONE_LEVEL_MAX} (e.g. 12)`,
      ...value(draft.keystone.trim()),
    }),
    hint ?? undefined,
  );
}

/**
 * Stage 2, built for the kind: its sizes (a box for Event, where empty is open; none for a
 * dungeon's one size; a keystone level input for Mythic+) and the tank, healer, melee, and ranged
 * counts (5 fields for raid/other/mythic-plus, 4 for dungeon/battleground). Length and retail raid
 * difficulty live on the preview's action rows (#323, #514).
 */
export function compositionForm(
  draft: Composition,
  options: {
    id: string;
    title: string;
    hint: string | null;
    openPlaceholder?: string;
  },
): InteractionResponse {
  const { kind } = draft;
  const diff = difficultyOf(draft);
  const size = sizeField(draft, options.hint, options.openPlaceholder);
  const keystone = keystoneField(draft, options.hint);
  const lead = size ?? keystone;
  const single = onlySize(kind, diff);
  const shown = shownCounts(draft);
  const asked = countsFor(kind);
  const firstHint = options.hint ? countsHint(draft) : undefined;
  const lastHint = lead ? undefined : (options.hint ?? undefined);
  const counts = asked.map((c, i) => {
    const isSplit = c === 'melee' || c === 'ranged';
    const prefill = kind === 'other' && !draft[c].trim() ? '' : shown[c];
    const hint = i === 0 ? firstHint : i === asked.length - 1 ? lastHint : undefined;
    return label(
      COUNT_LABELS[c],
      labelledTextInput(c, {
        required: false,
        max_length: COUNT_LENGTH,
        placeholder: kind === 'other' ? '0' : isSplit ? 'Optional (split DPS)' : shown[c],
        ...value(prefill),
      }),
      hint,
    );
  });
  const title = `${KIND_LABELS[kind]} ${options.title}${single ? ` (${single} players)` : ''}`;
  const fields = lead ? [lead, ...counts] : counts;
  return modal(`${options.id}:${kind}`, title, ...fields);
}

function submittedSize(draft: Composition, typed?: string, picked?: string) {
  if (draft.kind === 'other') return typed ?? '';
  return onlySize(draft.kind, difficultyOf(draft)) === null ? (picked ?? '') : '';
}

/**
 * The stage 2 answers on top of the draft. Counts all left as the form showed them keep what the
 * draft had, so usual counts follow the size picked here (20 instead of 40 brings the 20-player
 * comp, not 40's numbers). Change any one and all of them are taken as shown, so nothing the
 * member saw is quietly refilled.
 */
export function readComposition<T extends Composition>(draft: T, interaction: Interaction): T {
  const text = modalValues(interaction);
  const picked = modalSelections(interaction);
  const shown = shownCounts(draft);
  const size = submittedSize(draft, text.size, picked.size?.[0]);
  const next: T = {
    ...draft,
    size: size.trim().slice(0, COUNT_LENGTH),
    keystone:
      draft.kind === 'mythic-plus' ? (text.keystone ?? '').trim().slice(0, COUNT_LENGTH) : '',
    step: 2,
  };
  const asked = countsFor(draft.kind);
  const typed = (c: Count) => (text[c] ?? '').trim().slice(0, COUNT_LENGTH);
  // Event shows empty boxes for counts it has none of, so empty is "as shown" there too.
  const asShown = (c: Count) => typed(c) === shown[c] || (!typed(c) && !draft[c].trim());
  const touched = asked.some((c) => !asShown(c));
  // Schedule edits preserve hidden counts until the size or a visible count changes.
  if ('dps' in draft) {
    if (!touched && Object.is(sizeOf(draft), sizeOf(next))) return next;
    next.dps = null;
  }
  for (const c of COUNTS) {
    if (!asked.includes(c)) next[c] = '';
    else next[c] = touched ? typed(c) : draft[c];
  }
  return next;
}
