import { applicationCheck, applicationGet, applicationSubmit, applicationWithdraw } from './apply';
import { applicationFormGet, applicationFormSet } from './form';
import { applicationOnboard } from './onboard';
import {
  applicationConfigGet,
  applicationConfigSet,
  applicationDecline,
  applicationList,
  applicationReview,
} from './review';

export { BLOCKS, blocksFor, checkApply, guildLimit } from '../domain/eligibility';
export {
  LABEL_THRESHOLDS,
  labelApplication,
  labelRequest,
  type NeedLine,
  readLabels,
} from '../domain/labels';
export {
  type ApplicationAction,
  type ApplyForm,
  applicationCustomId,
  applyFormCustomId,
  applyFullModal,
  applyModal,
  applyStartCustomId,
  fitsDiscord,
  labelsLine,
  type NeedLineView,
  type ParsedApplicationId,
  parseApplicationCustomId,
  parseClassSpec,
  REPLY_FIELD,
  type ReviewAction,
  renderAcceptReply,
  renderApplicantDm,
  renderApplicationPost,
  renderDeclinePreview,
  renderOfficerNotice,
  renderOnboardingDm,
  renderRecruitingPost,
  renderTooManyQuestions,
  replyModal,
  START_FIELDS,
} from '../render/discord';
export type {
  ApplicationEffects,
  ApplicationFilter,
  ApplicationRoles,
  ApplicationsDeps,
  ApplicationsStore,
} from '../store';
export { SUBMIT_LIMIT } from './apply';

/** Every applications command, registered by apps/api through guild-kit. */
export const applicationsCommands = [
  applicationCheck,
  applicationSubmit,
  applicationGet,
  applicationWithdraw,
  applicationList,
  applicationReview,
  applicationDecline,
  applicationOnboard,
  applicationConfigGet,
  applicationConfigSet,
  applicationFormGet,
  applicationFormSet,
] as const;
