// Check deadlines every five minutes. Once an hour also reconcile all open Discord posts.
import { v } from 'convex/values';
import { runPollSweepWithAlerts } from '../src/ops-alerts';
import { internal } from './_generated/api';
import { internalAction, internalMutation } from './_generated/server';
import { GUILD_ID, type PollSweepResult, runSystemCommand } from './commands';
import { reportCronFailure } from './opsAlerts';
import { pollsStore } from './stores';

export const runSweep = internalMutation({
  args: { full: v.optional(v.boolean()) },
  handler: async (ctx, { full }) => {
    const result = await runSystemCommand(ctx, 'poll-sweep', {});
    if (!result.success) throw new Error(`poll-sweep failed: ${result.error?.message}`);
    const changes = result.data as PollSweepResult;
    if (full) {
      // The command already queued newly opened posts, along with closed ones.
      const opened = new Set(changes.opened);
      const surveysOpened = new Set(changes.surveysOpened);
      const store = pollsStore(ctx);
      const [open, openSurveys] = await Promise.all([
        store.listPolls(GUILD_ID, { statuses: ['open'] }),
        store.listSurveys(GUILD_ID, { statuses: ['open'] }),
      ]);
      for (const { id: pollId } of open) {
        if (!opened.has(pollId))
          await ctx.scheduler.runAfter(0, internal.pollPosts.refresh, { pollId });
      }
      for (const { id: surveyId } of openSurveys) {
        if (!surveysOpened.has(surveyId))
          await ctx.scheduler.runAfter(0, internal.pollPosts.refreshSurvey, { surveyId });
      }
    }
    return changes;
  },
});

export const sweep = internalAction({
  args: { full: v.optional(v.boolean()) },
  handler: async (
    ctx,
    args,
  ): Promise<{ opened: string[]; closed: string[] } | { failed: string }> =>
    runPollSweepWithAlerts(
      () => ctx.runMutation(internal.polls.runSweep, args),
      (alert, at) => reportCronFailure(ctx, alert, at),
    ),
});
