// Public surface of the applications module. Other modules import only this file.
import type { WowClass } from '@vintage/wow-data';

/** Only raiders and flex raiders apply; friends and socials just join (GM, 2026-10-26). */
export const APPLY_ROLES = ['raider', 'flex-raider'] as const;
export type ApplyRole = (typeof APPLY_ROLES)[number];

export const APPLICATION_STATUSES = [
  'new',
  'in-review',
  'accepted',
  'declined',
  'withdrawn',
] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

/** Open applications block a second one from the same person. */
export const OPEN_STATUSES: readonly ApplicationStatus[] = ['new', 'in-review'];

export const APPLICATION_LIMITS = {
  spec: 40,
  reply: 1500,
  onboarding: 1500,
} as const;

/** `short` is one line, `long` a paragraph, `single` picks one option, `multi` picks any. */
export const QUESTION_KINDS = ['short', 'long', 'single', 'multi'] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];

/** Prompt, hint, and option sizes are what a Discord modal field takes. */
export const QUESTION_LIMITS = {
  questions: 10,
  prompt: 45,
  hint: 100,
  option: 100,
  minOptions: 2,
  maxOptions: 10,
  shortAnswer: 400,
  longAnswer: 1000,
  /** A Discord modal holds five fields, and two ask the character and its spec and class. */
  inDiscord: 3,
} as const;

/** A question officers put on the application, after the character, class, spec, and role. */
export interface ApplicationQuestion {
  /** Stable while the question is on the form; answers are sent by it. */
  id: string;
  prompt: string;
  hint: string | null;
  kind: QuestionKind;
  required: boolean;
  /** 2-10 for `single` and `multi`; empty for the text kinds. */
  options: string[];
}

/** An answer with its question as it read then, so editing the form never rewrites it. */
export interface ApplicationAnswer {
  questionId: string;
  prompt: string;
  /** One for text and `single`; one or more for `multi`. */
  values: string[];
}

/** The form until officers change it. */
export const DEFAULT_QUESTIONS: readonly ApplicationQuestion[] = [
  {
    id: 'about',
    prompt: 'A few words about you',
    hint: null,
    kind: 'long',
    required: true,
    options: [],
  },
  {
    id: 'experience',
    prompt: 'Your raiding experience',
    hint: null,
    kind: 'long',
    required: true,
    options: [],
  },
  {
    id: 'availability',
    prompt: 'Which nights and times you can raid',
    hint: null,
    kind: 'short',
    required: true,
    options: [],
  },
];

/** What `application-form-get` answers. */
export interface ApplicationFormView {
  revision: string;
  questions: ApplicationQuestion[];
}

/** Labels from one Decisions request (#134). Null fields: the model was unsure; show raw. */
export interface ApplicationLabels {
  /** What the text reads as, which can differ from the role they picked. */
  role: ApplyRole | 'social' | null;
  /** Answers every question with real detail. */
  complete: boolean | null;
  /** Fit to the open recruiting needs: 0 poor, 1 partial, 2 good, 3 strong. */
  fit: number | null;
  labeledAt: number;
}

export const FIT_LEVELS = ['poor', 'partial', 'good', 'strong'] as const;

export interface Application {
  id: string;
  guildId: string;
  /** Who applied: their Discord account. */
  discordId: string;
  applicantName: string;
  characterName: string;
  wowClass: WowClass;
  spec: string;
  role: ApplyRole;
  /** In the form's order; an optional question left blank has none. */
  answers: ApplicationAnswer[];
  status: ApplicationStatus;
  labels: ApplicationLabels | null;
  /** The officers' last reply, also sent to the applicant. */
  reply: string | null;
  reviewedBy: string | null;
  reviewedAt: number | null;
  /** The review post in the recruitment channel, once posted. */
  postChannelId: string | null;
  postMessageId: string | null;
  /**
   * When the accepted applicant was onboarded: promoted by role sync, then sent the onboarding DM
   * (or not, under the DM opt-out). Set once, so the DM goes out once. Null until then.
   */
  onboardedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

/** What the applicant sees of their own application: not the labels, not who reviewed. */
export type OwnApplicationView = Pick<
  Application,
  | 'id'
  | 'characterName'
  | 'wowClass'
  | 'spec'
  | 'role'
  | 'status'
  | 'reply'
  | 'createdAt'
  | 'updatedAt'
>;

export const toOwnView = (a: Application): OwnApplicationView => ({
  id: a.id,
  characterName: a.characterName,
  wowClass: a.wowClass,
  spec: a.spec,
  role: a.role,
  status: a.status,
  reply: a.reply,
  createdAt: a.createdAt,
  updatedAt: a.updatedAt,
});

export interface ApplicationsConfig {
  guildId: string;
  /** Where new applications are posted for officers (e.g. #recruitment). Null: not posted. */
  channelId: string | null;
  /**
   * The DM an accepted applicant gets once role sync promotes them. `{site}` is replaced with the
   * website's address and `{guild}` with the guild's name.
   */
  onboarding: string;
  /**
   * The guild's rolling limit (#145): at most `limitCount` new applications in any
   * `limitWindowMinutes`. Past it, applicants are told when to try again; nothing is labeled or
   * posted, and officers get one alert per window.
   */
  limitCount: number;
  limitWindowMinutes: number;
  /** When the last limit alert went out, so one window alerts once. Null: never. */
  limitAlertedAt: number | null;
  /** What the form asks after the character, class, spec, and role. */
  questions: ApplicationQuestion[];
  updatedAt: number;
}

export const DEFAULT_APPLICATION_LIMIT = { count: 10, windowMinutes: 30 } as const;

/** Why someone can't apply right now (`application-check`), in the order they are checked. */
export const APPLY_BLOCKS = [
  'sign-in',
  'already-raiding',
  'not-in-server',
  'open',
  'too-many',
  'busy',
] as const;
export type ApplyBlock = (typeof APPLY_BLOCKS)[number];

export interface ApplyCheck {
  canApply: boolean;
  reason: ApplyBlock | null;
  message: string | null;
  suggestion: string | null;
  /** `busy` only: when a slot opens again (ms). */
  retryAt: number | null;
}

/** `{guild}` becomes the guild's name and `{site}` the website's address when the DM is sent. */
export const DEFAULT_ONBOARDING =
  "Welcome to {guild}! You're a recruit now: about two weeks of raiding with us before ranks. " +
  'Sign in at {site} to add your characters and sign up for raids, and say hi in Discord.';

export function defaultApplicationsConfig(guildId: string): ApplicationsConfig {
  return {
    guildId,
    channelId: null,
    onboarding: DEFAULT_ONBOARDING,
    limitCount: DEFAULT_APPLICATION_LIMIT.count,
    limitWindowMinutes: DEFAULT_APPLICATION_LIMIT.windowMinutes,
    limitAlertedAt: null,
    questions: structuredClone([...DEFAULT_QUESTIONS]),
    updatedAt: 0,
  };
}

/**
 * The Discord role an officer gives an accepted applicant: the role mapped to the recruit rank
 * (`guild-roles-set`), or null when none is mapped yet. The bot never sets roles.
 */
export interface GiveRole {
  rank: 'recruit';
  roleId: string | null;
}

/** `application-review` with status accepted answers the application plus the role to give. */
export type AcceptedApplication = Application & { giveRole: GiveRole };

export const APPLICATION_COMMANDS = [
  'application-submit',
  'application-get',
  'application-list',
  'application-review',
  'application-decline',
  'application-withdraw',
  'application-onboard',
  'application-config-get',
  'application-config-set',
  'application-form-get',
  'application-form-set',
] as const;
export type ApplicationCommandName = (typeof APPLICATION_COMMANDS)[number];
