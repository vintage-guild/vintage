// Characters from Discord (#149, character-choice §3). Pure over ports, so Convex
// (convex/discord.ts) and the JTBD host run the same flow:
//   /vintage character add name class spec [role] [main] → character-add as the member
//   /vintage character list                             → character-list, main marked
//   /vintage character main name                        → character-update { isMain }
//   /vintage character remove name                      → character-remove's preview, with a
//                                                        Confirm button
//   button  char-rm:<characterId>                      → character-remove for real (a fresh
//                                                        preview, confirmed at once)
//   autocomplete  spec (by the class chosen so far), name (the member's own characters)
// It also builds the New character form the signup picker opens (discord-signups.ts). Every reply
// is private. Commands decide everything (tiers, ownership, valid specs); this file translates,
// and what a member types past the suggestions is still checked by the command.
import {
  type AutocompleteChoice,
  actionRow,
  autocompleteResult,
  ButtonStyle,
  button,
  focusedOption,
  type Interaction,
  type InteractionResponse,
  InteractionType,
  interactionUser,
  label,
  labelledTextInput,
  modal,
  modalSelections,
  modalValues,
  reply,
  type SelectOption,
  stringSelect,
  subcommandPath,
  TextInputStyle,
  updateMessage,
} from '@vintage/discord-kit';
import type { Caller, CommandResult } from '@vintage/guild-kit';
import type { Character, Member } from '@vintage/identity/contract';
import {
  classInFlavor,
  classLabel,
  classRoles,
  classSpecs,
  flavorData,
  isWowClass,
  normalizeCharacterName,
  ROLES,
  type Role,
  realmLabel,
  realmSlug,
  type WowClass,
} from '@vintage/wow-data';
import {
  commandOptions,
  discordCaller,
  ephemeral,
  failureText,
  type MemberPorts,
  playing,
  ROLE_WORDS,
  slashCommand,
  specName,
  titleCase,
} from './discord-common';
import { gameFlavor } from './game-flavor';

export const CHARACTER_GROUP = 'character';
const REMOVE_PREFIX = 'char-rm';
/** The menu value that opens the New character form, in the signup picker and Switch character. */
export const NEW_CHARACTER = 'new';
/** The role select's "follow the spec" choice. */
export const GUESS_ROLE = 'guess';

const NEEDS_MEMBER =
  'Characters need the Member rank or higher in this server. Ask an officer if that seems wrong.';

export interface CharacterPorts extends MemberPorts {
  /** Runs a command through the registry as this caller, with a confirm token when given. */
  run(
    caller: Caller,
    name: string,
    input: unknown,
    confirmToken?: string,
  ): Promise<CommandResult<unknown>>;
}

export interface AutocompletePorts extends MemberPorts {
  /** The member's characters: one indexed read, so suggestions stay well inside 3 seconds. */
  characters(memberId: string): Promise<Character[]>;
}

const failure = (result: CommandResult<unknown>) => failureText(result, NEEDS_MEMBER);

/** " · also ranged, melee" for the other roles a character plays; "" when none. */
const alsoText = (c: Character) =>
  c.alsoRoles.length > 0 ? ` · also ${c.alsoRoles.map((r) => ROLE_WORDS[r]).join(', ')}` : '';

/** "Aeryn" on Forever (or without a realm), "Thrall-Area 52" on retail. */
export const characterDisplayName = (c: Pick<Character, 'name' | 'realm'>) =>
  c.realm ? `${c.name}-${realmLabel(c.realm)}` : c.name;

/** "**Aeryn** · Holy Priest, healer · also ranged · main" */
const line = (c: Character) =>
  `**${characterDisplayName(c)}** · ${playing(c)}${c.rolePicked ? ' (picked)' : ''}${alsoText(c)}${c.isMain ? ' · main' : ''}`;

/**
 * The `also` option's roles ("tank, melee" or "tank melee"), or the words that aren't roles.
 * A class with one role plays nothing else, so the option is ignored for it.
 */
export function parseAlsoRoles(
  typed: unknown,
  wowClass: unknown,
): { alsoRoles: Role[] } | { unknown: string[] } | null {
  if (typeof typed !== 'string' || !typed.trim()) return null;
  if (isClass(String(wowClass)) && classRoles(wowClass as WowClass, gameFlavor()).length < 2) {
    return null;
  }
  const words = typed
    .toLowerCase()
    .split(/[\s,]+/)
    .filter(Boolean);
  const unknown = words.filter((w) => !isRole(w));
  if (unknown.length > 0) return { unknown };
  return { alsoRoles: words as Role[] };
}

const isRole = (s: string | undefined): s is Role =>
  !!s && (ROLES as readonly string[]).includes(s);
/** A class of this deployment's game. */
const isClass = (s: string | undefined): s is WowClass =>
  !!s && isWowClass(s) && classInFlavor(s, gameFlavor());
/** This deployment's classes, in display order. */
/** The game's classes (read per call: see src/game-flavor.ts). */
const flavorClasses = () => flavorData(gameFlavor()).classNames;

/** Is this one of ours? `/vintage character …`, its autocomplete, or the remove confirm. */
export function isCharacterInteraction(interaction: Interaction): boolean {
  if (
    interaction.type === InteractionType.APPLICATION_COMMAND ||
    interaction.type === InteractionType.APPLICATION_COMMAND_AUTOCOMPLETE
  ) {
    return (
      interaction.data?.name === slashCommand() &&
      subcommandPath(interaction)[0] === CHARACTER_GROUP
    );
  }
  return (
    interaction.type === InteractionType.MESSAGE_COMPONENT && removeTarget(interaction) !== null
  );
}

/** The character id on a `char-rm:<id>` button, or null. Ids are plain tokens (no `:`). */
function removeTarget(interaction: Interaction): string | null {
  const parts = (interaction.data?.custom_id ?? '').split(':');
  const [prefix, id] = parts;
  return parts.length === 2 && prefix === REMOVE_PREFIX && id && /^[A-Za-z0-9_-]{1,64}$/.test(id)
    ? id
    : null;
}

async function myCharacters(
  ports: CharacterPorts,
  caller: Caller,
): Promise<{ characters: Character[] } | { refusal: InteractionResponse }> {
  const result = await ports.run(caller, 'character-list', {});
  return result.success
    ? { characters: result.data as Character[] }
    : { refusal: ephemeral(failure(result)) };
}

type CharacterLookup = { character: Character } | { ambiguous: Character[] } | { missing: true };

/**
 * Resolve one of the member's characters from what they typed: its id, `name` + optional `realm`
 * option, `Name-Realm` (as retail autocomplete sends it), or plain `Name` when unique. Two
 * characters sharing a name on different realms are reported as ambiguous rather than guessing.
 */
function resolveCharacter(characters: Character[], typed: string, realm?: string): CharacterLookup {
  const byId = characters.find((c) => c.id === typed);
  if (byId) return { character: byId };
  const givenRealm = realm?.trim();
  const dash = typed.indexOf('-');
  if (givenRealm) {
    const rawName = dash > 0 ? typed.slice(0, dash) : typed;
    const name = normalizeCharacterName(rawName);
    const wanted = realmSlug(givenRealm);
    const match = characters.find((c) => c.name === name && c.realm === wanted);
    return match ? { character: match } : { missing: true };
  }
  if (dash > 0 && dash < typed.length - 1) {
    const name = normalizeCharacterName(typed.slice(0, dash));
    const wanted = realmSlug(typed.slice(dash + 1));
    const match = characters.find((c) => c.name === name && c.realm === wanted);
    return match ? { character: match } : { missing: true };
  }
  const name = normalizeCharacterName(typed);
  const matches = characters.filter((c) => c.name === name);
  if (matches.length === 1) return { character: matches[0]! };
  if (matches.length > 1) return { ambiguous: matches };
  return { missing: true };
}

/**
 * One of the member's characters by what they typed: its id, `Name-Realm`, `name` with an
 * optional `realm`, or plain name when unique (any capitalization). Undefined when missing or
 * ambiguous across realms.
 */
export function findCharacter(
  characters: Character[],
  typed: string,
  realm?: string,
): Character | undefined {
  const resolved = resolveCharacter(characters, typed, realm);
  return 'character' in resolved ? resolved.character : undefined;
}

const notYours = (typed: string, realm?: string) => {
  const target = realm?.trim()
    ? `${typed.slice(0, 40)}-${realm.trim().slice(0, 40)}`
    : typed.slice(0, 40);
  return ephemeral(
    `You have no character called **${target}**. See yours with \`/${slashCommand()} character list\`.`,
  );
};

const ambiguousCharacter = (matches: Character[]) =>
  ephemeral(
    `You have more than one character with that name (${matches.map(characterDisplayName).join(', ')}). Pick one from the suggestions or add \`realm:\`.`,
  );

async function add(ports: CharacterPorts, caller: Caller, interaction: Interaction) {
  const o = commandOptions(interaction);
  const also = parseAlsoRoles(o.also, o.class);
  if (also && 'unknown' in also) {
    return ephemeral(
      `**${also.unknown.join(', ').slice(0, 60)}** isn't a role. \`also\` takes tank, healer, melee, or ranged.`,
    );
  }
  const realm = typeof o.realm === 'string' ? o.realm.trim() : '';
  const result = await ports.run(caller, 'character-add', {
    name: o.name,
    class: o.class,
    spec: typeof o.spec === 'string' ? o.spec.trim().toLowerCase() : o.spec,
    ...(realm ? { realm } : {}),
    ...(isRole(String(o.role)) ? { role: o.role } : {}),
    ...(also ? { alsoRoles: also.alsoRoles } : {}),
    ...(o.main === true ? { isMain: true } : {}),
  });
  if (!result.success) return ephemeral(failure(result));
  const c = result.data as Character;
  return ephemeral(
    `Added **${characterDisplayName(c)}** (${playing(c)})${c.isMain ? ' as your main' : ''}. It shows in the signup picker now.`,
  );
}

async function list(ports: CharacterPorts, caller: Caller) {
  const mine = await myCharacters(ports, caller);
  if ('refusal' in mine) return mine.refusal;
  if (mine.characters.length === 0) {
    return ephemeral(`No characters yet. Add one with \`/${slashCommand()} character add\`.`);
  }
  return ephemeral(
    [
      'Your characters (your main is who signups use unless you pick another):',
      ...mine.characters.map((c) => `- ${line(c)}`),
    ].join('\n'),
  );
}

async function makeMain(ports: CharacterPorts, caller: Caller, typed: string, realm?: string) {
  const mine = await myCharacters(ports, caller);
  if ('refusal' in mine) return mine.refusal;
  const resolved = resolveCharacter(mine.characters, typed, realm);
  if ('ambiguous' in resolved) return ambiguousCharacter(resolved.ambiguous);
  if ('missing' in resolved) return notYours(typed, realm);
  const c = resolved.character;
  const label = characterDisplayName(c);
  if (c.isMain) return ephemeral(`**${label}** is already your main.`);
  const result = await ports.run(caller, 'character-update', { characterId: c.id, isMain: true });
  if (!result.success) return ephemeral(failure(result));
  return ephemeral(`**${label}** is your main now. Signups use it unless you pick another.`);
}

/** Step one of removing: the registry's preview, shown with a Confirm button. */
async function removePreview(ports: CharacterPorts, caller: Caller, typed: string, realm?: string) {
  const mine = await myCharacters(ports, caller);
  if ('refusal' in mine) return mine.refusal;
  const resolved = resolveCharacter(mine.characters, typed, realm);
  if ('ambiguous' in resolved) return ambiguousCharacter(resolved.ambiguous);
  if ('missing' in resolved) return notYours(typed, realm);
  const c = resolved.character;
  const label = characterDisplayName(c);
  const preview = await ports.run(caller, 'character-remove', { characterId: c.id });
  if (!preview.success) return ephemeral(failure(preview));
  return reply(
    {
      content: `Remove **${label}** (${playing(c)})? Its past signups stay; this can't be undone.`,
      components: [
        actionRow(
          button(`${REMOVE_PREFIX}:${c.id}`, `Remove ${label}`.slice(0, 80), ButtonStyle.DANGER),
        ),
      ],
    },
    { ephemeral: true },
  );
}

/** Step two: the member clicked Confirm, so take a fresh preview and confirm it right away. */
async function removeConfirm(ports: CharacterPorts, caller: Caller, characterId: string) {
  const input = { characterId };
  const preview = await ports.run(caller, 'character-remove', input);
  if (!preview.success) return updateMessage({ content: failure(preview), components: [] });
  const token = (preview.data as { confirmToken?: string }).confirmToken;
  const result = await ports.run(caller, 'character-remove', input, token);
  if (!result.success) return updateMessage({ content: failure(result), components: [] });
  const { removed } = result.data as { removed: Character };
  return updateMessage({
    content: `Removed **${characterDisplayName(removed)}**.`,
    components: [],
  });
}

export async function handleCharacterInteraction(
  interaction: Interaction,
  ports: CharacterPorts,
): Promise<InteractionResponse | null> {
  if (
    !isCharacterInteraction(interaction) ||
    interaction.type === InteractionType.APPLICATION_COMMAND_AUTOCOMPLETE
  ) {
    return null;
  }
  const who = await discordCaller(interaction, ports, 'characters');
  if ('refusal' in who) return who.refusal;
  const { caller } = who;

  const target = removeTarget(interaction);
  if (target) return removeConfirm(ports, caller, target);

  const [, sub] = subcommandPath(interaction);
  const options = commandOptions(interaction);
  const typed = String(options.name ?? '').trim();
  const realm = typeof options.realm === 'string' ? options.realm.trim() : undefined;
  switch (sub) {
    case 'add':
      return add(ports, caller, interaction);
    case 'list':
      return list(ports, caller);
    case 'main':
      return makeMain(ports, caller, typed, realm);
    case 'remove':
      return removePreview(ports, caller, typed, realm);
    default:
      return null;
  }
}

/** The specs to suggest: the chosen class's, or every class's when none is chosen yet. */
function specChoices(wowClass: string | undefined, typed: string): AutocompleteChoice[] {
  const q = typed.trim().toLowerCase();
  const classes = isClass(wowClass) ? [wowClass] : flavorClasses();
  const seen = new Set<string>();
  const choices: AutocompleteChoice[] = [];
  for (const c of classes) {
    for (const [spec, role] of Object.entries(classSpecs(c, gameFlavor()))) {
      if (seen.has(spec) || (q && !spec.includes(q) && !specName(spec).toLowerCase().includes(q))) {
        continue;
      }
      seen.add(spec);
      const of = isClass(wowClass) ? '' : ` ${classLabel(c)}`;
      choices.push({ name: `${specName(spec)}${of} (${ROLE_WORDS[role]})`, value: spec });
    }
  }
  return choices;
}

/**
 * Suggestions for `/vintage character` as the member types: specs filtered by the class chosen so
 * far, and the member's own characters for `name`. Anything unexpected (another server, someone
 * Random doesn't know, another option) gets no suggestions; the command checks the value anyway.
 */
export async function handleCharacterAutocomplete(
  interaction: Interaction,
  ports: AutocompletePorts,
): Promise<InteractionResponse | null> {
  if (
    interaction.type !== InteractionType.APPLICATION_COMMAND_AUTOCOMPLETE ||
    !isCharacterInteraction(interaction)
  ) {
    return null;
  }
  const none = autocompleteResult([]);
  if (!ports.discordGuildId || interaction.guild_id !== ports.discordGuildId) return none;
  const focused = focusedOption(interaction);
  if (!focused) return none;
  if (focused.name === 'spec') {
    const chosen = commandOptions(interaction).class;
    return autocompleteResult(
      specChoices(typeof chosen === 'string' ? chosen : undefined, focused.value),
    );
  }
  if (focused.name !== 'name') return none;
  const user = interactionUser(interaction);
  const member: Member | null = user ? await ports.memberByDiscordId(user.id) : null;
  if (!member) return none;
  const q = focused.value.trim().toLowerCase();
  const mine = (await ports.characters(member.id)).filter((c) => {
    if (!q) return true;
    const display = characterDisplayName(c).toLowerCase();
    return (
      c.name.toLowerCase().includes(q) ||
      display.includes(q) ||
      (c.realm ? c.realm.toLowerCase().includes(q) : false)
    );
  });
  const labelCounts = new Map<string, number>();
  for (const c of mine) {
    const display = characterDisplayName(c);
    labelCounts.set(display, (labelCounts.get(display) ?? 0) + 1);
  }
  return autocompleteResult(
    mine.map((c) => {
      const display = characterDisplayName(c);
      return {
        name: `${display} · ${playing(c)}${c.isMain ? ' · main' : ''}`.slice(0, 100),
        value: (labelCounts.get(display) ?? 0) > 1 ? c.id : display,
      };
    }),
  );
}

// The New character form (opened from the signup picker and Switch character). Discord modals
// hold select menus inside labels, so it asks for the name, then class, spec and role from lists.
// A modal can't change one list when another is picked, so the spec list has every spec once
// (25: Discord's most), each saying which classes have it, and character-add refuses a spec of
// the wrong class.

/** One option per spec name across the classes, with the classes that have it. */
function allSpecOptions(): SelectOption[] {
  const byName = new Map<string, WowClass[]>();
  for (const c of flavorClasses()) {
    for (const spec of Object.keys(classSpecs(c, gameFlavor()))) {
      byName.set(spec, [...(byName.get(spec) ?? []), c]);
    }
  }
  return [...byName].map(([spec, classes]) => ({
    label: spec.endsWith('-tank') ? `${specName(spec)} (tank)` : specName(spec),
    value: spec,
    description: classes.map(classLabel).join(', ').slice(0, 100),
  }));
}

/** The spec list fits one select menu; if the class data ever outgrows it, ask for class only. */
const SPEC_SELECT_MAX = 25;

const classOptions = (): SelectOption[] =>
  flavorClasses().map((c) => ({ label: classLabel(c), value: c }));

const ROLE_OPTIONS: SelectOption[] = [
  { label: 'Guess from the spec', value: GUESS_ROLE, default: true },
  ...ROLES.map((r) => ({ label: titleCase(ROLE_WORDS[r]), value: r })),
];

const ALSO_ROLE_OPTIONS: SelectOption[] = ROLES.map((r) => ({
  label: titleCase(ROLE_WORDS[r]),
  value: r,
}));

/** What the note field says for a late or tentative answer. */
export interface NoteField {
  label: string;
  placeholder: string;
}

/**
 * The New character form. `note` adds the late/tentative reason field (one form, one step);
 * without `note`, the fifth modal slot asks for the other roles it can play.
 */
export function newCharacterForm(customId: string, title: string, note?: NoteField) {
  const specOptions = allSpecOptions();
  const showSpec = specOptions.length <= SPEC_SELECT_MAX;
  const showRealm = gameFlavor() === 'retail' && !showSpec;
  return modal(
    customId,
    title.slice(0, 45),
    label(
      'Character name',
      labelledTextInput('name', {
        required: true,
        max_length: 25,
        placeholder: gameFlavor() === 'retail' ? 'Thrall' : 'Aeryn',
      }),
    ),
    ...(showRealm
      ? [
          label(
            'Realm (optional)',
            labelledTextInput('realm', {
              required: false,
              max_length: 48,
              placeholder: 'Terenas',
            }),
            'Leave blank for the guild’s realm',
          ),
        ]
      : []),
    label('Class', stringSelect('class', classOptions(), { placeholder: 'Pick a class' })),
    ...(showSpec
      ? [
          label(
            'Spec',
            stringSelect('spec', specOptions, { placeholder: 'Pick a spec of that class' }),
            'Pick one of your class’s specs',
          ),
        ]
      : []),
    label(
      'Main role',
      stringSelect('role', ROLE_OPTIONS, { required: false }),
      'For a Fury warrior who tanks, say',
    ),
    ...(note
      ? [
          label(
            note.label,
            labelledTextInput('note', {
              style: TextInputStyle.SHORT,
              required: false,
              max_length: 200,
              placeholder: note.placeholder,
            }),
          ),
        ]
      : [
          label(
            'Other roles it can play (optional)',
            stringSelect('also', ALSO_ROLE_OPTIONS, {
              required: false,
              min_values: 0,
              max_values: ALSO_ROLE_OPTIONS.length,
            }),
            'Only roles its class can play count',
          ),
        ]),
  );
}

/**
 * What the New character form carried, as character-add's input, and the note: undefined when
 * the form had no note field, null when it was left empty.
 */
export function readNewCharacter(interaction: Interaction): {
  input: {
    name: string;
    class: string;
    spec: string;
    realm?: string;
    role?: Role;
    alsoRoles?: Role[];
  };
  note: string | null | undefined;
} {
  const text = modalValues(interaction);
  const picked = modalSelections(interaction);
  const wowClass = picked.class?.[0] ?? '';
  // Without a spec list the class's first spec stands in, and Change spec fixes it after.
  const firstSpec = isClass(wowClass) ? Object.keys(classSpecs(wowClass, gameFlavor()))[0]! : '';
  const role = picked.role?.[0];
  // The form can't narrow the list to the class picked beside it, so other roles drop here.
  const playable: readonly string[] = isClass(wowClass)
    ? classRoles(wowClass, gameFlavor())
    : ROLES;
  const alsoRoles = (picked.also ?? []).filter((r): r is Role => isRole(r) && playable.includes(r));
  const realm = text.realm?.trim();
  const note = text.note?.trim();
  return {
    input: {
      name: (text.name ?? '').trim(),
      class: wowClass,
      spec: picked.spec?.[0] ?? firstSpec,
      ...(realm ? { realm } : {}),
      ...(isRole(role) ? { role } : {}),
      ...(alsoRoles.length > 0 ? { alsoRoles } : {}),
    },
    note: note === undefined ? undefined : note || null,
  };
}
