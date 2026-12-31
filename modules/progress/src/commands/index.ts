import { killRecord } from './kill';
import { killList, killRemove } from './manage';
import { progressGet } from './read';

export { firstKillsNamed } from '../domain/ledger';
export type { ProgressDeps, ProgressStore } from '../store';

/** Every progress command, registered by apps/api through guild-kit. */
export const progressCommands = [killRecord, killList, killRemove, progressGet] as const;
