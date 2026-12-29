/** Counts the card shows: `raid-list` gives the answers, `signup-list` the legacy queue. */
export interface SignupCounts {
  accepted: number;
  late: number;
  tentative: number;
  bench: number;
  declined: number;
  queued: number;
}

export const EMPTY_COUNTS: SignupCounts = {
  accepted: 0,
  late: 0,
  tentative: 0,
  bench: 0,
  declined: 0,
  queued: 0,
};
