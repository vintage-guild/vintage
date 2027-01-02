import type { LogReport } from '../contract';

/** A report read again without its totals keeps the ones it had, unless it has grown since. */
export const keepTotals = <T extends Pick<LogReport, 'endAt' | 'totals'>>(
  report: T,
  before: Pick<T, 'endAt' | 'totals'> | undefined,
): T =>
  report.totals || !before?.totals || before.endAt !== report.endAt
    ? report
    : { ...report, totals: before.totals };
