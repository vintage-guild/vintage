// `/vintage recipe-finder` Discord flow and comma-aware autocomplete (#491). Pure over ports so
// Convex (convex/discord.ts) and unit tests run the exact same lookup, formatting, autocomplete,
// and permission checks. Unlike most lookups here, replies for guild members are public channel
// messages (not ephemeral) so channel readers see the makers and discover the command.
import { professionRecipeNames, resolveProfession, suggestRecipes } from '@vintage/armory/commands';
import type {
  ProfessionCatalog,
  RecipeFinderMatch,
  RecipeFinderResult,
  RecipeMaker,
  RosterRecipes,
} from '@vintage/armory/contract';
import {
  autocompleteResult,
  focusedOption,
  type Interaction,
  type InteractionResponse,
  InteractionType,
  interactionUser,
  reply,
  subcommandPath,
} from '@vintage/discord-kit';
import { type Caller, type CommandResult, tierAllows } from '@vintage/guild-kit';
import {
  commandOptions,
  discordCaller,
  ephemeral,
  failureText,
  type MemberPorts,
  slashCommand,
} from './discord-common';
import { gameFlavor } from './game-flavor';

export const RECIPE_FINDER_SUBCOMMAND = 'recipe-finder';

/** Discord's hard limit on message content length. */
export const MAX_RECIPE_MESSAGE_CHARS = 2000;
/** Discord's hard limit on user ids in `allowed_mentions.users`. */
const MAX_ALLOWED_MENTION_USERS = 100;

const NEEDS_MEMBER =
  'Recipe finder needs the Member rank or higher in this server. Ask an officer if that seems wrong.';

export interface RecipeFinderPorts extends MemberPorts {
  run(caller: Caller, name: string, input: unknown): Promise<CommandResult<unknown>>;
}

export interface RecipeFinderAutocompletePorts extends MemberPorts {
  /** Guild-scoped profession catalog rows. */
  catalog(): Promise<ProfessionCatalog[]>;
  /** Guild-scoped roster known recipes (fallback for recipes not yet in the catalog). */
  rosterRecipes(): Promise<RosterRecipes[]>;
}

/** Strip markdown-breaking backticks and newlines from untrusted user text. */
const safeInline = (text: string) =>
  text
    .replace(/[`\r\n]/g, '')
    .trim()
    .slice(0, 80) || '?';

const usageHint = () =>
  `Tip: use \`/${slashCommand()} recipe-finder\`, choose a profession, then type recipe names separated by commas.`;

/** Is this `/vintage recipe-finder` or its autocomplete? */
export function isRecipeFinderInteraction(interaction: Interaction): boolean {
  if (
    interaction.type !== InteractionType.APPLICATION_COMMAND &&
    interaction.type !== InteractionType.APPLICATION_COMMAND_AUTOCOMPLETE
  ) {
    return false;
  }
  return (
    interaction.data?.name === slashCommand() &&
    subcommandPath(interaction)[0] === RECIPE_FINDER_SUBCOMMAND
  );
}

function formatMakerLine(maker: RecipeMaker): string {
  if (maker.discordId) return `<@${maker.discordId}> · ${maker.profession}`;
  const character = maker.characters[0] ?? 'Unknown crafter';
  return `${character} · ${maker.profession}`;
}

function formatRecipeSection(match: RecipeFinderMatch, maxMakers?: number): string {
  if (match.makers.length === 0) {
    return `**${match.name}**\nNo known makers yet.`;
  }
  const shown = maxMakers === undefined ? match.makers : match.makers.slice(0, maxMakers);
  const rest = match.makers.length - shown.length;
  const lines = shown.map(formatMakerLine);
  if (rest > 0) lines.push(`… and ${rest} more`);
  return `**${match.name}**\n${lines.join('\n')}`;
}

function formatUnknownSection(profession: string, unknown: readonly string[]): string {
  const lines = unknown.map((u) => `• \`${safeInline(u)}\` — not found in ${profession} recipes.`);
  return `**Unknown recipes (${profession})**\n${lines.join('\n')}`;
}

function assembleBlocks(
  header: string,
  result: RecipeFinderResult,
  hint: string,
  maxMakers?: number,
): string {
  const blocks = [header];
  for (const recipe of result.recipes) {
    blocks.push(formatRecipeSection(recipe, maxMakers));
  }
  if (result.unknown.length > 0) {
    blocks.push(formatUnknownSection(result.profession, result.unknown));
  }
  blocks.push(hint);
  return blocks.join('\n\n');
}

function collectShownMakerIds(result: RecipeFinderResult, content: string): string[] {
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const recipe of result.recipes) {
    for (const maker of recipe.makers) {
      if (!maker.discordId || seen.has(maker.discordId)) continue;
      if (!content.includes(`<@${maker.discordId}>`)) continue;
      seen.add(maker.discordId);
      ids.push(maker.discordId);
      if (ids.length >= MAX_ALLOWED_MENTION_USERS) return ids;
    }
  }
  return ids;
}

/**
 * Format an `armory-recipe-find` result into a public Discord channel message within Discord's
 * 2,000-character limit, returning the exact verified maker user ids to allow in mentions.
 */
export function formatRecipeFinderMessage(
  result: RecipeFinderResult,
  invokerDiscordId?: string,
): { content: string; allowedUserIds: string[] } {
  const hint = usageHint();
  const headerLines = [`**Recipe makers · ${result.profession}**`];
  if (invokerDiscordId) headerLines.push(`Requested by <@${invokerDiscordId}>`);
  const header = headerLines.join('\n');

  if (result.recipes.length === 0) {
    const listed = result.unknown.map((u) => `\`${safeInline(u)}\``).join(', ');
    const note = result.hasCatalogData
      ? `Could not find ${listed} in ${result.profession} recipes. Choose from autocomplete suggestions or check the spelling.`
      : `Could not find ${listed} in ${result.profession} recipes. No ${result.profession} recipes are recorded yet.`;
    const body = `${header}\n\n${note}`;
    const footer = `\n\n${hint}`;
    const content =
      body.length + footer.length <= MAX_RECIPE_MESSAGE_CHARS
        ? `${body}${footer}`
        : `${body.slice(0, MAX_RECIPE_MESSAGE_CHARS - footer.length - 1).trimEnd()}…${footer}`;
    return { content, allowedUserIds: [] };
  }

  let content = assembleBlocks(header, result, hint);
  if (content.length > MAX_RECIPE_MESSAGE_CHARS) {
    for (const cap of [10, 5, 3, 2, 1]) {
      content = assembleBlocks(header, result, hint, cap);
      if (content.length <= MAX_RECIPE_MESSAGE_CHARS) break;
    }
  }
  if (content.length > MAX_RECIPE_MESSAGE_CHARS) {
    const suffix = `\n… (truncated)\n\n${hint}`;
    const withoutHint = content.slice(0, content.lastIndexOf(`\n\n${hint}`));
    const budget = Math.max(0, MAX_RECIPE_MESSAGE_CHARS - suffix.length);
    const sliced = withoutHint.slice(0, budget);
    const lastBreak = sliced.lastIndexOf('\n');
    const clean = lastBreak > 0 ? sliced.slice(0, lastBreak) : sliced;
    content = `${clean.trimEnd()}${suffix}`;
  }

  return { content, allowedUserIds: collectShownMakerIds(result, content) };
}

function publicCorrection(
  profession: string | undefined,
  invokerDiscordId: string | undefined,
  message: string,
): InteractionResponse {
  const hint = usageHint();
  const title = profession?.trim()
    ? `**Recipe makers · ${safeInline(profession)}**`
    : '**Recipe makers**';
  const header = invokerDiscordId ? `${title}\nRequested by <@${invokerDiscordId}>` : title;
  const full = `${header}\n\n${message}\n\n${hint}`;
  const content =
    full.length <= MAX_RECIPE_MESSAGE_CHARS
      ? full
      : `${header}\n\n${message.slice(0, Math.max(0, MAX_RECIPE_MESSAGE_CHARS - header.length - hint.length - 6)).trimEnd()}…\n\n${hint}`;
  return reply({ content, allowed_mentions: { parse: [] } });
}

/** Handles `/vintage recipe-finder`; returns null for everything else. */
export async function handleRecipeFinderInteraction(
  interaction: Interaction,
  ports: RecipeFinderPorts,
): Promise<InteractionResponse | null> {
  if (
    interaction.type !== InteractionType.APPLICATION_COMMAND ||
    !isRecipeFinderInteraction(interaction)
  ) {
    return null;
  }

  const resolved = await discordCaller(interaction, ports, 'recipe lookups');
  if ('refusal' in resolved) return resolved.refusal;

  const opts = commandOptions(interaction);
  const profession = typeof opts.profession === 'string' ? opts.profession : '';
  const recipes = typeof opts.recipes === 'string' ? opts.recipes : '';
  const invokerDiscordId = resolved.caller.discordId ?? interactionUser(interaction)?.id;

  const result = await ports.run(resolved.caller, 'armory-recipe-find', {
    profession,
    recipes,
  });

  if (!result.success) {
    if (result.error?.code === 'COMMAND_NOT_FOUND') {
      return ephemeral(NEEDS_MEMBER);
    }
    return publicCorrection(
      profession || undefined,
      invokerDiscordId,
      failureText(result, NEEDS_MEMBER, 'Could not search recipes.'),
    );
  }

  const formatted = formatRecipeFinderMessage(result.data as RecipeFinderResult, invokerDiscordId);
  return reply({
    content: formatted.content,
    allowed_mentions:
      formatted.allowedUserIds.length > 0
        ? { parse: [], users: formatted.allowedUserIds }
        : { parse: [] },
  });
}

/**
 * Profession-filtered, comma-aware autocomplete for `/vintage recipe-finder`.
 * Suggestions are scoped strictly to the configured guild and active members, and omit recipes
 * already selected in the field or exceeding Discord's 100-character choice value limit.
 */
export async function handleRecipeFinderAutocomplete(
  interaction: Interaction,
  ports: RecipeFinderAutocompletePorts,
): Promise<InteractionResponse | null> {
  if (
    interaction.type !== InteractionType.APPLICATION_COMMAND_AUTOCOMPLETE ||
    !isRecipeFinderInteraction(interaction)
  ) {
    return null;
  }

  const none = autocompleteResult([]);
  if (!ports.discordGuildId || interaction.guild_id !== ports.discordGuildId) return none;

  const focused = focusedOption(interaction);
  if (focused?.name !== 'recipes') return none;

  const user = interactionUser(interaction);
  const member = user ? await ports.memberByDiscordId(user.id) : null;
  if (!member || !tierAllows(member.tier, 'member')) return none;

  const chosen = commandOptions(interaction).profession;
  const profession = typeof chosen === 'string' ? resolveProfession(chosen, gameFlavor()) : null;
  if (!profession) return none;

  const [catalog, known] = await Promise.all([ports.catalog(), ports.rosterRecipes()]);
  const canonicalNames = professionRecipeNames(profession, catalog, known);
  return autocompleteResult(suggestRecipes(focused.value, canonicalNames));
}
