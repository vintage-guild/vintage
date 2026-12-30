// Applications and recruiting in Discord (#135). Pure over ports, so Convex (convex/discord.ts)
// and tests run the same flow:
//   button app:start:<role>      → the full apply modal, from the recruiting post (anyone may apply)
//   modal  app:open:<role>:<revision>       → application-submit as the applicant
//   /vintage apply character class spec role → the apply modal (the long answers only)
//   modal  app:form:…            → application-submit as the applicant
//   button app:ok:<id>           → application-review accepted (officers); a private reply names
//                                  the Discord role to give (the bot never sets roles)
//   button app:re:<id>           → the Ask more modal (officers); modal app:rs:<id> → in-review + reply
//   button app:no:<id>           → application-decline preview with a Confirm button (officers)
//   button app:nn:<id>           → application-decline for real (the click is the confirmation)
//   /vintage recruiting           → the open needs with Apply buttons; leaders and officers post it
//   button recruit:hi:<class>:<role> → recruiting-set that class and role to high (the weekly
//                                      assessment; older buttons name only the class: any role)
// Commands decide everything; this file only translates.

import {
  type ApplyForm,
  applyFullModal,
  applyModal,
  fitsDiscord,
  parseApplicationCustomId,
  parseClassSpec,
  REPLY_FIELD,
  renderAcceptReply,
  renderApplicationPost,
  renderDeclinePreview,
  renderRecruitingPost,
  renderTooManyQuestions,
  replyModal,
  START_FIELDS,
} from '@vintage/applications/commands';
import type {
  AcceptedApplication,
  Application,
  ApplicationFormView,
  ApplyCheck,
} from '@vintage/applications/contract';
import { parseRaiseNeedCustomId } from '@vintage/coordinator/commands';
import {
  type CommandInteractionOption,
  type Interaction,
  type InteractionResponse,
  InteractionType,
  interactionUser,
  modalSelections,
  modalValues,
  reply,
  subcommandPath,
  updateMessage,
} from '@vintage/discord-kit';
import { type Caller, type CommandResult, publicCaller, tierAllows } from '@vintage/guild-kit';
import type { Member } from '@vintage/identity/contract';
import { CLASS_NAMES, type WowClass } from '@vintage/wow-data';
import { characterNameSchema } from '@vintage/wow-data/schemas';
import { brand } from './brand';
import { titleCase } from './discord-common';
import { slashCommand } from './discord-polls';

export const APPLY_SUBCOMMAND = 'apply';
export const RECRUITING_SUBCOMMAND = 'recruiting';

export interface ApplicationDiscordPorts {
  discordGuildId: string | undefined;
  guildId: string;
  siteUrl: string | null;
  memberByDiscordId(discordId: string): Promise<Member | null>;
  run(
    caller: Caller,
    name: string,
    input: unknown,
    confirmToken?: string,
  ): Promise<CommandResult<unknown>>;
}

const ephemeral = (content: string) => reply(content, { ephemeral: true });

const refusal = (result: CommandResult<unknown>) => {
  const suggestion = result.error?.suggestion ? ` ${result.error.suggestion}.` : '';
  return ephemeral(`${result.error?.message ?? 'That did not work'}.${suggestion}`);
};

function isOurs(interaction: Interaction): boolean {
  if (interaction.type === InteractionType.APPLICATION_COMMAND) {
    const [sub] = subcommandPath(interaction);
    return (
      interaction.data?.name === slashCommand() &&
      (sub === APPLY_SUBCOMMAND || sub === RECRUITING_SUBCOMMAND)
    );
  }
  const id = interaction.data?.custom_id ?? '';
  return parseApplicationCustomId(id) !== null || parseRaiseNeedCustomId(id) !== null;
}

/** Applicants needn't be members yet: an unknown Discord user is a public caller with their id. */
async function callerFor(interaction: Interaction, ports: ApplicationDiscordPorts) {
  const user = interactionUser(interaction);
  if (!user) return null;
  const member = await ports.memberByDiscordId(user.id);
  const caller: Caller = member
    ? {
        surface: 'discord',
        guildId: ports.guildId,
        tier: member.tier,
        memberId: member.id,
        discordId: member.discordId,
      }
    : { ...publicCaller(ports.guildId, 'discord'), discordId: user.id };
  return { caller, name: user.global_name ?? user.username };
}

function options(interaction: Interaction): Record<string, string> {
  const values: Record<string, string> = {};
  const walk = (list: CommandInteractionOption[] | undefined) => {
    for (const o of list ?? []) {
      if (o.options) walk(o.options);
      else if (typeof o.value === 'string') values[o.name] = o.value;
    }
  };
  walk(interaction.data?.options);
  return values;
}

/** Why this caller can't apply now, before any form opens; null when they can. */
/** Refuse before the form (application-check), in the words members already know. */
async function applyRefusal(
  ports: ApplicationDiscordPorts,
  caller: Caller,
): Promise<InteractionResponse | null> {
  const checked = await ports.run(caller, 'application-check', {});
  const check = checked.success ? (checked.data as ApplyCheck) : null;
  if (!check || check.canApply) return null;
  if (check.reason === 'already-raiding') {
    return ephemeral(
      `You already raid with ${brand().guildName}. Ask an officer if you want to change your rank.`,
    );
  }
  if (check.reason === 'open') {
    return ephemeral('Your application is still with the officers; they answer here in Discord.');
  }
  return ephemeral(`${check.message}. ${check.suggestion}.`);
}

/** The form's questions, or what to say instead when they can't be asked in Discord. */
async function questionsFor(
  ports: ApplicationDiscordPorts,
  caller: Caller,
): Promise<ApplicationFormView | { instead: InteractionResponse }> {
  const form = await ports.run(caller, 'application-form-get', {});
  if (!form.success) return { instead: refusal(form) };
  const { questions, revision } = form.data as ApplicationFormView;
  return fitsDiscord(questions)
    ? { questions, revision }
    : { instead: reply(renderTooManyQuestions(ports.siteUrl, brand()), { ephemeral: true }) };
}

async function startApply(
  interaction: Interaction,
  ports: ApplicationDiscordPorts,
  caller: Caller,
): Promise<InteractionResponse> {
  // Refuse before the form, so nobody types three answers only to be turned away.
  const refused = await applyRefusal(ports, caller);
  if (refused) return refused;
  const form = await questionsFor(ports, caller);
  if ('instead' in form) return form.instead;
  const o = options(interaction);
  const wowClass = CLASS_NAMES.find((c) => c === o.class);
  const role = o.role === 'flex-raider' ? 'flex-raider' : 'raider';
  const usage = ephemeral(
    `Give your character, class, and spec: \`/${slashCommand()} apply character:Kol class:shaman spec:restoration\``,
  );
  if (!wowClass || !o.character?.trim() || !o.spec?.trim()) return usage;
  // application-submit would refuse a bad name, but only after the typing.
  const name = characterNameSchema.safeParse(o.character);
  if (!name.success) {
    return ephemeral(
      `That character name won't work: use ${name.error.issues[0]?.message ?? 'letters only'}.`,
    );
  }
  return (
    applyModal(
      { wowClass, role, characterName: name.data, spec: o.spec, revision: form.revision },
      form.questions,
      brand(),
    ) ?? usage
  );
}

/** An Apply button on the recruiting post. */
async function startFromPost(
  ports: ApplicationDiscordPorts,
  caller: Caller,
  role: ApplyForm['role'],
): Promise<InteractionResponse> {
  const refused = await applyRefusal(ports, caller);
  if (refused) return refused;
  const form = await questionsFor(ports, caller);
  return 'instead' in form
    ? form.instead
    : applyFullModal(role, form.questions, brand(), form.revision);
}

async function postRecruiting(
  ports: ApplicationDiscordPorts,
  caller: Caller,
): Promise<InteractionResponse> {
  const result = await ports.run(caller, 'recruiting-get', {});
  if (!result.success) return refusal(result);
  const band = result.data as {
    headline: string;
    needs: {
      wowClass: WowClass;
      role: string;
      specs: string;
      need: 'high' | 'medium' | 'low' | 'closed';
    }[];
  };
  const post = renderRecruitingPost(band.headline, band.needs, ports.siteUrl, brand());
  // Leaders and officers post it for the channel; anyone else sees it privately.
  return tierAllows(caller.tier, 'leader') ? reply(post) : reply(post, { ephemeral: true });
}

/** recruit:hi:<class>:<role>: set one class and role to high need, keeping the rest of the band. */
async function raiseNeed(
  ports: ApplicationDiscordPorts,
  caller: Caller,
  { wowClass, role }: { wowClass: string; role: string },
): Promise<InteractionResponse> {
  if (!tierAllows(caller.tier, 'officer'))
    return ephemeral('Only officers change recruiting needs.');
  const current = await ports.run(caller, 'recruiting-get', {});
  if (!current.success) return refusal(current);
  const needs = (
    current.data as { needs: { wowClass: string; role: string; specs: string; need: string }[] }
  ).needs;
  const line = (n: { wowClass: string; role: string }) =>
    n.wowClass === wowClass && n.role === role;
  const next = needs.some(line)
    ? needs.map((n) => (line(n) ? { ...n, need: 'high' } : n))
    : [...needs, { wowClass, role, specs: '', need: 'high' }];
  const result = await ports.run(caller, 'recruiting-set', { needs: next });
  const name = `${titleCase(wowClass)}${role === 'any' ? '' : ` ${role}`}`;
  return result.success ? ephemeral(`${name} is now a high need on the site.`) : refusal(result);
}

async function submit(
  interaction: Interaction,
  ports: ApplicationDiscordPorts,
  who: { caller: Caller; name: string },
  form: ApplyForm,
): Promise<InteractionResponse> {
  // Every field but the two short ones is a question, under its id.
  const {
    [START_FIELDS.character]: _c,
    [START_FIELDS.classSpec]: _s,
    ...text
  } = modalValues(interaction);
  const result = await ports.run(who.caller, 'application-submit', {
    ...form,
    answers: [
      ...Object.entries(text).map(([questionId, value]) => ({ questionId, values: [value] })),
      ...Object.entries(modalSelections(interaction)).map(([questionId, values]) => ({
        questionId,
        values,
      })),
    ],
    applicantName: who.name,
  });
  if (!result.success && result.error?.code === 'APPLICATION_FORM_CHANGED') {
    return ephemeral('The questions changed. Open the form again to send your application.');
  }
  return result.success
    ? ephemeral('Thanks! Your application is with the officers; they answer here in Discord.')
    : refusal(result);
}

/** The modal opened from the recruiting post: the short answers come from its first two inputs. */
function formFromModal(interaction: Interaction, role: ApplyForm['role']): ApplyForm | null {
  const values = modalValues(interaction);
  const classSpec = parseClassSpec(values[START_FIELDS.classSpec] ?? '');
  const characterName = values[START_FIELDS.character]?.trim();
  return classSpec && characterName ? { ...classSpec, role, characterName } : null;
}

async function officerAction(
  interaction: Interaction,
  ports: ApplicationDiscordPorts,
  caller: Caller,
): Promise<InteractionResponse | null> {
  const parsed = parseApplicationCustomId(interaction.data?.custom_id);
  if (!parsed || !('applicationId' in parsed)) return null;
  if (!tierAllows(caller.tier, 'officer')) return ephemeral('Only officers answer applications.');
  const applicationId = parsed.applicationId;
  switch (parsed.action) {
    case 'ok': {
      const result = await ports.run(caller, 'application-review', {
        applicationId,
        status: 'accepted',
      });
      if (!result.success) return refusal(result);
      // The review post refreshes itself (the changed effect); the officer learns which role to give.
      const accepted = result.data as AcceptedApplication;
      return reply(renderAcceptReply(accepted, accepted.giveRole, brand()), { ephemeral: true });
    }
    case 're':
      return replyModal(applicationId);
    case 'rs': {
      const text = modalValues(interaction)[REPLY_FIELD]?.trim() ?? '';
      const result = await ports.run(caller, 'application-review', {
        applicationId,
        status: 'in-review',
        reply: text,
      });
      return result.success
        ? updateMessage(renderApplicationPost(result.data as Application))
        : refusal(result);
    }
    case 'no': {
      const found = await ports.run(caller, 'application-get', { applicationId });
      return found.success
        ? reply(renderDeclinePreview(found.data as Application), { ephemeral: true })
        : refusal(found);
    }
    case 'nn': {
      const preview = await ports.run(caller, 'application-decline', { applicationId });
      if (!preview.success) return refusal(preview);
      const { confirmToken } = preview.data as { confirmToken: string };
      const done = await ports.run(caller, 'application-decline', { applicationId }, confirmToken);
      return done.success ? updateMessage({ content: 'Declined.', components: [] }) : refusal(done);
    }
  }
}

export async function handleApplicationInteraction(
  interaction: Interaction,
  ports: ApplicationDiscordPorts,
): Promise<InteractionResponse | null> {
  if (!isOurs(interaction)) return null;
  if (!ports.discordGuildId || interaction.guild_id !== ports.discordGuildId) {
    return ephemeral(`Applications are taken in the ${brand().guildName} guild server.`);
  }
  const who = await callerFor(interaction, ports);
  if (!who) return null;
  const { caller } = who;

  if (interaction.type === InteractionType.APPLICATION_COMMAND) {
    const [sub] = subcommandPath(interaction);
    return sub === APPLY_SUBCOMMAND
      ? startApply(interaction, ports, caller)
      : postRecruiting(ports, caller);
  }
  const id = interaction.data?.custom_id ?? '';
  const raise = parseRaiseNeedCustomId(id);
  if (raise) return raiseNeed(ports, caller, raise);

  const parsed = parseApplicationCustomId(id);
  if (parsed?.action === 'form') return submit(interaction, ports, who, parsed.form);
  if (parsed?.action === 'start') {
    return startFromPost(ports, caller, parsed.role);
  }
  if (parsed?.action === 'open') {
    const form = formFromModal(interaction, parsed.role);
    if (!form) {
      return ephemeral(
        'Name your class in "Spec and class", like Restoration Shaman or Fury Warrior, and try again.',
      );
    }
    return submit(interaction, ports, who, { ...form, revision: parsed.revision });
  }
  return officerAction(interaction, ports, caller);
}
