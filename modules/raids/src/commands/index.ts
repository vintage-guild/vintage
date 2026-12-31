import { absenceAdd, absenceList, absenceRemove, absenceWeeklySet } from './absence';
import { compSuggest } from './comp';
import { attendanceList, raidExportCheck, raidExportRecord } from './export';
import { signupImplicitSync } from './implicit';
import {
  raidCancel,
  raidComplete,
  raidConvert,
  raidCreate,
  raidDelete,
  raidGet,
  raidList,
  raidUpdate,
} from './raid';
import { raidGroupDelete, raidGroupList, raidGroupPick, raidGroupSet } from './raid-group';
import { raidTypeAdd, raidTypeList } from './raid-type';
import {
  rosterApprove,
  rosterBench,
  rosterDraft,
  rosterMove,
  rosterRemove,
  rosterRestore,
  rosterSpec,
} from './roster';
import {
  scheduleCreate,
  scheduleDelete,
  scheduleList,
  scheduleMaterialize,
  scheduleUpdate,
} from './schedule';
import { signupGet, signupList, signupSet, signupSuggest } from './signup';
import { raidSplit, raidSubRaidLeader } from './split';

export {
  isValidTimeZone,
  occurrences,
  type WallClock,
  wallClock,
  zonedTime,
} from '../domain/recurrence';
export type { RaidsDeps, RaidsEventSink, RaidsLoot, RaidsMembers, RaidsStore } from '../store';

/** Every raids command, registered by apps/api through guild-kit. */
export const raidsCommands = [
  scheduleCreate,
  scheduleUpdate,
  scheduleDelete,
  scheduleList,
  scheduleMaterialize,
  raidCreate,
  raidUpdate,
  raidConvert,
  raidSplit,
  raidSubRaidLeader,
  raidCancel,
  raidDelete,
  raidComplete,
  raidGet,
  raidList,
  signupSet,
  signupSuggest,
  signupGet,
  signupList,
  signupImplicitSync,
  rosterApprove,
  rosterDraft,
  rosterBench,
  rosterMove,
  rosterSpec,
  rosterRemove,
  rosterRestore,
  compSuggest,
  raidExportCheck,
  raidExportRecord,
  attendanceList,
  absenceAdd,
  absenceWeeklySet,
  absenceRemove,
  absenceList,
  raidTypeList,
  raidTypeAdd,
  raidGroupList,
  raidGroupSet,
  raidGroupDelete,
  raidGroupPick,
] as const;
