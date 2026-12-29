// Guild identity from config (second-guild plan A1): refusals, Discord renders, and the onboarding
// DM name the deployment's guild and bot; Vintage's by default.
import { brandFromEnv, type CommandResult } from '@vintage/guild-kit';
import { fixedClock, makeCaller, testRegistry } from '@vintage/testing';
import { describe, expect, it } from 'vitest';
import { applicationsCommands } from '../src/commands';
import { DEFAULT_ONBOARDING, DEFAULT_QUESTIONS } from '../src/contract';
import {
  applyFullModal,
  applyModal,
  renderAcceptReply,
  renderOnboardingDm,
  renderRecruitingPost,
} from '../src/render/discord';
import type { ApplicationsDeps } from '../src/store';
import { createMemoryApplicationsDeps } from '../src/testing';

const MWM = brandFromEnv({
  VINTAGE_GUILD_NAME: 'Mistakes Were Made',
  VINTAGE_BOT_NAME: 'Patch',
  VINTAGE_SLASH_COMMAND: 'mwm',
});

const check = async (brand?: typeof MWM) => {
  const registry = testRegistry<ApplicationsDeps>([...applicationsCommands], fixedClock(0), brand);
  const result = (await registry.execute(
    { name: 'application-check', input: {}, caller: makeCaller('raider', { discordId: 'd1' }) },
    createMemoryApplicationsDeps().deps,
  )) as CommandResult<{ message: string }>;
  return result.data?.message;
};

describe('applications for a brand', () => {
  it('refuses in the guild’s own name', async () => {
    expect(await check()).toBe('You already raid with Vintage');
    expect(await check(MWM)).toBe('You already raid with Mistakes Were Made');
  });

  it('renders Discord messages with the guild’s and bot’s names', () => {
    expect(renderRecruitingPost('Hi', [], null).embeds?.[0]?.title).toBe('Vintage is recruiting');
    expect(renderRecruitingPost('Hi', [], null, MWM).embeds?.[0]?.title).toBe(
      'Mistakes Were Made is recruiting',
    );
    const modal = applyFullModal('raider', DEFAULT_QUESTIONS, MWM) as { data: { title: string } };
    expect(modal.data.title).toBe('Apply to raid with Mistakes Were Made');
    // Discord refuses a modal title over 45 characters, so a long name gets the short title.
    const long = { ...MWM, guildName: 'The Exceptionally Long Guild Name Society' };
    expect(
      (applyFullModal('raider', DEFAULT_QUESTIONS, long) as { data: { title: string } }).data.title,
    ).toBe('Apply to raid with us');
    const short = (brand: typeof MWM) =>
      applyModal(
        { wowClass: 'shaman', role: 'raider', characterName: 'Kol', spec: 'restoration' },
        DEFAULT_QUESTIONS,
        brand,
      ) as { data: { title: string } };
    expect(short(MWM).data.title).toBe('Apply to Mistakes Were Made');
    expect(short(long).data.title).toBe('Apply to raid');
    const accepted = renderAcceptReply(
      { characterName: 'Kol', discordId: 'd1' } as Parameters<typeof renderAcceptReply>[0],
      { roleId: 'r1' } as Parameters<typeof renderAcceptReply>[1],
      MWM,
    );
    expect(accepted.content).toContain('and Patch DMs them the onboarding note');
  });

  it('fills {guild} in the onboarding note, so the starter text reads as before for Vintage', () => {
    expect(renderOnboardingDm(DEFAULT_ONBOARDING, 'https://vintageguild.gg').content).toBe(
      "Welcome to Vintage! You're a recruit now: about two weeks of raiding with us before ranks. " +
        'Sign in at https://vintageguild.gg to add your characters and sign up for raids, and say hi in Discord.',
    );
    expect(renderOnboardingDm(DEFAULT_ONBOARDING, null, MWM).content).toMatch(
      /^Welcome to Mistakes Were Made! .* Sign in at the Mistakes Were Made website /,
    );
  });
});
