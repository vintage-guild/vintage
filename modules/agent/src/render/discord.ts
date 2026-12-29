// The agent's replies in Discord (#18). Pure: a run view in, discord-kit MessageData out. Every
// reply is private to the member who asked (ephemeral). A change the agent prepared shows as one
// line with Confirm and Drop buttons; the click runs agent-confirm or agent-decline as the
// clicker, and only the member who asked can confirm.
import { actionRow, ButtonStyle, button, type MessageData, truncate } from '@vintage/discord-kit';
import type { CommandResult } from '@vintage/guild-kit';
import type { ConfirmationView, RunStatus } from '../contract';

const PREFIX = 'agent';
/** Discord allows five action rows; one per prepared change. */
export const MAX_CHANGES_SHOWN = 5;
const MAX_CONTENT = 2000;

export type AgentButton = 'ok' | 'no';

export const agentCustomId = (kind: AgentButton, confirmationId: string) =>
  `${PREFIX}:${kind}:${confirmationId}`;

export function parseAgentCustomId(
  customId: string,
): { kind: AgentButton; confirmationId: string } | null {
  const [prefix, kind, confirmationId] = customId.split(':');
  if (prefix !== PREFIX || (kind !== 'ok' && kind !== 'no') || !confirmationId) return null;
  return { kind, confirmationId };
}

export interface ReplyView {
  status: RunStatus;
  answer: string | null;
  error: string | null;
  confirmations: ConfirmationView[];
}

/** The deferred reply, edited once the run ends. */
export function renderAgentReply(view: ReplyView): MessageData {
  if (view.status === 'cancelled') {
    return {
      content: 'Stopped before it answered.',
      components: [],
      allowed_mentions: { parse: [] },
    };
  }
  if (view.status !== 'answered') {
    return {
      content: `I couldn't answer that. ${view.error ?? 'Please try again in a minute.'}`,
      components: [],
      allowed_mentions: { parse: [] },
    };
  }
  const shown = view.confirmations.slice(0, MAX_CHANGES_SHOWN);
  const lines = shown.map((c, i) => {
    const note = outcome(c);
    // Reserve space for all five outcomes, numbering, overflow notice and answer.
    return `**Change ${i + 1}:** ${truncate(c.summary, 320 - note.length)}${note}`;
  });
  if (view.confirmations.length > shown.length) {
    lines.push(
      `(${view.confirmations.length - shown.length} more; ask again with fewer changes at once.)`,
    );
  }
  const tail = lines.length ? `\n\n${lines.join('\n')}` : '';
  const answer = truncate(view.answer ?? '', MAX_CONTENT - tail.length);
  return {
    content: `${answer}${tail}`,
    components: shown.flatMap((c, i) =>
      c.status !== 'pending'
        ? []
        : [
            actionRow(
              button(agentCustomId('ok', c.id), `Confirm change ${i + 1}`, ButtonStyle.SUCCESS),
              button(agentCustomId('no', c.id), 'Drop', ButtonStyle.SECONDARY),
            ),
          ],
    ),
    allowed_mentions: { parse: [] },
  };
}

function outcome(change: ConfirmationView): string {
  switch (change.status) {
    case 'pending':
      return '';
    case 'done':
      return ' — Done.';
    case 'declined':
      return ' — Dropped.';
    case 'expired':
      return ' — Not done: expired. Ask again for a fresh change.';
    case 'failed': {
      const error = (change.result as CommandResult<unknown> | null)?.error;
      return truncate(
        ` — Not done: ${error?.message ?? 'the command failed'}.${error?.suggestion ? ` ${error.suggestion}` : ''}`,
        160,
      );
    }
  }
}
