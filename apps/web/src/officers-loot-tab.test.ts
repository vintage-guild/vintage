// Loot has one page, `/loot`. The officers' Events section links to it beside its tabs.
import { Updates } from '@lushly-dev/fast-element';
import { type CommandClient, setCommandClient } from '@vintage/ui-kit/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setSession } from './session';

await import('./pages/officers');

let restoreClient: CommandClient | undefined;
afterEach(() => {
  document.body.innerHTML = '';
  setSession(null);
  if (restoreClient) setCommandClient(restoreClient);
  restoreClient = undefined;
  history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
});

describe('Loot in the officers’ Events section', () => {
  it.each(['leader', 'officer'] as const)('links a %s to /loot', async (tier) => {
    vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({}) }));
    restoreClient = setCommandClient({
      read: async () => ({ success: false, error: { code: 'STUB', message: 'stub' } }),
      run: async () => ({ success: false, error: { code: 'STUB', message: 'stub' } }),
    });
    setSession({ memberId: 'm1', displayName: 'Officer', tier, rank: 'officer' });
    history.replaceState(null, '', '/officers/events?tab=progress');

    const page = document.createElement('vintage-officers-page');
    document.body.append(page);
    await Updates.next();

    const tabs = [...page.shadowRoot!.querySelectorAll('.tabs .tab')];
    expect(tabs.map((tab) => tab.textContent?.trim())).toEqual([
      'Tonight',
      'Calendar',
      'Progress',
      'Loot',
    ]);
    expect(tabs.at(-1)?.getAttribute('href')).toBe('/loot');
  });
});
