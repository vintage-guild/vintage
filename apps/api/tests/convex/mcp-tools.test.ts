import * as kit from '@vintage/guild-kit';
import { afterEach, expect, it, vi } from 'vitest';
import { registry } from '../../convex/commands';
import { mcpCaller } from '../../src/mcp-caller';
import { createConvexBackend } from './harness';

vi.mock('../../src/mcp-caller', async (load) => ({
  ...(await load<typeof import('../../src/mcp-caller')>()),
  mcpCaller: vi.fn(),
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it('shares manifests by tier while resolving each token and returning the current caller', async () => {
  vi.stubEnv('VINTAGE_CONFIRM_SECRET', 'test-confirm');
  vi.stubEnv('VINTAGE_GATEWAY_SECRET', 'test-gateway');
  const t = await createConvexBackend();
  const discover = async (token: string) =>
    t.fetch('/gateway/mcp/tools', {
      method: 'POST',
      headers: { authorization: 'Bearer test-gateway', 'content-type': 'application/json' },
      body: JSON.stringify({ token }),
    });
  const officer = { surface: 'mcp', guildId: 'g', tier: 'officer', memberId: 'one' } as const;
  const guest = kit.publicCaller('g', 'mcp');
  const reg = registry();
  const officerTools = kit.toManifest(reg.visibleTo(officer)).commands;
  const publicTools = kit.toManifest(reg.visibleTo(guest)).commands;
  const build = vi.spyOn(kit, 'toManifest');
  vi.mocked(mcpCaller)
    .mockResolvedValueOnce({ caller: officer })
    .mockResolvedValueOnce({ caller: { ...officer, memberId: 'two' } })
    .mockResolvedValueOnce({ caller: guest })
    .mockResolvedValueOnce({ refused: 'unknown' });

  expect(await (await discover('a')).json()).toEqual({
    caller: { surface: 'mcp', tier: 'officer', memberId: 'one' },
    tools: officerTools,
  });
  expect(await (await discover('b')).json()).toEqual({
    caller: { surface: 'mcp', tier: 'officer', memberId: 'two' },
    tools: officerTools,
  });
  expect(build).toHaveBeenCalledTimes(1);
  expect(await (await discover('a')).json()).toEqual({
    caller: { surface: 'mcp', tier: 'public' },
    tools: publicTools,
  });
  expect((await discover('a')).status).toBe(401);
  expect(build).toHaveBeenCalledTimes(2);
  expect(vi.mocked(mcpCaller).mock.calls.map(([, token]) => token)).toEqual(['a', 'b', 'a', 'a']);
});
