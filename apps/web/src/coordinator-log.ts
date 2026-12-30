import { type CoordinatorAction, LOG_BATCH_SIZE } from '@vintage/coordinator/contract';
import { getCommandClient } from '@vintage/ui-kit/client';

/** Keep each raid's rows together so both pages can join them in calendar order. */
export async function readCoordinatorLog(eventIds: string[], limit: number) {
  const client = getCommandClient();
  const logs = new Map<string, CoordinatorAction[]>();
  for (let start = 0; start < eventIds.length; start += LOG_BATCH_SIZE) {
    const result = await client.read<CoordinatorAction[]>('coordinator-log', {
      eventIds: eventIds.slice(start, start + LOG_BATCH_SIZE),
      limit,
    });
    if (!result.success) continue;
    for (const action of result.data ?? []) {
      const rows = logs.get(action.eventId);
      if (rows) rows.push(action);
      else logs.set(action.eventId, [action]);
    }
  }
  return logs;
}
