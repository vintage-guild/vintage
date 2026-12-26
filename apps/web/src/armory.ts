// The characters page's armory reads: the member's links by character, and whether a fetch is
// still in flight (the page polls until it lands, since the fetch runs after the command). Also
// the member's own Battle.net sign-in (armory-battlenet-get): no polling, since connecting it
// always comes back through a full page load, not a fetch landing seconds later.
import type { ArmoryEntry } from '@vintage/armory/contract';
import { getCommandClient } from '@vintage/ui-kit/client';
import type { ArmoryCardEntry } from '@vintage/ui-kit/elements/armory-card';
import type { BattleNetConnectLink } from '@vintage/ui-kit/elements/battlenet-connect';

/** Polls after a link or refresh: every 3 s, at most this many times (about half a minute). */
export const ARMORY_POLL_MS = 3000;
export const ARMORY_POLL_TRIES = 10;

export type ArmoryRead =
  | { ok: true; byCharacter: Record<string, ArmoryCardEntry> }
  | { ok: false; message: string };

/** Your armory links (`armory-list`), keyed by character id. */
export async function readArmory(): Promise<ArmoryRead> {
  try {
    const result = await getCommandClient().read<ArmoryEntry[]>('armory-list', {});
    if (!result.success || !result.data) {
      return {
        ok: false,
        message: result.success ? 'No armory data' : result.error?.message || 'Could not read',
      };
    }
    return {
      ok: true,
      byCharacter: Object.fromEntries(result.data.map((e) => [e.characterId, e])),
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error && err.message ? err.message : 'Could not read',
    };
  }
}

/**
 * A link waiting on the armory: never checked, or asked again since the last check. Not one saved
 * after its last request (relinked within the cooldown): no fetch was started for it.
 */
export const inFlight = (
  e: Pick<ArmoryCardEntry, 'status' | 'requestedAt' | 'checkedAt' | 'linkedAt'>,
) =>
  (e.linkedAt ?? 0) <= e.requestedAt &&
  (e.status === 'pending' || e.checkedAt === null || e.requestedAt > e.checkedAt);

export type BattleNetRead =
  | { ok: true; link: BattleNetConnectLink | null }
  | { ok: false; message: string };

/** A claim id from the callback's redirect (`?bnet=<claimId>`), as the server accepts it. */
export const CLAIM_ID = /^[A-Za-z0-9_-]{16,64}$/;

/**
 * Finish a Battle.net sign-in from `?bnet=<claimId>` (`armory-battlenet-claim`): the server only
 * saves it for the member who started it (#454). Answers the message to show.
 */
export async function claimBattleNet(
  claimId: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const result = await getCommandClient().run('armory-battlenet-claim', { claimId });
  if (result.success) return { ok: true };
  return { ok: false, message: result.error?.message ?? 'Battle.net sign-in didn’t go through' };
}

/** Your Battle.net sign-in (`armory-battlenet-get`), null until you connect one. */
export async function readBattleNet(): Promise<BattleNetRead> {
  const result = await getCommandClient().read<{ link: BattleNetConnectLink | null }>(
    'armory-battlenet-get',
    {},
  );
  if (!result.success || !result.data) {
    return {
      ok: false,
      message: result.success ? 'No Battle.net data' : (result.error?.message ?? 'Could not read'),
    };
  }
  return { ok: true, link: result.data.link };
}
