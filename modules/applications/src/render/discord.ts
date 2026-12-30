// Applications in Discord (#135). Pure: data in, discord-kit shapes out.
//   button app:start:<role> on the recruiting post → the full apply modal; modal app:open:<role>:<revision>
//                       → application-submit
//   /vintage apply character class spec role → the apply modal (the long answers)
//   modal  app:form:<class>:<role>:<name>:<spec>:<revision> → application-submit
//   button app:ok:<id>  → application-review accepted; the officer is told which role to give
//   button app:re:<id>  → the Ask more modal; modal app:rs:<id> → application-review in-review + reply
//   button app:no:<id>  → application-decline preview, with a Confirm button
//   button app:nn:<id>  → application-decline for real (the click is the confirmation)
import {
  actionRow,
  ButtonStyle,
  button,
  type Embed,
  embed,
  type InteractionResponse,
  type Label,
  label,
  labelledTextInput,
  type MessageData,
  modal,
  radioGroup,
  stringSelect,
  TextInputStyle,
  textInput,
  truncate,
} from '@vintage/discord-kit';
import { DEFAULT_BRAND, type GuildBrand } from '@vintage/guild-kit';
import { CLASS_NAMES, classLabel, type WowClass } from '@vintage/wow-data';
import {
  APPLICATION_LIMITS,
  APPLY_ROLES,
  type Application,
  type ApplicationLabels,
  type ApplicationQuestion,
  type ApplyRole,
  FIT_LEVELS,
  type GiveRole,
  OPEN_STATUSES,
  QUESTION_LIMITS,
} from '../contract';

/** The names a renderer shows: the guild's and the bot's (Vintage's by default). */
export type BrandNames = Pick<GuildBrand, 'guildName' | 'botName'>;

const PREFIX = 'app';
export const APPLICATION_ACTIONS = ['form', 'start', 'open', 'ok', 're', 'rs', 'no', 'nn'] as const;
export type ApplicationAction = (typeof APPLICATION_ACTIONS)[number];
/** Actions on one application, from the review post (officers). */
export type ReviewAction = Exclude<ApplicationAction, 'form' | 'start' | 'open'>;

export const applicationCustomId = (action: ReviewAction, id: string) =>
  `${PREFIX}:${action}:${id}`;

/** The recruiting post's Apply buttons (`start`) and the modal they open (`open`) carry the role. */
export const applyStartCustomId = (action: 'start' | 'open', role: ApplyRole) =>
  `${PREFIX}:${action}:${APPLY_ROLES.indexOf(role)}`;

export interface ApplyForm {
  wowClass: WowClass;
  role: ApplyRole;
  characterName: string;
  spec: string;
  revision?: string;
}

/** The longest name `characterNameSchema` takes: a first and a last name of 12 letters each. */
const NAME_MAX = 25;

/** Colons separate the parts of a custom id, so an answer inside one can't hold any. */
const idPart = (text: string) => text.replace(/:/g, ' ').trim();

/**
 * The modal's custom id carries the slash command's short answers. Null when it can't: one is
 * empty without its colons, or the id would pass Discord's 100 characters. Only a spec over the
 * application's own limit is cut.
 */
export function applyFormCustomId(form: ApplyForm): string | null {
  const characterName = idPart(form.characterName);
  const spec = idPart(form.spec).slice(0, APPLICATION_LIMITS.spec);
  if (!characterName || !spec) return null;
  const id = `${PREFIX}:form:${CLASS_NAMES.indexOf(form.wowClass)}:${APPLY_ROLES.indexOf(form.role)}:${characterName}:${spec}${form.revision ? `:${form.revision}` : ''}`;
  return id.length <= 100 ? id : null;
}

export type ParsedApplicationId =
  | { action: 'form'; form: ApplyForm }
  | { action: 'start' | 'open'; role: ApplyRole; revision?: string }
  | { action: ReviewAction; applicationId: string };

function parseForm(parts: string[]): ParsedApplicationId | null {
  const wowClass = CLASS_NAMES[Number(parts[2])];
  const role = APPLY_ROLES[Number(parts[3])];
  const characterName = parts[4];
  const spec = parts[5];
  const revision = parts[6];
  if (!wowClass || !role || !characterName || !spec) return null;
  return { action: 'form', form: { wowClass, role, characterName, spec, revision } };
}

export function parseApplicationCustomId(customId: string | undefined): ParsedApplicationId | null {
  const parts = (customId ?? '').split(':');
  if (parts[0] !== PREFIX) return null;
  const action = parts[1] as ApplicationAction;
  if (action === 'form') return parseForm(parts);
  if (action === 'start' || action === 'open') {
    const role = APPLY_ROLES[Number(parts[2])];
    if (!role) return null;
    if (parts.length === 3) return { action, role };
    return action === 'open' && parts.length === 4 ? { action, role, revision: parts[3] } : null;
  }
  if (!APPLICATION_ACTIONS.includes(action) || !parts[2]) return null;
  return { action, applicationId: parts[2] };
}

/** One question as a modal field; its id is the field's. */
function questionField(q: ApplicationQuestion): Label {
  const { required } = q;
  const options = q.options.map((o) => ({ label: o, value: o }));
  const field =
    q.kind === 'single'
      ? radioGroup(q.id, options, { required })
      : q.kind === 'multi'
        ? stringSelect(q.id, options, {
            required,
            min_values: required ? 1 : 0,
            max_values: options.length,
          })
        : labelledTextInput(q.id, {
            style: q.kind === 'long' ? TextInputStyle.PARAGRAPH : TextInputStyle.SHORT,
            max_length:
              q.kind === 'long' ? QUESTION_LIMITS.longAnswer : QUESTION_LIMITS.shortAnswer,
            required,
          });
  return label(q.prompt, field, q.hint ?? undefined);
}

/** Whether Discord's form has room for every question. */
export const fitsDiscord = (questions: readonly ApplicationQuestion[]) =>
  questions.length <= QUESTION_LIMITS.inDiscord;

/** The answer to Apply when the form is too long for Discord: the website has all of it. */
export function renderTooManyQuestions(
  siteUrl: string | null,
  brand: BrandNames = DEFAULT_BRAND,
): MessageData {
  return {
    content: siteUrl
      ? `Apply on the website: ${withoutTrailingSlashes(siteUrl)}/apply`
      : `Apply on the ${brand.guildName} website.`,
    allowed_mentions: { parse: [] },
  };
}

/** Discord caps a modal title at 45 characters; a long guild name falls back to a shorter title. */
const modalTitle = (title: string, fallback: string) => (title.length <= 45 ? title : fallback);

/** The long answers' form, or null when its id can't carry the short ones: refuse those instead. */
export function applyModal(
  form: ApplyForm,
  questions: readonly ApplicationQuestion[],
  brand: BrandNames = DEFAULT_BRAND,
): InteractionResponse | null {
  const customId = applyFormCustomId(form);
  if (!customId) return null;
  return modal(
    customId,
    modalTitle(`Apply to ${brand.guildName}`, 'Apply to raid'),
    ...questions.map(questionField),
  );
}

/** The button-opened modal adds the short answers the slash command would have taken. */
export const START_FIELDS = { character: 'character', classSpec: 'class-spec' };

/** The whole application in one modal (five inputs, Discord's limit), opened from the recruiting post. */
export function applyFullModal(
  role: ApplyRole,
  questions: readonly ApplicationQuestion[],
  brand: BrandNames = DEFAULT_BRAND,
  revision?: string,
): InteractionResponse {
  return modal(
    applyStartCustomId('open', role) + (revision ? `:${revision}` : ''),
    role === 'raider'
      ? modalTitle(`Apply to raid with ${brand.guildName}`, 'Apply to raid with us')
      : 'Apply as a flex raider',
    label('Your character', labelledTextInput(START_FIELDS.character, { max_length: NAME_MAX })),
    label(
      'Spec and class (e.g. Restoration Shaman)',
      labelledTextInput(START_FIELDS.classSpec, { max_length: 60 }),
    ),
    ...questions.map(questionField),
  );
}

const isClass = (word: string): word is WowClass => CLASS_NAMES.includes(word as WowClass);

/**
 * "Restoration Shaman", "shaman resto", "Havoc Demon Hunter": the class is the word, or two words
 * ("Death Knight", "Demon Hunter"), that name one; the spec is the rest. Two-word classes are
 * tried first, so "Demon Hunter" isn't read as a hunter. Null when no class is named or nothing
 * is left for the spec.
 */
export function parseClassSpec(text: string): { wowClass: WowClass; spec: string } | null {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lower = words.map((w) => w.toLowerCase());
  let at = lower.findIndex((w, i) => i + 1 < lower.length && isClass(w + lower[i + 1]));
  let span = 2;
  if (at < 0) {
    at = lower.findIndex(isClass);
    span = 1;
  }
  if (at < 0) return null;
  const wowClass = lower.slice(at, at + span).join('') as WowClass;
  const spec = words
    .filter((_, i) => i < at || i >= at + span)
    .join(' ')
    .slice(0, APPLICATION_LIMITS.spec);
  return spec ? { wowClass, spec } : null;
}

export const REPLY_FIELD = 'reply';

export function replyModal(applicationId: string): InteractionResponse {
  return modal(
    applicationCustomId('rs', applicationId),
    'Ask the applicant more',
    textInput(REPLY_FIELD, 'They get this in a DM', {
      style: TextInputStyle.PARAGRAPH,
      max_length: APPLICATION_LIMITS.reply,
      required: true,
    }),
  );
}

const title = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "Reads as raider · complete · fit strong", or why there are no labels. */
export function labelsLine(labels: ApplicationLabels | null): string {
  if (!labels) return 'Not labeled (no key, paused, or the labeler failed)';
  const parts = [
    labels.role ? `reads as ${labels.role}` : 'role unsure',
    labels.complete === null ? 'completeness unsure' : labels.complete ? 'complete' : 'incomplete',
    labels.fit === null ? 'fit unsure' : `fit ${FIT_LEVELS[labels.fit]}`,
  ];
  return title(parts.join(' · '));
}

const STATUS_LINE: Record<Application['status'], string> = {
  new: 'New',
  'in-review': 'In review',
  accepted: 'Accepted',
  declined: 'Declined',
  withdrawn: 'Withdrawn by the applicant',
};

const ANSWER_ROOM = 3800;

/** The review post in the recruitment channel; buttons only while the application is open. */
export function renderApplicationPost(application: Application): MessageData {
  const open = OPEN_STATUSES.includes(application.status);
  // An embed holds 6000 characters in all, so a long form's answers share what the rest leaves.
  const room = Math.floor(ANSWER_ROOM / Math.max(1, application.answers.length));
  const fields = [
    {
      name: 'Applicant',
      value: `<@${application.discordId}> (${application.applicantName})`,
      inline: true,
    },
    { name: 'Wants', value: title(application.role.replace('-', ' ')), inline: true },
    { name: 'Labels', value: labelsLine(application.labels) },
    ...application.answers.map((a) => ({
      name: a.prompt,
      value: truncate(a.values.join('\n'), room),
    })),
    ...(application.reply ? [{ name: 'Officers replied', value: application.reply }] : []),
  ];
  const post: Embed = embed({
    title: `${application.characterName} · ${title(application.spec)} ${classLabel(application.wowClass)}`,
    fields,
    footer: { text: `${STATUS_LINE[application.status]} · application ${application.id}` },
    timestamp: new Date(application.createdAt).toISOString(),
  });
  return {
    embeds: [post],
    components: open
      ? [
          actionRow(
            button(applicationCustomId('ok', application.id), 'Accept', ButtonStyle.SUCCESS),
            button(applicationCustomId('re', application.id), 'Ask more', ButtonStyle.PRIMARY),
            button(applicationCustomId('no', application.id), 'Decline', ButtonStyle.DANGER),
          ),
        ]
      : [],
    allowed_mentions: { parse: [] },
  };
}

/**
 * The heads-up in the officers' ops channel when an application comes in. The review post with
 * its buttons is in the recruitment channel, so this points there and never pings anyone.
 */
export function renderOfficerNotice(
  application: Application,
  recruitChannelId: string | null,
  siteUrl: string | null = null,
): MessageData {
  const where = siteUrl
    ? `Review it on the site: ${withoutTrailingSlashes(siteUrl)}/officers?tab=applications`
    : recruitChannelId
      ? `Review it in <#${recruitChannelId}>.`
      : 'Review it with `application-list`.';
  const who = `${application.characterName}, ${title(application.spec)} ${classLabel(application.wowClass)}`;
  return {
    content: `New ${title(application.role.replace('-', ' '))} application: ${who} from <@${application.discordId}>. ${where}`,
    allowed_mentions: { parse: [] },
  };
}

/** The decline preview: one Confirm button. */
export function renderDeclinePreview(application: Application): MessageData {
  return {
    content: `Decline ${application.characterName} (${application.applicantName})? They get no message unless you reply first.`,
    components: [
      actionRow(
        button(applicationCustomId('nn', application.id), 'Confirm decline', ButtonStyle.DANGER),
      ),
    ],
    allowed_mentions: { parse: [] },
  };
}

/** The DM an applicant gets for a reply, a decline, or onboarding. */
export function renderApplicantDm(text: string): MessageData {
  return { content: truncate(text, 2000), allowed_mentions: { parse: [] } };
}

/**
 * The onboarding DM: the guild's note with `{site}` replaced by the website's address and
 * `{guild}` by the guild's name.
 */
export function renderOnboardingDm(
  onboarding: string,
  siteUrl: string | null,
  brand: BrandNames = DEFAULT_BRAND,
): MessageData {
  const site = siteUrl ? withoutTrailingSlashes(siteUrl) : `the ${brand.guildName} website`;
  return renderApplicantDm(
    onboarding.replaceAll('{site}', site).replaceAll('{guild}', brand.guildName),
  );
}

/**
 * The private reply to the officer who accepted: which Discord role to give. A role mention shows
 * the role's name without pinging anyone.
 */
export function renderAcceptReply(
  application: Application,
  giveRole: GiveRole,
  { botName }: BrandNames = DEFAULT_BRAND,
): MessageData {
  const who = `${application.characterName} (<@${application.discordId}>)`;
  return {
    content: giveRole.roleId
      ? `Accepted ${who}. Give them <@&${giveRole.roleId}> in Discord: role sync promotes them within 15 minutes, and ${botName} DMs them the onboarding note.`
      : `Accepted ${who}. No Discord role is mapped to recruit yet: map one with \`guild-roles-set\`, then give it to them. Role sync promotes them and ${botName} DMs the onboarding note.`,
    allowed_mentions: { parse: [] },
  };
}

export interface NeedLineView {
  wowClass: WowClass;
  /** The role the line recruits for; `any` (or absent) leaves it out of the line. */
  role?: string;
  /** Special notes; empty (or "any", from before notes) leaves them out. */
  specs: string;
  need: 'high' | 'medium' | 'low' | 'closed';
}

/** A special note as shown: empty for none and for "any", the old placeholder. */
const note = (specs: string) => (specs.trim().toLowerCase() === 'any' ? '' : specs.trim());

const DEMAND_WORDS: Record<NeedLineView['need'], string> = {
  high: 'high need',
  medium: 'some need',
  low: 'low need',
  closed: 'closed',
};

/** A loop, not a regex: `/\/+$/` backtracks on a long run of slashes (CodeQL). */
function withoutTrailingSlashes(url: string): string {
  let end = url.length;
  while (end > 0 && url[end - 1] === '/') end--;
  return url.slice(0, end);
}

/** `/vintage recruiting`: the open needs (`recruiting-get`), and buttons that open the application. */
export function renderRecruitingPost(
  headline: string,
  needs: readonly NeedLineView[],
  siteUrl: string | null,
  brand: BrandNames = DEFAULT_BRAND,
): MessageData {
  const open = needs.filter((n) => n.need !== 'closed');
  const lines = open.length
    ? open.map((n) =>
        [
          `**${classLabel(n.wowClass)}**`,
          n.role && n.role !== 'any' ? title(n.role) : '',
          note(n.specs),
          DEMAND_WORDS[n.need],
        ]
          .filter(Boolean)
          .join(' · '),
      )
    : ['No classes listed right now; strong players of any class are welcome to apply.'];
  return {
    embeds: [
      embed({
        title: `${brand.guildName} is recruiting`,
        description: [
          headline,
          '',
          ...lines,
          '',
          siteUrl
            ? `Apply with the buttons below, or on the site: ${withoutTrailingSlashes(siteUrl)}/apply`
            : 'Apply with the buttons below.',
        ].join('\n'),
        ...(siteUrl ? { url: siteUrl } : {}),
      }),
    ],
    components: [
      actionRow(
        button(applyStartCustomId('start', 'raider'), 'Apply as a raider', ButtonStyle.SUCCESS),
        button(
          applyStartCustomId('start', 'flex-raider'),
          'Apply as a flex raider',
          ButtonStyle.SECONDARY,
        ),
      ),
    ],
    allowed_mentions: { parse: [] },
  };
}
