import { rosterRankAudit } from './audit';
import {
  armoryBattleNetAdd,
  armoryBattleNetClaim,
  armoryBattleNetConnectStart,
  armoryBattleNetDisconnect,
  armoryBattleNetGet,
  armoryBattleNetHold,
  armoryBattleNetHolderGet,
  armoryBattleNetRecord,
  armoryBattleNetRelease,
} from './battlenet';
import {
  armoryCatalogRecord,
  armoryCatalogSync,
  armoryProfessionGet,
  armoryProfessionList,
} from './catalog';
import { armoryLink, armoryRefresh, armoryUnlink } from './link';
import { armoryGet, armoryList } from './read';
import {
  armoryCharacterRecipes,
  armoryRecipeDetailRecord,
  armoryRecipeGet,
} from './recipe-details';
import { armoryRecipeFind } from './recipe-finder';
import { armoryRecipeSearch } from './recipes';
import {
  armoryGuildRoster,
  armoryGuildRosterRecord,
  armoryGuildRosterRoleSet,
  armoryGuildRosterSync,
} from './roster';
import { armoryRecord, armorySweep } from './system';

export {
  auditRosterRanks,
  expectedDiscordRank,
  inGameRankName,
  ranksCompatible,
} from '../domain/audit';
export {
  type BattleNetDetailsClient,
  BNET_DETAILS_FRESH_MS,
  classFromArmory,
  MAX_DETAIL_READS,
  readBattleNetDetails,
} from '../domain/battlenet';
export { type CatalogClient, catalogProfessions, fetchCatalog } from '../domain/catalog';
export { type ArmoryClient, fetchArmory } from '../domain/fetch';
export {
  fetchRecipeDetail,
  itemLines,
  type RecipeClient,
  type RecipeDetailFetch,
  toRecipeDetail,
} from '../domain/recipe';
export {
  encodeRecipeToken,
  type FindRecipeMakersOutcome,
  findRecipeMakers,
  normalizeRecipeText,
  type ParsedRecipeSubmission,
  parseRecipeSubmission,
  professionRecipeNames,
  type RecipeFinderData,
  type RecipeSuggestion,
  recipeKey,
  resolveProfession,
  sameProfession,
  splitRecipeSegments,
  suggestRecipes,
  supportedProfessions,
} from '../domain/recipe-finder';
export {
  chunkBySize,
  fetchRosterEntry,
  type RosterClient,
  serializedBytes,
  toRosterMembers,
} from '../domain/roster';
export type {
  ArmoryAddResult,
  ArmoryBattleNetAuth,
  ArmoryCharacter,
  ArmoryCharacterAdd,
  ArmoryCharacters,
  ArmoryDeps,
  ArmoryEffects,
  ArmoryMember,
  ArmoryMembers,
  ArmoryNewCharacter,
  ArmoryStore,
  BattleNetStore,
  CatalogEffects,
  CatalogStore,
  RosterEffects,
  RosterStore,
} from '../store';

/** Every armory command, registered by apps/api through guild-kit. */
export const armoryCommands = [
  armoryLink,
  armoryUnlink,
  armoryRefresh,
  armoryGet,
  armoryList,
  armorySweep,
  armoryRecord,
  armoryBattleNetConnectStart,
  armoryBattleNetGet,
  armoryBattleNetDisconnect,
  armoryBattleNetRecord,
  armoryBattleNetHold,
  armoryBattleNetClaim,
  armoryBattleNetRelease,
  armoryBattleNetHolderGet,
  armoryBattleNetAdd,
  armoryGuildRoster,
  armoryGuildRosterSync,
  armoryGuildRosterRecord,
  armoryGuildRosterRoleSet,
  rosterRankAudit,
  armoryRecipeSearch,
  armoryRecipeFind,
  armoryCatalogSync,
  armoryCatalogRecord,
  armoryProfessionList,
  armoryProfessionGet,
  armoryRecipeDetailRecord,
  armoryRecipeGet,
  armoryCharacterRecipes,
] as const;
