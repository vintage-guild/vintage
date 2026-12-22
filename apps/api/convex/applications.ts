// Applications outside the command's transaction (#134, #135): label a new application with the
// Decisions API and post it for officers; refresh the post when it changes; DM the officers'
// reply; onboard an accepted applicant once role sync has promoted them (src/onboarding.ts), with
// the onboarding DM. Each runs as a scheduled function from the module's ApplicationEffects port
// (stores.ts). The bot never sets roles: an officer gives the recruit role. Without
// DISCORD_BOT_TOKEN the Discord parts do nothing; without OPENAI_API_KEY it posts unlabeled.
//   npx convex run applications:afterSubmit '{"applicationId":"…"}'

import {
  labelApplication,
  renderApplicantDm,
  renderApplicationPost,
  renderOfficerNotice,
  renderOnboardingDm,
} from '@vintage/applications/commands';
import type { Application, ApplicationLabels } from '@vintage/applications/contract';
import { createDiscordRest, DiscordRestError, type MessageData } from '@vintage/discord-kit';
import { starterRecruiting } from '@vintage/site/contract';
import { v } from 'convex/values';
import { brand } from '../src/brand';
import { gameFlavor } from '../src/game-flavor';
import { onboardIfPromoted as onboardIfMember } from '../src/onboarding';
import { internal } from './_generated/api';
import { internalAction, internalMutation, internalQuery } from './_generated/server';
import { GUILD_ID, runSystemCommand } from './commands';
import { decisionsFor } from './decisions';
import { applicationsStore, coordinatorStore, identityStore, siteStore } from './stores';

function rest() {
  const token = process.env.DISCORD_BOT_TOKEN;
  return token ? createDiscordRest({ token }) : null;
}

const describe = (err: unknown) => (err instanceof Error ? err.message : String(err));

export const currentConfig = internalQuery({
  args: {},
  handler: (ctx) => applicationsStore(ctx).getConfig(GUILD_ID),
});

/**
 * The guild's rolling limit was reached (#145): one note in the recruitment channel, so officers
 * know applicants are being told to wait, and can raise the limit if it's real interest.
 */
export const limitAlert = internalAction({
  args: { retryAt: v.number() },
  handler: async (ctx, { retryAt }): Promise<string> => {
    const config = await ctx.runQuery(internal.applications.currentConfig, {});
    const discord = rest();
    if (!discord || !config.channelId) return 'no channel';
    await discord.createMessage(config.channelId, {
      content:
        `Applications are paused: ${config.limitCount} came in within ${config.limitWindowMinutes} minutes, the guild's limit. ` +
        `New ones open again <t:${Math.floor(retryAt / 1000)}:R>. If it's real interest, raise it with \`application-config-set limitCount\`.`,
      allowed_mentions: { parse: [] },
    });
    return 'alerted';
  },
});

export const load = internalQuery({
  args: { applicationId: v.string() },
  handler: async (ctx, { applicationId }) => {
    const store = applicationsStore(ctx);
    const application = await store.get(GUILD_ID, applicationId);
    if (!application) return null;
    const [config, recruiting, coordinator] = await Promise.all([
      store.getConfig(GUILD_ID),
      siteStore(ctx).getRecruiting(GUILD_ID),
      coordinatorStore(ctx).getConfig(GUILD_ID),
    ]);
    // Until an officer saves the band, the site shows the starter needs; label against the same.
    return {
      application,
      config,
      opsChannelId: coordinator.opsChannelId ?? null,
      needs: recruiting?.needs ?? starterRecruiting(gameFlavor()).needs,
    };
  },
});

const labelsArg = v.object({
  role: v.union(v.literal('raider'), v.literal('flex-raider'), v.literal('social'), v.null()),
  complete: v.union(v.boolean(), v.null()),
  fit: v.union(v.number(), v.null()),
  labeledAt: v.number(),
});

export const saveLabels = internalMutation({
  args: { applicationId: v.string(), labels: labelsArg },
  handler: (ctx, { applicationId, labels }) =>
    applicationsStore(ctx).update(GUILD_ID, applicationId, { labels }),
});

export const savePost = internalMutation({
  args: { applicationId: v.string(), channelId: v.string(), messageId: v.string() },
  handler: (ctx, { applicationId, channelId, messageId }) =>
    applicationsStore(ctx).update(GUILD_ID, applicationId, {
      postChannelId: channelId,
      postMessageId: messageId,
    }),
});

/**
 * Label, then post for officers, then tell the officers' ops channel (the coordinator's). Safe to
 * repeat: an application already posted is edited, and the ops heads-up goes out only with the
 * first post.
 */
export const afterSubmit = internalAction({
  args: { applicationId: v.string() },
  handler: async (ctx, { applicationId }): Promise<string> => {
    const loaded = await ctx.runQuery(internal.applications.load, { applicationId });
    if (!loaded) return 'missing';
    let application = loaded.application;
    if (!application.labels) {
      const labels: ApplicationLabels | null = await labelApplication(
        decisionsFor(ctx, 'application-triage'),
        application,
        loaded.needs,
        Date.now(),
      );
      if (labels) {
        application = await ctx.runMutation(internal.applications.saveLabels, {
          applicationId,
          labels,
        });
      }
    }
    const discord = rest();
    if (!discord) return application.labels ? 'labeled' : 'saved';
    const channelId = loaded.config.channelId;
    const firstPost = application.postMessageId === null;
    let outcome: string;
    if (!firstPost) outcome = await editPost(application);
    else if (channelId) {
      const sent = (await discord.createMessage(channelId, renderApplicationPost(application))) as {
        id: string;
      };
      await ctx.runMutation(internal.applications.savePost, {
        applicationId,
        channelId,
        messageId: sent.id,
      });
      outcome = 'posted';
    } else outcome = application.labels ? 'labeled' : 'saved';
    if (firstPost && loaded.opsChannelId) {
      await notifyOps(discord, loaded.opsChannelId, application, channelId);
    }
    return outcome;
  },
});

/** The officers' heads-up. A failure is logged and never fails the application's own post. */
async function notifyOps(
  discord: ReturnType<typeof createDiscordRest>,
  opsChannelId: string,
  application: Application,
  recruitChannelId: string | null,
) {
  try {
    const siteUrl = process.env.VINTAGE_SITE_URL ?? null;
    await discord.createMessage(
      opsChannelId,
      renderOfficerNotice(application, recruitChannelId, siteUrl),
    );
  } catch (err) {
    console.log(
      `application ${application.id}: could not notify the ops channel: ${describe(err)}`,
    );
  }
}

/** Edit an application's review post to show it as it is now. */
async function editPost(app: Application): Promise<string> {
  const discord = rest();
  if (!discord || !app.postChannelId || !app.postMessageId) return 'nothing to refresh';
  try {
    await discord.request('PATCH', `/channels/${app.postChannelId}/messages/${app.postMessageId}`, {
      body: renderApplicationPost(app),
    });
    return 'edited';
  } catch (err) {
    console.log(`application ${app.id}: could not edit the post: ${describe(err)}`);
    return 'failed';
  }
}

/** Re-render the review post after a change (accepted, declined, replied, withdrawn). */
export const refreshPost = internalAction({
  args: { applicationId: v.string() },
  handler: async (ctx, { applicationId }): Promise<string> => {
    const loaded = await ctx.runQuery(internal.applications.load, { applicationId });
    return loaded ? editPost(loaded.application) : 'missing';
  },
});

async function dm(discordUserId: string, message: MessageData) {
  const discord = rest();
  if (!discord) return 'no bot token';
  try {
    const channel = (await discord.request('POST', '/users/@me/channels', {
      body: { recipient_id: discordUserId },
    })) as { id: string };
    await discord.createMessage(channel.id, message);
    return 'sent';
  } catch (err) {
    // 50007: they don't accept DMs from this server. A reply still shows on their application.
    if (err instanceof DiscordRestError && err.code === 50007) return 'DMs closed';
    throw err;
  }
}

/** DM the officers' reply. */
export const sendReply = internalAction({
  args: { applicationId: v.string() },
  handler: async (ctx, { applicationId }): Promise<string> => {
    const loaded = await ctx.runQuery(internal.applications.load, { applicationId });
    const app = loaded?.application;
    if (!app?.reply) return 'no reply';
    return dm(
      app.discordId,
      renderApplicantDm(`About your application to ${brand().guildName}:\n\n${app.reply}`),
    );
  },
});

/**
 * After an accept: if the applicant already holds recruit or above (an officer gave the role
 * first), onboard them now; otherwise role sync does it when it promotes them (commands.ts).
 */
export const onboardIfPromoted = internalMutation({
  args: { applicationId: v.string() },
  handler: async (ctx, { applicationId }) => {
    const app = await applicationsStore(ctx).get(GUILD_ID, applicationId);
    if (!app) return null;
    const member = await identityStore(ctx).getMemberByDiscordId(GUILD_ID, app.discordId);
    return onboardIfMember(member, (name, input) => runSystemCommand(ctx, name, input));
  },
});

/** The onboarding DM, once `application-onboard` has marked the application. */
export const sendOnboarding = internalAction({
  args: { applicationId: v.string() },
  handler: async (ctx, { applicationId }): Promise<string> => {
    const loaded = await ctx.runQuery(internal.applications.load, { applicationId });
    if (!loaded) return 'missing';
    const message = renderOnboardingDm(
      loaded.config.onboarding,
      process.env.VINTAGE_SITE_URL ?? null,
      brand(),
    );
    return dm(loaded.application.discordId, message);
  },
});
