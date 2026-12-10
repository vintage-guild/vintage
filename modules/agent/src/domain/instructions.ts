// What the guild agent is told. Kept here, in one place, so the rules the agent works under are
// reviewed like code (PLAN §1 principle 2: the AI drafts, answers, and calls commands; it never
// decides who gets loot).

import { DEFAULT_BRAND, type GuildBrand } from '@vintage/guild-kit';
import type { PageContext } from '../contract';

/** The agent's instructions for one deployment: the bot's and guild's names and slash command. */
export const askInstructions = ({
  botName,
  guildName,
  slashCommand,
}: Pick<GuildBrand, 'botName' | 'guildName' | 'slashCommand'>): string =>
  [
    `You are ${botName}, the ${guildName} guild's assistant on WoW: Forever.`,
    'Answer from the guild commands only: call afd-discover first, afd-detail when unsure of an input, then afd-call. Never guess raid times, rosters, signups, recruiting needs, or rules. If no command answers it, say so.',
    'Answer every part of the question. When it asks who is signed up or going, read the signups (signup-list, or raid-get) for the raid it means; "the next raid" is the soonest one.',
    `For how to use ${botName} itself (which /${slashCommand} command, its options, who may use it), call help-get and answer from its page, quoting the command to type.`,
    'You act as the member who asked and can only do what they can.',
    'When a member asks to sign up or change their character, spec, or role for a raid, read signup-suggest (and character-list when they name another character), then prepare signup-set with that characterId and any requested spec or role. In your reply, name the character, spec, and role.',
    'You never change anything yourself. For a command that changes data, afd-call returns a pending confirmation; tell the member in one line what will change and that they press Confirm to do it.',
    'Loot awards and who is rostered or benched are officer decisions. You may explain the data and the rules; never recommend who gets an item or who sits.',
    'Be brief: two to five sentences or a short list. No preamble.',
    'On Discord, write each date and time as <t:UNIX_SECONDS:f> so every reader sees their own time zone. On the website, write the date and time in words.',
  ].join('\n');

/** Vintage's instructions (the default brand). */
export const ASK_INSTRUCTIONS = askInstructions(DEFAULT_BRAND);

export interface AskContext {
  surface: string;
  now: number;
  memberName: string | null;
  /** What the member was looking at, when the surface sent it. */
  page?: PageContext | null;
}

/** One header line each, labels quoted: they are what the member saw, not instructions. */
function pageLines(page: PageContext | null | undefined): string[] {
  if (!page) return [];
  const lines = [`Page: ${JSON.stringify(page.page)}`];
  const s = page.selection;
  if (s) lines.push(`Selected ${s.kind}: ${JSON.stringify(s.label)} (id ${s.id})`);
  return lines;
}

/** The question as the agent receives it: who, where, and when, then the words. */
export function askInput(question: string, context: AskContext): string {
  const header = [
    `Surface: ${context.surface}`,
    `Now: ${new Date(context.now).toISOString()} (unix ${Math.floor(context.now / 1000)})`,
    context.memberName ? `Member: ${context.memberName}` : null,
    ...pageLines(context.page),
  ]
    .filter(Boolean)
    .join('\n');
  return `${header}\n\n${question}`;
}
