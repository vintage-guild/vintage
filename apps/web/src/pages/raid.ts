import {
  css,
  FASTElement,
  html,
  observable,
  repeat,
  volatile,
  when,
} from '@lushly-dev/fast-element';
import type { CommandResult } from '@vintage/guild-kit';
import type { Character } from '@vintage/identity/contract';
import type { LootDrop, LootImportedAward } from '@vintage/loot/contract';
import {
  type Absence,
  accessOf,
  type CompRole,
  hasRoleTargets,
  instanceLabel,
  type RaidAttendance,
  type RaidEvent,
  type RaidRecord,
  type RecordBosses,
  resolveAbsenceCoverage,
  rolesNeeded,
  type Signup,
  type SignupGuess,
  takesImplicit,
  targetsOf,
} from '@vintage/raids/contract';
import '@vintage/ui-kit/elements/raid-post';
import '@vintage/ui-kit/elements/raid-roster';
import '@vintage/ui-kit/elements/sign-in-card';
import { getCommandClient, type Unsubscribe, watchCommand } from '@vintage/ui-kit/client';
import type { RaidRosterComp, RaidRosterCounts } from '@vintage/ui-kit/elements/raid-roster';
import { EMPTY_COUNTS, type SignupCounts } from '@vintage/ui-kit/elements/signup-card';
import { characterLabel } from '../characters';
import { preferredTimeZone } from '../dates';
import { GAME_FLAVOR } from '../game-flavor';
import { paragraphs } from '../guild-profile';
import { officerEventHref } from '../officer-sections';
import {
  type CompSuggest,
  kindLabel,
  playersLabel,
  type RaidGet,
  raidFacts,
  raidIdFromPath,
  raidShortCodeFromPath,
  refusedNote,
  rosterComp,
  type SignupRow,
  signupCounts,
  statusWords,
  takesAnswers,
} from '../raids';
import { attendanceOf, lockLabel } from '../schedules';
import { canSignIn, currentSession } from '../session';
import { canSignUp, canViewRaids, currentView } from '../view';
import { pageStyles } from './page-styles';

/** Said in place of the signups for `member` tier (`signup-list` is recruit tier). */
export const SIGNUPS_NOTE =
  'Who’s signed up opens to recruits and up. Ask an officer about raiding with us.';
/** Said in place of the comp below `raider` tier (`comp-suggest` is raider tier). */
export const COMP_NOTE = 'The comp and its gaps are for raiders and up.';

/** The most loot council awards one raid shows: `loot-history`'s own cap. */
const COUNCIL_AWARDS_SHOWN = 200;

/** `loot-history`'s imported awards, oldest first like the drops; none when it can't be read. */
function councilAwardsOf(
  history: CommandResult<{ imported: LootImportedAward[] }>,
): LootImportedAward[] {
  const imported = history.success ? (history.data?.imported ?? []) : [];
  return [...imported].sort((a, b) => a.awardedAt - b.awardedAt);
}

/** " (Mainspec/Need, 3 votes, Lucifron): Upgrade over my boots", or '' with none of them. */
function councilDetail(award: LootImportedAward): string {
  const parts = [
    award.response,
    award.votes === null ? null : `${award.votes} vote${award.votes === 1 ? '' : 's'}`,
    award.boss,
  ].filter((p): p is string => p !== null);
  return `${parts.length ? ` (${parts.join(', ')})` : ''}${award.note ? `: ${award.note}` : ''}`;
}

/** "Bosses: 6/8, 14 wipes, 2h 41m" or "Bosses: 3 killed, 1 wipe, 45m". */
function bossesSummary(bosses: RecordBosses): string {
  const killed =
    bosses.total === null ? `${bosses.killed} killed` : `${bosses.killed}/${bosses.total}`;
  const wipes = `${bosses.wipes} wipe${bosses.wipes === 1 ? '' : 's'}`;
  const minutes = Math.round(Math.max(0, bosses.lastEndAt - bosses.firstPullAt) / 60_000);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const duration = h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
  return `Bosses: ${killed}, ${wipes}, ${duration}`;
}

const template = html<Page>`
  <div class="page">
    ${when(
      (x) => !x.allowed,
      html<Page>`
        <vintage-sign-in-card heading="Raids are for members" ?available="${() => canSignIn()}">
          Sign in with Discord to see who’s coming and answer the signup. Signups are posted in Discord too.
        </vintage-sign-in-card>
      `,
    )}

    ${when(
      (x) => x.allowed,
      html<Page>`
        ${when(
          (x) => !x.cardView,
          html<Page>`
        <header class="head">
          <span class="eyebrow">${(x) => (x.event ? kindLabel(x.event) : 'Raid')}</span>
          <h1>${(x) => x.event?.name ?? (x.missing ? 'Raid not found' : 'Loading the raid…')}</h1>
          ${when((x) => x.event, html<Page>`<p class="facts">${(x) => x.facts}</p>`)}
          <p class="links">
            <a href="/#raids">All raids</a>
            ${when(
              (x) => x.view === 'officer',
              html`<a href="${(x) => (x.event ? officerEventHref(x.event.id) : '/officers')}">Manage this event</a>`,
            )}
          </p>
        </header>
          `,
        )}

        ${when(
          (x) => x.missing,
          html`<p class="lead">That raid isn’t on the calendar: it may have been removed, or the link is wrong.</p>`,
        )}

        ${when(
          (x) => x.cardView,
          html<Page>`
            <h1 class="visually-hidden">${(x) => x.event?.name}</h1>
            <vintage-signup-card
              class="${(x) => (x.signupsReadable ? 'posted' : '')}"
              eyebrow="${(x) => (x.event ? kindLabel(x.event) : 'Raid')}"
              event-id="${(x) => x.event?.id}"
              event-title="${(x) => x.event?.name}"
              starts-at="${(x) => x.event?.startsAt}"
              lock-label="${(x) => x.lockLine || (x.event ? statusWords(x.event.status) : '')}"
              attendance="${(x) => (x.optOut ? 'opt-out' : 'signup')}"
              status="${(x) => x.mine?.status ?? 'none'}"
              late-minutes="${(x) => x.mine?.lateMinutes ?? null}"
              note="${(x) => x.mine?.note ?? ''}"
              roster-state="${(x) => x.mine?.roster ?? ''}"
              ?roster-approved="${(x) => x.event?.rosterApprovedAt != null}"
              absence-coverage="${(x) => x.absenceCoverage}"
              absence-reason="${(x) => x.absenceReason}"
              weekly-late-minutes="${(x) => x.weeklyLateMinutes}"
              queue-position="${(x) => x.myRow?.queuePosition ?? null}"
              character-id="${(x) => (x.signUpAllowed ? (x.guess?.characterId ?? x.main?.id ?? '') : '')}"
              character-label="${(x) => (x.main ? characterLabel(x.main) : '')}"
              spec="${(x) => x.guess?.spec ?? ''}"
              reason="${(x) => x.guess?.reason ?? ''}"
              play-role="${(x) => (x.mine?.rolePicked ? x.mine.role : '')}"
              :alsoRoles="${(x) => x.mine?.alsoRoles ?? []}"
              :characters="${(x) => (x.signUpAllowed ? x.characters : [])}"
              :needed="${(x) => x.needed}"
              time-zone="${() => preferredTimeZone() ?? ''}"
              :counts="${(x) => x.cardCounts}"
              @signup-changed="${(x) => x.onSignupChanged()}"
            >
              <p class="note">
                ${(x) => x.placeLine} · <a href="/#raids">All raids</a>
                ${when(
                  (x) => x.view === 'officer',
                  html` · <a href="${(x) => (x.event ? officerEventHref(x.event.id) : '/officers')}">Manage this event</a>`,
                )}
              </p>
              ${when(
                (x) => x.event?.notes,
                html<Page>`<blockquote class="raid-notes" aria-label="Raid notes">${repeat((x) => paragraphs(x.event?.notes ?? ''), html<string>`<p>${(p) => p}</p>`)}</blockquote>`,
              )}
              ${when(
                (x) => x.signupsReadable,
                html<Page>`
                  <vintage-raid-post
                    slot="roster"
                    open
                    me="${(x) => x.meId}"
                    :signups="${(x) => x.signups}"
                    :targets="${(x) => x.targets}"
                  ></vintage-raid-post>
                `,
              )}
              ${when(
                (x) => !x.signUpAllowed,
                html`<p class="note">Signups open to recruits and up. Ask an officer about raiding with us.</p>`,
              )}
            </vintage-signup-card>
          `,
        )}

        ${when(
          (x) => !x.missing && x.hasReport,
          html<Page>`
            <section class="report" aria-labelledby="report-title">
              <div class="report-head">
                <h2 id="report-title">Raid report</h2>
                ${when(
                  (x) => x.reportMeta,
                  html<Page>`<p class="report-meta">${(x) => x.reportMeta}</p>`,
                )}
              </div>
              <div class="report-grid">
                ${when(
                  (x) => x.record,
                  html<Page>`
                    <div class="report-card">
                      <span class="eyebrow">Attended · ${(x) => x.attended.length}</span>
                      ${when(
                        (x) => x.attended.length === 0,
                        html`<p class="note">No one recorded.</p>`,
                      )}
                      ${when(
                        (x) => x.attended.length > 0,
                        html<Page>`<p class="report-names">${(x) => x.attendedLine}</p>`,
                      )}
                      ${when(
                        (x) => x.stoodBy.length > 0,
                        html<Page>`
                          <span class="eyebrow sub">Stood by · ${(x) => x.stoodBy.length}</span>
                          <p class="report-names">${(x) => x.stoodByLine}</p>
                        `,
                      )}
                    </div>
                  `,
                )}
                <div class="report-card">
                  <span class="eyebrow">Loot · ${(x) => x.drops.length}</span>
                  ${when((x) => x.drops.length === 0, html`<p class="note">No drops recorded.</p>`)}
                  ${when(
                    (x) => x.drops.length > 0,
                    html<Page>`
                      <ul class="drops">
                        ${repeat(
                          (x) => x.drops,
                          html<LootDrop>`
                            <li>
                              <b>${(d) => d.itemName ?? `Item #${d.itemId}`}</b>${(d) => (d.count > 1 ? ` ×${d.count}` : '')}
                              <span class="arrow">→</span> ${(d) => d.looter}${(d) => (d.source ? ` (${d.source})` : '')}
                            </li>
                          `,
                        )}
                      </ul>
                    `,
                  )}
                </div>
                ${when(
                  (x) => x.councilAwards.length > 0,
                  html<Page>`
                    <div class="report-card">
                      <span class="eyebrow">Loot council · ${(x) => x.councilAwards.length}</span>
                      <ul class="drops">
                        ${repeat(
                          (x) => x.councilAwards,
                          html<LootImportedAward>`
                            <li>
                              <b>${(a) => a.itemName ?? `Item #${a.itemId}`}</b>
                              <span class="arrow">→</span> ${(a) => a.winner}${(a) => councilDetail(a)}
                              ${when(
                                (a) => !a.verified,
                                html`<span
                                  class="unverified"
                                  title="The game didn't show this item dropping in the raid: it may have been traded, or the record is wrong"
                                  >Unverified</span
                                >`,
                              )}
                            </li>
                          `,
                        )}
                      </ul>
                    </div>
                  `,
                )}
              </div>
            </section>
          `,
        )}

        ${when(
          (x) => !x.missing && !x.cardView,
          html<Page>`
            <section class="who" aria-labelledby="who-title">
              <h2 id="who-title">Who’s coming</h2>
              <vintage-raid-roster
                me="${(x) => x.meId}"
                ?loading="${(x) => !x.loaded}"
                signups-note="${(x) => x.signupsNote}"
                comp-note="${(x) => x.compNote}"
                :raid="${(x) => x.event}"
                :counts="${(x) => x.counts}"
                :signups="${(x) => x.signups}"
                :comp="${(x) => x.comp}"
              ></vintage-raid-roster>
            </section>
          `,
        )}
      `,
    )}

    ${when((x) => x.error, html<Page>`<p class="error" role="alert">${(x) => x.error}</p>`)}
  </div>
`;

const styles = css`
  .head {
    display: grid;
    gap: 0.2rem;
  }

  .eyebrow {
    font-family: var(--font-family-mono);
    font-size: var(--font-size-xs);
    letter-spacing: var(--font-tracking-wider);
    text-transform: uppercase;
    color: var(--color-text-secondary);
  }

  .facts {
    color: var(--color-text-secondary);
  }

  .links {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-md);
    margin: 0;
    font-size: var(--font-size-sm);
  }

  .who {
    display: grid;
    gap: var(--space-sm);
  }

  .report {
    display: grid;
    gap: var(--space-sm);
  }

  .report-head {
    display: grid;
    gap: 0.2rem;
  }

  .report-meta {
    margin: 0;
    color: var(--color-text-secondary);
    font-size: var(--font-size-sm);
  }

  .report-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
    gap: var(--space-md);
  }

  .report-card {
    display: grid;
    align-content: start;
    gap: var(--space-xs);
    padding: var(--space-md);
    border: var(--border-width-thin) solid var(--color-border-default);
    border-radius: 0.5rem;
    background: var(--color-surface-raised);
  }

  .report-card .sub {
    margin-block-start: var(--space-xs);
  }

  .report-names {
    margin: 0;
    font-size: var(--font-size-sm);
    line-height: 1.5;
  }

  .drops {
    margin: 0;
    padding: 0;
    list-style: none;
    display: grid;
    gap: 0.35rem;
    font-size: var(--font-size-sm);
  }

  .drops .arrow {
    color: var(--color-text-secondary);
  }

  /* An imported loot council award the game never showed dropping (loot-council LC8). */
  .unverified {
    margin-inline-start: var(--space-xs);
    padding-inline: var(--space-xs);
    border: var(--border-width-thin) solid var(--color-border-strong);
    color: var(--color-text-secondary);
    font-size: var(--font-size-xs);
    letter-spacing: var(--font-tracking-wider);
    text-transform: uppercase;
  }

  /* With the signups laid out like the Discord post, its status line replaces the card's counts. */
  vintage-signup-card.posted::part(counts) {
    display: none;
  }

  /* An officer's notes for the raid, set off as a quote the way the Discord post and the home
     page show them. */
  .raid-notes {
    display: grid;
    gap: var(--space-xs);
    margin: 0;
    padding-inline-start: var(--space-sm);
    border-inline-start: var(--border-width-thick) solid var(--color-border-strong);
  }

  .raid-notes p {
    margin: 0;
    font-size: var(--font-size-sm);
    white-space: pre-line;
    overflow-wrap: anywhere;
  }

  .visually-hidden {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  .note {
    margin: 0;
    color: var(--color-text-secondary);
    font-size: var(--font-size-sm);
  }

  .error {
    color: var(--color-text-accent);
  }
`;

/**
 * `/raids/<eventId>` and `/r/<code>`: one raid for members and up. While it takes answers, it's
 * the home page's next-raid card: the raid from `raid-get`, the member's answer, and who's coming
 * from `signup-list` (recruits and up) in the Discord post's layout, open; ranks that can't read
 * the signups get the card's counts. Once it stops taking answers, the page shows the raid's
 * facts, its report, and a `vintage-raid-roster` with the comp from `comp-suggest` (raiders and
 * up); where the member's rank can't read one, the server's refusal becomes a note in its place. Subscribed live through `watchCommand` (`commands:read`
 * via Convex `onUpdate` in production), so another member's signup or a roster lock appears
 * without reloading; falls back to one-shot reads when the client doesn't support `watch`.
 */
export class Page extends FASTElement {
  readonly view = currentView();
  /** Signed-in Friends and up: visitors get the sign-in card; guild raids return not-found to Friends. */
  readonly allowed = canViewRaids(currentSession());
  readonly meId = currentSession()?.memberId ?? '';
  @observable eventId = raidIdFromPath(location.pathname);
  @observable shortCode = raidShortCodeFromPath(location.pathname);
  @observable event: RaidEvent | null = null;
  @observable counts: RaidRosterCounts | null = null;
  @observable mine: Signup | null = null;
  /** `raid-get`'s lock time; undefined from a server older than #192. */
  @observable locksAt: number | undefined = undefined;
  /** How the guild takes attendance (`coordinator-attendance-get`); `signup` until read. */
  @observable guildAttendance = 'signup';
  @observable signups: SignupRow[] = [];
  @observable signupsNote = '';
  @observable comp: RaidRosterComp | null = null;
  @observable compNote = '';
  /** The member's characters (`character-list`), for the card's Switch character. */
  @observable characters: Character[] = [];
  /** `signup-suggest`: who they're likely bringing, and why. */
  @observable guess: SignupGuess | null = null;
  /** Roles the raid is short of, not counting the member (the card marks them). */
  @observable needed: CompRole[] = [];
  /** Active absences for the signed-in member, to show coverage / weekly-late controls. */
  @observable absences: Absence[] = [];
  @observable loaded = false;
  /** `raid-get` found no such raid. */
  @observable missing = false;
  @observable error = '';
  /** Recorded addon export summary (`attendance-list`), when completed and recorded. */
  @observable record: RaidRecord | null = null;
  @observable attendance: RaidAttendance[] = [];
  /** Recorded loot drops (`loot-list`), when completed and recorded. */
  @observable drops: LootDrop[] = [];
  /** The loot council's awards the export brought in (`loot-history`'s `imported`). */
  @observable councilAwards: LootImportedAward[] = [];
  /** Bumped per read, so an older read that finishes last doesn't overwrite a newer one. */
  private reads = 0;
  /** Active live-query subscriptions for this raid, cleared on unmount or raid change. */
  private unsubscribers: Unsubscribe[] = [];
  /** Active live-query subscriptions keyed by the resolved event id (signups, comp, guess). */
  private detailSubs: Unsubscribe[] = [];
  private watchedDetailId = '';
  /** Active live-query subscriptions for a completed raid's attendance and loot report. */
  private reportSubs: Unsubscribe[] = [];
  private watchedReportId = '';
  /** Whether the latest `signup-list` read succeeded: `needed` and the card's signups use it. */
  @observable signupsReadable = false;

  /** A raid still taking answers shows as the home page's next-raid card; others keep the report. */
  @volatile
  get cardView(): boolean {
    return Boolean(this.event && takesAnswers(this.event));
  }

  /** "Barrow Deeps · 10 players", as the home card says it. */
  @volatile
  get placeLine(): string {
    const event = this.event;
    return event ? [instanceLabel(event), playersLabel(event)].filter(Boolean).join(' · ') : '';
  }

  /** The card's counts row, shown when the signups can't be read. */
  @volatile
  get cardCounts(): SignupCounts {
    return this.counts ? signupCounts(this.counts, this.signups) : EMPTY_COUNTS;
  }

  /** The raid's role targets for the post's columns, or null for an event without them. */
  @volatile
  get targets(): ReturnType<typeof targetsOf> | null {
    if (!this.event) return null;
    const targets = targetsOf(this.event, GAME_FLAVOR);
    return hasRoleTargets(targets) ? targets : null;
  }

  /** Whether this session may answer this raid (`friend`+ for open raids, `recruit`+ for guild raids). */
  @volatile
  get signUpAllowed(): boolean {
    return canSignUp(currentSession(), this.event ? accessOf(this.event) : 'guild');
  }

  private get myCoverage() {
    return this.event ? resolveAbsenceCoverage(this.absences, this.event.startsAt) : null;
  }

  @volatile
  get absenceCoverage(): '' | 'away' | 'late' {
    const cov = this.myCoverage?.coverage;
    if (cov === 'away') return 'away';
    return cov ? 'late' : '';
  }

  @volatile
  get absenceReason(): string {
    return this.myCoverage?.coverage === 'away' ? (this.myCoverage.absence?.reason ?? '') : '';
  }

  @volatile
  get weeklyLateMinutes(): number | null {
    const cov = this.myCoverage?.coverage;
    return cov && cov !== 'away' ? cov.lateMinutes : null;
  }

  get main(): Character | null {
    return this.characters.find((c) => c.isMain) ?? this.characters[0] ?? null;
  }

  /** The member's own `signup-list` row, for their place in line. */
  get myRow(): SignupRow | null {
    return this.signups.find((s) => s.memberId === this.meId) ?? null;
  }

  /** "signups lock Sat 6:00 PM EST", as the home card says it; empty without `locksAt`. */
  @volatile
  get lockLine(): string {
    const event = this.event;
    return event
      ? lockLabel(event.status, this.locksAt, Date.now(), preferredTimeZone(), this.optOut)
      : '';
  }

  /** The raid takes attendance opt-out: a guild raid in a guild that counts everyone in. */
  get optOut(): boolean {
    return this.guildAttendance === 'opt-out' && !!this.event && takesImplicit(this.event);
  }

  @volatile
  get facts(): string {
    return this.event ? raidFacts(this.event, preferredTimeZone(), this.lockLine) : '';
  }

  @volatile
  get hasReport(): boolean {
    return this.record !== null || this.drops.length > 0 || this.councilAwards.length > 0;
  }

  @volatile
  get attended(): RaidAttendance[] {
    return this.attendance.filter((a) => !a.stoodBy).sort((a, b) => a.name.localeCompare(b.name));
  }

  @volatile
  get stoodBy(): RaidAttendance[] {
    return this.attendance
      .filter((a) => Boolean(a.stoodBy))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  @volatile
  get attendedLine(): string {
    const total = this.record?.snapshots ?? 0;
    return this.attended
      .map((a) => (total > 0 ? `${a.name} (${a.snapshots}/${total})` : a.name))
      .join(', ');
  }

  @volatile
  get stoodByLine(): string {
    return this.stoodBy.map((a) => a.name).join(', ');
  }

  @volatile
  get reportMeta(): string {
    const rec = this.record;
    if (!rec) return '';
    const parts: string[] = [];
    if (rec.bosses) parts.push(bossesSummary(rec.bosses));
    parts.push(`${rec.snapshots} snapshot${rec.snapshots === 1 ? '' : 's'}`);
    parts.push(`from ${rec.exporter}’s export`);
    return parts.join(' · ');
  }

  connectedCallback(): void {
    super.connectedCallback();
    if (!this.allowed) return;
    this.subscribe();
  }

  disconnectedCallback(): void {
    this.stopWatching();
    super.disconnectedCallback();
  }

  eventIdChanged(): void {
    if (this.$fastController.isConnected && this.allowed) this.subscribe();
  }

  shortCodeChanged(): void {
    if (this.$fastController.isConnected && this.allowed) this.subscribe();
  }

  /** Live clients push updates automatically; one-shot clients re-read after the member answers. */
  onSignupChanged(): void {
    if (!getCommandClient().watch) void this.load();
  }

  private raidLookup(): { eventId: string } | { shortCode: string } | null {
    if (this.eventId) return { eventId: this.eventId };
    if (this.shortCode) return { shortCode: this.shortCode };
    return null;
  }

  private lookupKey(): string {
    return this.eventId ? `id:${this.eventId}` : this.shortCode ? `code:${this.shortCode}` : '';
  }

  private stopWatchingDetails(): void {
    for (const stop of this.detailSubs) stop();
    this.detailSubs = [];
    this.watchedDetailId = '';
  }

  private stopWatchingReport(): void {
    for (const stop of this.reportSubs) stop();
    this.reportSubs = [];
    this.watchedReportId = '';
  }

  private stopWatching(): void {
    for (const stop of this.unsubscribers) stop();
    this.unsubscribers = [];
    this.stopWatchingDetails();
    this.stopWatchingReport();
  }

  private watchReport(eventId: string): void {
    if (this.watchedReportId === eventId) return;
    this.stopWatchingReport();
    this.watchedReportId = eventId;
    const client = getCommandClient();
    this.reportSubs = [
      watchCommand<{ record: RaidRecord | null; attendance: RaidAttendance[] }>(
        client,
        'attendance-list',
        { eventId },
        (att) => {
          if (this.watchedReportId !== eventId) return;
          this.record = att.success ? (att.data?.record ?? null) : null;
          this.attendance = att.success ? (att.data?.attendance ?? []) : [];
        },
        () => {
          if (this.watchedReportId !== eventId) return;
          this.record = null;
          this.attendance = [];
        },
      ),
      watchCommand<LootDrop[]>(
        client,
        'loot-list',
        { eventId },
        (loot) => {
          if (this.watchedReportId !== eventId) return;
          this.drops = loot.success ? (loot.data ?? []) : [];
        },
        () => {
          if (this.watchedReportId !== eventId) return;
          this.drops = [];
        },
      ),
      watchCommand<{ imported: LootImportedAward[] }>(
        client,
        'loot-history',
        { eventId, limit: COUNCIL_AWARDS_SHOWN },
        (history) => {
          if (this.watchedReportId !== eventId) return;
          this.councilAwards = councilAwardsOf(history);
        },
        () => {
          if (this.watchedReportId !== eventId) return;
          this.councilAwards = [];
        },
      ),
    ];
  }

  private updateNeeded(): void {
    this.needed =
      this.event && this.signupsReadable
        ? rolesNeeded(
            this.event,
            this.signups.filter((s) => s.memberId !== this.meId),
            GAME_FLAVOR,
          )
        : [];
  }

  private applyRaid(hasTarget: boolean, got: CommandResult<RaidGet>): void {
    if (!got.success || !got.data) {
      this.missing = got.error?.code === 'RAID_NOT_FOUND' || !hasTarget;
      this.error = this.missing
        ? ''
        : `Couldn’t read the raid: ${got.error?.message ?? 'no answer'}.`;
      this.event = null;
      this.counts = null;
      this.locksAt = undefined;
      this.mine = null;
      this.needed = [];
      this.clearReport();
      return;
    }
    this.missing = false;
    this.error = '';
    this.event = got.data.event;
    this.counts = got.data.counts;
    this.locksAt = got.data.locksAt;
    this.mine = got.data.mine;
    this.updateNeeded();
  }

  private applySignups(list: CommandResult<SignupRow[]>): void {
    this.signupsReadable = list.success;
    this.signups = list.success ? (list.data ?? []) : [];
    this.signupsNote = refusedNote(list, SIGNUPS_NOTE, 'the signups');
    this.updateNeeded();
  }

  private applyComp(comp: CommandResult<CompSuggest>): void {
    this.comp = comp.success && comp.data ? rosterComp(comp.data) : null;
    this.compNote = refusedNote(comp, COMP_NOTE, 'the comp');
  }

  private watchDetails(resolvedId: string, onSignups: () => void, onComp: () => void): void {
    if (this.watchedDetailId === resolvedId) return;
    this.stopWatchingDetails();
    this.watchedDetailId = resolvedId;
    const client = getCommandClient();
    const session = currentSession();
    const subs: Unsubscribe[] = [
      watchCommand<SignupRow[]>(
        client,
        'signup-list',
        { eventId: resolvedId },
        (list) => {
          if (this.watchedDetailId !== resolvedId) return;
          this.applySignups(list);
          onSignups();
        },
        (err) => {
          if (this.watchedDetailId !== resolvedId) return;
          this.signupsReadable = false;
          this.signups = [];
          this.signupsNote = `Couldn’t read the signups: ${err.message}.`;
          this.updateNeeded();
          onSignups();
        },
      ),
      watchCommand<CompSuggest>(
        client,
        'comp-suggest',
        { eventId: resolvedId },
        (comp) => {
          if (this.watchedDetailId !== resolvedId) return;
          this.applyComp(comp);
          onComp();
        },
        (err) => {
          if (this.watchedDetailId !== resolvedId) return;
          this.comp = null;
          this.compNote = `Couldn’t read the comp: ${err.message}.`;
          onComp();
        },
      ),
    ];
    if (canSignUp(session, 'open')) {
      subs.push(
        watchCommand<SignupGuess | null>(
          client,
          'signup-suggest',
          { eventId: resolvedId },
          (guess) => {
            if (this.watchedDetailId !== resolvedId) return;
            this.guess = guess.success ? (guess.data ?? null) : null;
          },
          () => {
            if (this.watchedDetailId !== resolvedId) return;
            this.guess = null;
          },
        ),
      );
    }
    this.detailSubs = subs;
  }

  /** Subscribe live to the raid, its signups, the comp, and the member's character guess. */
  private subscribe(): void {
    this.stopWatching();
    const lookup = this.raidLookup();
    if (!lookup) {
      this.missing = true;
      this.loaded = true;
      return;
    }
    const client = getCommandClient();
    const key = this.lookupKey();
    this.loaded = false;
    let gotRaid = false;
    let gotSignups = false;
    let gotComp = false;
    const markLoaded = () => {
      if (gotRaid && (this.missing || Boolean(this.error) || (gotSignups && gotComp))) {
        this.loaded = true;
      }
    };
    const startDetails = (resolvedId: string) => {
      this.watchDetails(
        resolvedId,
        () => {
          gotSignups = true;
          markLoaded();
        },
        () => {
          gotComp = true;
          markLoaded();
        },
      );
    };

    const subs: Unsubscribe[] = [
      watchCommand<{ attendance: string }>(
        client,
        'coordinator-attendance-get',
        {},
        (result) => {
          this.guildAttendance = attendanceOf(result);
        },
        () => {
          this.guildAttendance = 'signup';
        },
      ),
      watchCommand<RaidGet>(
        client,
        'raid-get',
        lookup,
        (got) => {
          if (this.lookupKey() !== key) return;
          this.applyRaid(true, got);
          if (this.event) {
            startDetails(this.event.id);
            if (this.event.status === 'completed') {
              this.watchReport(this.event.id);
            } else {
              this.stopWatchingReport();
              this.clearReport();
            }
          } else {
            this.stopWatchingDetails();
            this.stopWatchingReport();
            this.clearReport();
          }
          gotRaid = true;
          markLoaded();
        },
        (err) => {
          if (this.lookupKey() !== key) return;
          this.missing = false;
          this.error = `Couldn’t read the raid: ${err.message}.`;
          this.event = null;
          this.counts = null;
          this.locksAt = undefined;
          this.mine = null;
          this.needed = [];
          this.stopWatchingDetails();
          this.stopWatchingReport();
          this.clearReport();
          gotRaid = true;
          markLoaded();
        },
      ),
    ];

    // On `/raids/<id>` we already know the event id, so signups/comp subscribe in parallel immediately.
    if (this.eventId) startDetails(this.eventId);

    const session = currentSession();
    if (canSignUp(session, 'open')) {
      subs.push(
        watchCommand<Character[]>(
          client,
          'character-list',
          {},
          (result) => {
            this.characters = result.success ? (result.data ?? []) : [];
          },
          () => {
            this.characters = [];
          },
        ),
      );
    }

    if (canSignUp(session, 'guild')) {
      subs.push(
        watchCommand<{ absences: Absence[] }>(
          client,
          'absence-list',
          {},
          (result) => {
            this.absences = result.success ? (result.data?.absences ?? []) : [];
          },
          () => {
            this.absences = [];
          },
        ),
      );
    }

    this.unsubscribers = subs;
  }

  /** One-shot read of the raid, its signups, the comp, and the member's likely character. */
  async load(): Promise<void> {
    const read = ++this.reads;
    const lookup = this.raidLookup();
    if (!lookup) {
      this.missing = true;
      this.loaded = true;
      return;
    }
    const client = getCommandClient();
    const key = this.lookupKey();
    const session = currentSession();
    const [got, absences, attendance] = await Promise.all([
      client.read<RaidGet>('raid-get', lookup),
      canSignUp(session, 'guild')
        ? client.read<{ absences: Absence[] }>('absence-list')
        : Promise.resolve(null),
      client.read<{ attendance: string }>('coordinator-attendance-get'),
    ]);
    if (read !== this.reads || this.lookupKey() !== key) return;
    this.guildAttendance = attendanceOf(attendance);
    this.applyRaid(true, got);
    if (!got.success || !got.data) {
      this.loaded = true;
      return;
    }
    const resolvedId = got.data.event.id;
    const [list, comp, guess] = await Promise.all([
      client.read<SignupRow[]>('signup-list', { eventId: resolvedId }),
      client.read<CompSuggest>('comp-suggest', { eventId: resolvedId }),
      canSignUp(session, 'open')
        ? client.read<SignupGuess | null>('signup-suggest', { eventId: resolvedId })
        : Promise.resolve(null),
    ]);
    if (read !== this.reads || this.lookupKey() !== key) return;
    this.loaded = true;
    this.applySignups(list);
    this.applyComp(comp);
    this.guess = guess?.success ? (guess.data ?? null) : null;
    this.absences = absences?.success ? (absences.data?.absences ?? []) : [];
    if (got.data.event.status === 'completed') {
      await this.loadReport(resolvedId, read);
    } else {
      this.clearReport();
    }
  }

  private clearReport(): void {
    this.record = null;
    this.attendance = [];
    this.drops = [];
    this.councilAwards = [];
  }

  private async loadReport(eventId: string, read: number): Promise<void> {
    const client = getCommandClient();
    const [att, loot, history] = await Promise.all([
      client.read<{ record: RaidRecord | null; attendance: RaidAttendance[] }>('attendance-list', {
        eventId,
      }),
      client.read<LootDrop[]>('loot-list', { eventId }),
      client.read<{ imported: LootImportedAward[] }>('loot-history', {
        eventId,
        limit: COUNCIL_AWARDS_SHOWN,
      }),
    ]);
    if (read !== this.reads) return;
    this.record = att.success ? (att.data?.record ?? null) : null;
    this.attendance = att.success ? (att.data?.attendance ?? []) : [];
    this.drops = loot.success ? (loot.data ?? []) : [];
    this.councilAwards = councilAwardsOf(history);
  }

  async loadCharacters(): Promise<void> {
    const result = await getCommandClient().read<Character[]>('character-list');
    this.characters = result.success ? (result.data ?? []) : [];
  }
}

await Page.define({
  name: 'vintage-raid-page',
  template,
  styles: [pageStyles, styles],
});
