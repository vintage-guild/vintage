import { afterEach, describe, expect, it } from 'vitest';
import { brand, DEFAULT_BRAND, resetBrand, setBrand, slash } from './brand';
import type { VintageCoordinatorDesk } from './elements/coordinator-desk';
import type { VintageOfficerStrip } from './elements/officer-strip';
import { cleanup, mount, shadowText } from './test-helpers';
import './elements/coordinator-desk';
import './elements/officer-strip';

afterEach(() => {
  cleanup();
  resetBrand();
});

describe('brand', () => {
  it("is Vintage's identity until something sets it", () => {
    expect(brand()).toEqual({
      guildName: 'Vintage',
      botName: 'Random',
      assistantName: 'Vintage',
      slashCommand: 'vintage',
      siteUrl: 'https://vintageguild.gg',
      timeZone: 'America/Chicago',
    });
    expect(slash('poll create')).toBe('/vintage poll create');
  });

  it('takes a second guild’s identity, keeping defaults for blank fields', () => {
    setBrand({
      guildName: 'Mistakes Were Made',
      botName: 'Patch',
      assistantName: 'Patch',
      slashCommand: '/mwm',
      siteUrl: 'https://mwm.example/',
      // Blank: the default stays.
    });
    expect(brand()).toMatchObject({ slashCommand: 'mwm', siteUrl: 'https://mwm.example' });
    expect(slash()).toBe('/mwm');
    setBrand({ guildName: '  ', botName: 'Patch' });
    expect(brand()).toEqual({ ...DEFAULT_BRAND, botName: 'Patch' });
  });

  it('names the configured assistant in the elements', async () => {
    setBrand({ guildName: 'Mistakes Were Made', assistantName: 'Patch' });
    const strip = await mount<VintageOfficerStrip>(
      '<vintage-officer-strip state="running"></vintage-officer-strip>',
    );
    expect(shadowText(strip)).toContain('Patch running');
    expect(shadowText(strip)).not.toContain('Vintage');

    const desk = await mount<VintageCoordinatorDesk>(
      '<vintage-coordinator-desk></vintage-coordinator-desk>',
    );
    expect(desk.headline).toBe('Patch is running');
  });
});
