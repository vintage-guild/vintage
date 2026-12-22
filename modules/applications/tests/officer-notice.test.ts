import { describe, expect, it } from 'vitest';
import type { Application } from '../src/contract';
import { renderOfficerNotice } from '../src/render/discord';

const application = {
  id: 'app-1',
  discordId: 'd-kol',
  applicantName: 'Kol',
  characterName: 'Kolmar',
  wowClass: 'shaman',
  spec: 'restoration',
  role: 'flex-raider',
  status: 'new',
} as unknown as Application;

describe('renderOfficerNotice', () => {
  it('names the applicant, character, class, spec and role, and points at the recruitment channel', () => {
    const message = renderOfficerNotice(application, 'ch-recruit');
    expect(message.content).toContain('New Flex raider application');
    expect(message.content).toContain('Kolmar');
    expect(message.content).toContain('<@d-kol>');
    expect(message.content).toContain('<#ch-recruit>');
  });

  it('never pings anyone', () => {
    const message = renderOfficerNotice(application, 'ch-recruit');
    expect(message.allowed_mentions).toEqual({ parse: [] });
  });

  it('says where to review when no recruitment channel is set', () => {
    const message = renderOfficerNotice(application, null);
    expect(message.content).toContain('application-list');
    expect(message.content).not.toContain('<#');
  });
  it('links the review on the site when the site URL is known', () => {
    const message = renderOfficerNotice(application, 'ch-recruit', 'https://vintage.example/');
    expect(message.content).toContain('https://vintage.example/officers?tab=applications');
    expect(message.content).not.toContain('<#');
  });
});
