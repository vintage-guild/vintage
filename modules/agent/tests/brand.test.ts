// Guild identity from config (second-guild plan A1): the agent's instructions and the router's
// replies name the deployment's bot, guild, and slash command; Vintage's by default.
import { createFakeDecisions } from '@vintage/decisions/testing';
import { brandFromEnv } from '@vintage/guild-kit';
import { describe, expect, it } from 'vitest';
import { ASK_INSTRUCTIONS, askInstructions } from '../src/domain/instructions';
import { routeQuestion } from '../src/domain/router';

const MWM = brandFromEnv({
  VINTAGE_GUILD_NAME: 'Mistakes Were Made',
  VINTAGE_BOT_NAME: 'Patch',
  VINTAGE_SLASH_COMMAND: 'mwm',
});

describe('the agent for a brand', () => {
  it('keeps Vintage’s instructions by default', () => {
    expect(ASK_INSTRUCTIONS.split('\n')[0]).toBe(
      "You are Random, the Vintage guild's assistant on WoW: Forever.",
    );
    expect(ASK_INSTRUCTIONS).toContain('For how to use Random itself (which /vintage command');
  });

  it('introduces itself by the deployment’s names', () => {
    const text = askInstructions(MWM);
    expect(text.split('\n')[0]).toBe(
      "You are Patch, the Mistakes Were Made guild's assistant on WoW: Forever.",
    );
    expect(text).toContain('For how to use Patch itself (which /mwm command');
    expect(text).not.toMatch(/Random|Vintage|\/vintage/);
  });

  it('turns off-topic questions away in the guild’s name', async () => {
    const decisions = createFakeDecisions({ route: { choice: 'off-topic' } });
    const reply = (await routeQuestion(decisions, 'best pizza?', 'raider', 'k', MWM)).reply;
    expect(reply).toMatch(/^I can only help with Mistakes Were Made guild things/);
  });
});
