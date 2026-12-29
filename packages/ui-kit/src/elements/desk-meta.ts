import { formatZoned } from '../zoned';

export function deskMetaLine(
  record: { updatedAt: number | null } | null,
  error: string,
  timeZone: string,
  loading: string,
  unsaved: string,
): string {
  if (!record) return error ? '' : loading;
  if (record.updatedAt == null) return unsaved;
  const when = formatZoned(record.updatedAt, timeZone, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
  return `Last saved ${when}.`;
}
