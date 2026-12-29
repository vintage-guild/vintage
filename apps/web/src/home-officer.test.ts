import { expect, it, vi } from 'vitest';
import { setSession } from './session';

vi.mock('@vintage/features', () => ({ featureOn: (name: string) => name === 'polls' }));

it('registers the officer strip and enabled polls before the officer route resolves', async () => {
  setSession({ memberId: 'm1', displayName: 'Aeryn', tier: 'officer', rank: 'officer' });
  try {
    await import('./pages/home');
    expect(customElements.get('vintage-officer-strip')).toBeDefined();
    expect(customElements.get('vintage-poll-card')).toBeDefined();
  } finally {
    setSession(null);
  }
});
