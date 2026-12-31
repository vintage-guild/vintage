// @vintage/ui-kit: importing this module registers every Vintage element.
export { type Brand, brand, DEFAULT_BRAND, resetBrand, setBrand, slash } from './brand';
export {
  type CommandClient,
  createStubClient,
  getCommandClient,
  NOT_CONNECTED,
  type RunOptions,
  setCommandClient,
  type Unsubscribe,
  watchCommand,
} from './client';
export {
  type AbsenceRow,
  type AbsenceWeekday,
  type AbsenceWeeklyNight,
  VintageAbsencesPanel,
} from './elements/absences-panel';
export { POLL_MS as AGENT_POLL_MS, VintageAgentPanel } from './elements/agent-panel';
export {
  type AgentPanelConfirmation,
  type AgentPanelContext,
  type AgentPanelRun,
  type AgentPanelToolCall,
  type ApprovalView,
  commandLabel,
  contextLabel,
  STARTER_PROMPTS,
  type ToolRow,
  type TurnView,
  toolRows,
  turnView,
} from './elements/agent-panel-model';
export { VintageApplicationQuestions } from './elements/application-questions';
export {
  type ApplicationsDeskRow,
  labelsText,
  VintageApplicationsDesk,
} from './elements/applications-desk';
export { type ApplyQuestion, type OwnApplication, VintageApplyForm } from './elements/apply-form';
export {
  type ArmoryCardCharacter,
  type ArmoryCardEntry,
  type ArmoryCardItem,
  ago,
  slotLabel,
  VintageArmoryCard,
} from './elements/armory-card';
export {
  type BattleNetConnectCharacter,
  type BattleNetConnectLink,
  VintageBattlenetConnect,
} from './elements/battlenet-connect';
export {
  type LedgerArt,
  type LedgerBoss,
  type LedgerKill,
  type LedgerLoot,
  type LedgerRaid,
  VintageBossLedger,
} from './elements/boss-ledger';
export {
  type AgendaDay,
  type AgendaRow,
  VintageCalendarDesk,
} from './elements/calendar-desk';
export {
  type CalendarFormSubmit,
  VintageRaidForm,
  VintageScheduleForm,
} from './elements/calendar-forms';
export {
  CALENDAR_SIZES,
  type CalendarRaid,
  type CalendarRaidAccess,
  type CalendarRaidSize,
  type CalendarRaidStatus,
  type CalendarSchedule,
} from './elements/calendar-shared';
export { type CharacterInput, VintageCharacterForm } from './elements/character-form';
export { type ListedCharacter, VintageCharacterList } from './elements/character-list';
export { VintageClassBadge } from './elements/class-badge';
export {
  type AttendanceMode,
  type CoordinatorDeskConfig,
  type CoordinatorDeskEntry,
  type CoordinatorDeskRaid,
  RUN_REREAD_MS,
  VintageCoordinatorDesk,
} from './elements/coordinator-desk';
export { deskStyles } from './elements/desk-styles';
export {
  type DiscordComponent,
  type DiscordPiece,
  discordPieces,
  VintageDiscordMessage,
} from './elements/discord-message';
export { VintageFigure } from './elements/figure';
export {
  type GuildProfileDeskProfile,
  type GuildProfileSection,
  VintageGuildProfileDesk,
} from './elements/guild-profile-desk';
export { type GuildThemeDeskTheme, VintageGuildThemeDesk } from './elements/guild-theme-desk';
export { VintageHero } from './elements/hero';
export { VintageLogoHeader } from './elements/logo-header';
export { VintageMarkdown } from './elements/markdown-text';
export { VintageMemberMenu } from './elements/member-menu';
export { VintageMemberPrefs } from './elements/member-prefs';
export {
  COORDINATOR_STATES,
  type CoordinatorState,
  VintageOfficerStrip,
} from './elements/officer-strip';
export { type PollCardMethod, type PollCardOption, VintagePollCard } from './elements/poll-card';
export {
  type PollsDeskPoll,
  type PollsDeskResults,
  VintagePollsDesk,
} from './elements/polls-desk';
export {
  LOOT_QUALITIES,
  type LootQuality,
  MAX_DROPS,
  type ProgressKillEntry,
  VintageProgressDesk,
} from './elements/progress-desk';
export {
  type RaidGroupOption,
  type RaidGroupRow,
  VintageRaidGroups,
} from './elements/raid-groups';
export { VintageRaidMonth } from './elements/raid-month';
export { type RaidPostSignup, VintageRaidPost } from './elements/raid-post';
export {
  type RaidGroupChoice,
  type RaidRecapPreview,
  type RecapWeekChoice,
  VintageRaidRecap,
} from './elements/raid-recap';
export {
  type RaidRosterComp,
  type RaidRosterCounts,
  type RaidRosterRaid,
  type RaidRosterSignup,
  VintageRaidRoster,
} from './elements/raid-roster';
export { type RaidSetupCharacter, VintageRaidSetup } from './elements/raid-setup';
export {
  type RaidTypeOption,
  type RaidTypePicked,
  VintageRaidTypeSelect,
} from './elements/raid-type-select';
export {
  type RecruitingDeskBand,
  type RecruitingNeed,
  VintageRecruitingDesk,
} from './elements/recruiting-desk';
export { VintageRoleBadge } from './elements/role-badge';
export {
  describeRoleDiff,
  isTrialDue,
  ROLE_SYNC_MINUTES,
  ROSTER_RANKS,
  type RosterDeskMember,
  type RosterDeskRoles,
  SYNC_REREAD_MS,
  TRIAL_LENGTH_DAYS,
  VintageRosterDesk,
} from './elements/roster-desk';
export { RANK_GROUPS, type RosterMember, VintageRosterWall } from './elements/roster-wall';
export { VintageSignInCard } from './elements/sign-in-card';
export {
  ANSWER_LABELS,
  ANSWERS,
  type Answer,
  type AnswerOptions,
  EMPTY_COUNTS,
  LATE_MINUTES,
  type LateMinutes,
  type NeededRole,
  SIGNUP_STATUSES,
  type SignupCharacter,
  type SignupCounts,
  type SignupStatus,
  VintageSignupCard,
} from './elements/signup-card';
export { VintageThemeSwitch } from './elements/theme-switch';
export {
  type TonightBuff,
  type TonightExportCheck,
  type TonightExportKill,
  type TonightExportRecorded,
  type TonightExportRecordPreview,
  type TonightLedgerKill,
  type TonightRaid,
  type TonightRecentRaid,
  type TonightSignup,
  type TonightTargets,
  type TonightWaiting,
  VintageTonight,
} from './elements/tonight';
export {
  PLAN_TEXT_MAX,
  type PlanWeekChoice,
  VintageWeeklyPlan,
  type WeeklyPlanPreview,
  type WeeklyPlanRaid,
} from './elements/weekly-plan';
export { characterLabel, flavorClasses, gameFlavor, hasRealms, setGameFlavor } from './flavor';
export {
  roleLabel,
  ruleHours,
  ruleLead,
  ruleWords,
  summarizeRules,
  titleCase,
} from './labels';
export { type Block, type Inline, parseInline, parseMarkdown, renderMarkdown } from './markdown';
export { describeError, type ElementResult, toElementResult } from './result';
export {
  applyTheme,
  currentTheme,
  DEFAULT_THEME,
  isTheme,
  THEME_STORAGE_KEY,
  THEMES,
  type Theme,
} from './theme';
export {
  browserTimeZone,
  dayKey,
  instantFromInputs,
  isTimeZone,
  offsetMinutes,
  timeOfDay,
  type WallClock,
  type WallWeekday,
  wallClock,
  zonedInstant,
} from './zoned';
