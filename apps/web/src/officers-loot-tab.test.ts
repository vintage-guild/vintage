// Officers' Loot tab lazy-loads `../gear/loot-desk` (so `@vintage/loot-table` stays off the
// other officer tabs) and registers `vintage-loot-desk` when the Loot tab opens.
import { Updates } from '@lushly-dev/fast-element';
import { type CommandClient, setCommandClient } from '@vintage/ui-kit/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setSession } from './session';

let restoreClient: CommandClient | undefined;
afterEach(() => {
  document.body.innerHTML = '';
  setSession(null);
  if (restoreClient) setCommandClient(restoreClient);
  restoreClient = undefined;
  history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
});

describe('officers Loot tab lazy registration', () => {
  it('waits until the Loot tab opens before registering vintage-loot-desk', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({}) }));
    await import('./pages/officers');

    restoreClient = setCommandClient({
      read: async () => ({ success: false, error: { code: 'STUB', message: 'stub' } }),
      run: async () => ({ success: false, error: { code: 'STUB', message: 'stub' } }),
    });
    setSession({ memberId: 'm1', displayName: 'Officer', tier: 'officer', rank: 'officer' });
    history.replaceState(null, '', '/officers/events?tab=progress');

    const page = document.createElement('vintage-officers-page') as HTMLElement & {
      select(id: string): void;
    };
    document.body.append(page);
    await Updates.next();
    await vi.dynamicImportSettled();

    // Mounting a non-Loot officer tab must not eagerly load or register the Loot desk.
    expect(customElements.get('vintage-loot-desk')).toBeUndefined();

    // Switching to the Loot tab triggers the dynamic import and registers the element.
    page.select('loot');
    await vi.dynamicImportSettled();
    for (let i = 0; i < 40 && !customElements.get('vintage-loot-desk'); i++) {
      await Updates.next();
      await new Promise((r) => setTimeout(r, 10));
    }

    expect(customElements.get('vintage-loot-desk')).toBeDefined();
    await Updates.next();
    expect(page.shadowRoot?.querySelector('vintage-loot-desk')).toBeTruthy();
  });
});
