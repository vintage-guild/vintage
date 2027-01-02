import { logReportList, logReportRecord } from './reports';

export { createLogsApi, type LogsApi } from '../domain/client';
export { TOTALS_WINDOW_MS } from '../domain/totals';
export type { LogsDeps, LogsStore } from '../store';

/** Every logs command, registered by apps/api through guild-kit. */
export const logsCommands = [logReportList, logReportRecord] as const;
