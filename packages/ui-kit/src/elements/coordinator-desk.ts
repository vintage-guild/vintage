import {
  attr,
  css,
  FASTElement,
  html,
  observable,
  repeat,
  volatile,
  when,
} from '@lushly-dev/fast-element';
import { command, failure } from '@lushly-dev/fast-element/command.js';
import { brand } from '../brand';
import { getCommandClient } from '../client';
import { ruleLead, ruleWords } from '../labels';
import { describeError, type ElementResult, toElementResult } from '../result';
import { browserTimeZone, isTimeZone } from '../zoned';
import { formatWhen } from './calendar-shared';
import { deskStyles } from './desk-styles';
import type { CoordinatorState } from './officer-strip';

/** The slice of `coordinator-status` → `config` the desk reads (the coordinator's own config). */
export interface CoordinatorDeskConfig {
  signupChannelId: string | null;
  /** Where approved raid rosters go; older servers leave it out, read as the signup channel. */
  rosterChannelId?: string | null;
  opsChannelId: string | null;
  expectedRanks: string[];
  dmReminders: boolean;
  /** Older servers leave it out; read as off. */
  tentativeCheck?: boolean;
  /** Older servers leave it out; read as off. */
  weekPost?: boolean;
  /** How the guild takes attendance; older servers leave it out, read as `signup`. */
  attendance?: AttendanceMode;
  /** The weekly plan post; older servers leave these out, read as the coordinator's defaults. */
  planPost?: boolean;
  planPostDay?: string;
  planPostTime?: string;
  planPostTimeZone?: string | null;
  planPostChannelId?: string | null;
  /** The weekly raid recap; older servers leave these out, read as the coordinator's defaults. */
  recapPost?: boolean;
  recapPostDay?: string;
  recapPostTime?: string;
  recapPostTimeZone?: string | null;
  recapChannelId?: string | null;
  recapApproval?: boolean;
  paused: boolean;
}

/** `signup`: members answer each raid. `opt-out`: the expected ranks are in unless they're out. */
export type AttendanceMode = 'signup' | 'opt-out';

/** The attendance choices, worded for officers. */
const ATTENDANCE_CHOICES: readonly { mode: AttendanceMode; label: string; hint: string }[] = [
  {
    mode: 'signup',
    label: 'Signups',
    hint: 'Members answer each raid’s post, and the bot reminds whoever hasn’t.',
  },
  {
    mode: 'opt-out',
    label: 'Opt-out',
    hint: 'Everyone of the ranks below is in for every guild raid unless they say they’re out or have an absence. No reminders or reminder DMs.',
  },
];

/** The weekly plan post's defaults, as the coordinator reads a config that leaves them out. */
const PLAN_POST_DEFAULTS = { day: 'wed', time: '18:00' } as const;

/** The raid recap's defaults, read the same way. */
const RECAP_DEFAULTS = { day: 'fri', time: '09:00' } as const;

/** A 24-hour `HH:MM`, as `coordinator-config-set` checks `planPostTime`. */
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

/** One upcoming raid from `coordinator-status` → `upcoming`, as the Calendar tab shows it. */
export interface CoordinatorDeskRaid {
  eventId: string;
  name: string;
  startsAt: number;
  status: string;
  done: { rule: string; status: string; at: number | null }[];
  dueNow: string[];
  waiting: { memberId: string; displayName: string }[];
}

/** One `coordinator-log` row, with the raid it belongs to. */
export interface CoordinatorDeskEntry {
  id: string;
  eventId: string;
  raidName: string;
  rule: string;
  status: string;
  detail: string | null;
  /** When it finished, or when it was claimed if it never did. */
  at: number;
  /** For a DM, the member it went to; null otherwise or when they're not on the rolls. */
  who?: string | null;
}

/** The ranks Random can chase, in guild order (identity's `GUILD_RANKS`). */
const RANK_CHOICES: readonly { rank: string; label: string }[] = [
  { rank: 'officer', label: 'Officers' },
  { rank: 'raid-leader', label: 'Raid leaders' },
  { rank: 'raider', label: 'Raiders' },
  { rank: 'ono-raider', label: 'OnO raiders' },
  { rank: 'flex-raider', label: 'Flex raiders' },
  { rank: 'recruit', label: 'Recruits' },
  { rank: 'member', label: 'Members' },
  { rank: 'friend', label: 'Friends' },
];

/** The settings checkboxes, as config fields. */
const TOGGLES = [
  'dmReminders',
  'tentativeCheck',
  'weekPost',
  'planPost',
  'recapPost',
  'recapApproval',
] as const;
type Toggle = (typeof TOGGLES)[number];
/** The settings typed or picked, as desk fields. */
type TextField =
  | 'signupChannel'
  | 'rosterChannel'
  | 'opsChannel'
  | 'attendance'
  | 'planPostDay'
  | 'planPostTime'
  | 'planPostZone'
  | 'planPostChannel'
  | 'recapPostDay'
  | 'recapPostTime'
  | 'recapPostZone'
  | 'recapChannel';

/** The posting channels that differ from the saved config; an empty id is null. */
function changedChannels(
  saved: CoordinatorDeskConfig,
  ids: { signup: string; roster: string; ops: string },
): Record<string, string | null> {
  const channels = [
    ['signupChannelId', ids.signup || null, saved.signupChannelId],
    ['rosterChannelId', ids.roster || null, saved.rosterChannelId ?? null],
    ['opsChannelId', ids.ops || null, saved.opsChannelId],
  ] as const;
  return Object.fromEntries(channels.filter(([, id, was]) => id !== was).map(([k, id]) => [k, id]));
}

/** A Discord channel id, as `coordinator-config-set` checks it. */
const SNOWFLAKE = /^\d{17,20}$/;

/** How long after "Run now" the desk reads again: the tick runs after the command returns. */
export const RUN_REREAD_MS = 5000;

/** A log line, worded. */
interface LogLine {
  entry: CoordinatorDeskEntry;
  when: string;
  what: string;
  flag: string;
}

const logLine = html<LogLine>`
  <li class="${(l) => `entry ${l.entry.status}`}">
    <time datetime="${(l) => new Date(l.entry.at).toISOString()}">${(l) => l.when}</time>
    <span class="what">
      ${(l) => l.what}
      ${when((l) => l.flag, html<LogLine>`<b class="flag">${(l) => l.flag}</b>`)}
    </span>
    ${when((l) => l.entry.detail, html<LogLine>`<small class="why">${(l) => l.entry.detail}</small>`)}
  </li>
`;

const template = html<VintageCoordinatorDesk>`
  <div class="desk wide" part="desk">
    ${when((x) => x.error, html<VintageCoordinatorDesk>`<p class="error" role="alert">${(x) => x.error}</p>`)}
    ${when((x) => x.loading && !x.config, html`<p class="meta">Asking ${() => brand().assistantName} how it’s doing…</p>`)}

    ${when(
      (x) => x.config,
      html<VintageCoordinatorDesk>`
        <section class="${(x) => `state ${x.state}`}" part="state" aria-labelledby="h-state">
          <h2 id="h-state">${(x) => x.headline}</h2>
          <p class="meta">${(x) => x.stateLine}</p>
          ${when(
            (x) => x.canAct,
            html<VintageCoordinatorDesk>`
              <p class="actions">
                ${when(
                  (x) => !x.config?.paused,
                  html<VintageCoordinatorDesk>`<button type="button" ?disabled="${(x) => x.busy}" @click="${(x) => x.pause()}">Pause ${() => brand().assistantName}</button>`,
                )}
                ${when(
                  (x) => x.config?.paused,
                  html<VintageCoordinatorDesk>`<button type="button" class="primary" ?disabled="${(x) => x.busy}" @click="${(x) => x.resume()}">Resume ${() => brand().assistantName}</button>`,
                )}
                <button
                  type="button"
                  ?disabled="${(x) => x.busy || x.state !== 'running'}"
                  @click="${(x) => x.run()}"
                >Run a check now</button>
                <button type="button" ?disabled="${(x) => x.busy}" @click="${(x) => x.testDm()}">Send me test DMs</button>
                <button type="button" ?disabled="${(x) => x.busy}" @click="${(x) => x.$emit('coordinator-changed')}">Refresh</button>
              </p>
            `,
          )}
        </section>

        <p class="status ${(x) => x.statusKind}" part="status" role="status" aria-live="polite">${(x) => x.statusText}</p>

        <form class="settings" part="settings" @submit="${(x, c) => x.submit(c.event)}">
          <h2>Settings</h2>
          <fieldset ?disabled="${(x) => !x.canConfigure || x.busy}">
            <legend>Where ${() => brand().assistantName} posts</legend>
            <div class="field">
              <label for="signup">Signup channel id</label>
              <input
                id="signup"
                inputmode="numeric"
                autocomplete="off"
                :value="${(x) => x.signupChannel}"
                @input="${(x, c) => x.edit('signupChannel', (c.event.target as HTMLInputElement).value)}"
              />
              <small>Signup posts and reminders go here. ${() => brand().assistantName} does nothing until this is set.</small>
            </div>
            <div class="field">
              <label for="roster">Roster channel id</label>
              <input
                id="roster"
                inputmode="numeric"
                autocomplete="off"
                placeholder="The signup channel"
                :value="${(x) => x.rosterChannel}"
                @input="${(x, c) => x.edit('rosterChannel', (c.event.target as HTMLInputElement).value)}"
              />
              <small>Raid rosters go here once they’re approved. Leave it empty to use the signup channel.</small>
            </div>
            <div class="field">
              <label for="ops">Officer channel id</label>
              <input
                id="ops"
                inputmode="numeric"
                autocomplete="off"
                :value="${(x) => x.opsChannel}"
                @input="${(x, c) => x.edit('opsChannel', (c.event.target as HTMLInputElement).value)}"
              />
              <small>The comp digest, the addon import string, and anything that failed. In Discord, turn on Developer Mode, then right-click a channel and choose Copy Channel ID.</small>
            </div>
          </fieldset>
          <fieldset class="attendance" ?disabled="${(x) => !x.canConfigure || x.busy}">
            <legend>How attendance works</legend>
            ${repeat(
              () => ATTENDANCE_CHOICES,
              html<(typeof ATTENDANCE_CHOICES)[number], VintageCoordinatorDesk>`
                <label class="choice">
                  <input
                    type="radio"
                    name="attendance"
                    value="${(a) => a.mode}"
                    :checked="${(a, c) => c.parent.attendance === a.mode}"
                    @change="${(a, c) => c.parent.edit('attendance', a.mode)}"
                  />
                  <span>
                    <span class="label">${(a) => a.label}</span>
                    <small>${(a) => a.hint}</small>
                  </span>
                </label>
              `,
            )}
          </fieldset>
          <fieldset ?disabled="${(x) => !x.canConfigure || x.busy}">
            <legend>${(x) => x.ranksLegend}</legend>
            <div class="ranks">
              ${repeat(
                () => RANK_CHOICES,
                html<(typeof RANK_CHOICES)[number], VintageCoordinatorDesk>`
                  <label class="check">
                    <input
                      type="checkbox"
                      :checked="${(r, c) => c.parent.ranks.includes(r.rank)}"
                      @change="${(r, c) => c.parent.toggleRank(r.rank, (c.event.target as HTMLInputElement).checked)}"
                    />
                    ${(r) => r.label}
                  </label>
                `,
              )}
            </div>
            <label class="check">
              <input
                type="checkbox"
                :checked="${(x) => x.dmReminders}"
                @change="${(x, c) => x.edit('dmReminders', (c.event.target as HTMLInputElement).checked)}"
              />
              DM whoever hasn’t answered at the last reminder
            </label>
            <label class="check">
              <input
                type="checkbox"
                :checked="${(x) => x.tentativeCheck}"
                @change="${(x, c) => x.edit('tentativeCheck', (c.event.target as HTMLInputElement).checked)}"
              />
              DM Tentative signups when the leads get the party draft
            </label>
            <small>Their answer in the DM updates their signup. Members can still turn DMs off for themselves on their own page.</small>
            <label class="check">
              <input
                type="checkbox"
                :checked="${(x) => x.weekPost}"
                @change="${(x, c) => x.edit('weekPost', (c.event.target as HTMLInputElement).checked)}"
              />
              Keep a post of upcoming raids in the signup channel
            </label>
            <small>Its My signups button shows each member their own answers.</small>
          </fieldset>
          <fieldset class="plan-post" ?disabled="${(x) => !x.canConfigure || x.busy}">
            <legend>Weekly plan post</legend>
            <label class="check">
              <input
                type="checkbox"
                :checked="${(x) => x.planPost}"
                @change="${(x, c) => x.edit('planPost', (c.event.target as HTMLInputElement).checked)}"
              />
              Post the week’s plan and who’s out of each raid, once a week
            </label>
            <small>It stays up to date until the next week’s. Write the plan under Weekly plan below.</small>
            <div class="grid">
              <div class="field">
                <label for="plan-day">Day</label>
                <!-- The days are written out so they exist before the value binding runs. -->
                <select
                  id="plan-day"
                  :value="${(x) => x.planPostDay}"
                  @change="${(x, c) => x.edit('planPostDay', (c.event.target as HTMLSelectElement).value)}"
                >
                  <option value="sun">Sunday</option>
                  <option value="mon">Monday</option>
                  <option value="tue">Tuesday</option>
                  <option value="wed">Wednesday</option>
                  <option value="thu">Thursday</option>
                  <option value="fri">Friday</option>
                  <option value="sat">Saturday</option>
                </select>
              </div>
              <div class="field">
                <label for="plan-time">Time</label>
                <input
                  id="plan-time"
                  type="time"
                  :value="${(x) => x.planPostTime}"
                  @input="${(x, c) => x.edit('planPostTime', (c.event.target as HTMLInputElement).value)}"
                />
              </div>
              <div class="field">
                <label for="plan-zone">Time zone</label>
                <input
                  id="plan-zone"
                  list="plan-zones"
                  autocomplete="off"
                  placeholder="The guild’s zone"
                  :value="${(x) => x.planPostZone}"
                  @input="${(x, c) => x.edit('planPostZone', (c.event.target as HTMLInputElement).value)}"
                />
                <datalist id="plan-zones">
                  ${repeat(() => zoneSuggestions(), html<string>`<option value="${(z) => z}"></option>`)}
                </datalist>
              </div>
              <div class="field">
                <label for="plan-channel">Channel id</label>
                <input
                  id="plan-channel"
                  inputmode="numeric"
                  autocomplete="off"
                  placeholder="The signup channel"
                  :value="${(x) => x.planPostChannel}"
                  @input="${(x, c) => x.edit('planPostChannel', (c.event.target as HTMLInputElement).value)}"
                />
              </div>
            </div>
            <small>Leave the zone empty for the guild’s, and the channel empty for the signup channel.</small>
          </fieldset>
          <fieldset class="raid-recap" ?disabled="${(x) => !x.canConfigure || x.busy}">
            <legend>Weekly raid recap</legend>
            <label class="check">
              <input
                type="checkbox"
                :checked="${(x) => x.recapPost}"
                @change="${(x, c) => x.edit('recapPost', (c.event.target as HTMLInputElement).checked)}"
              />
              Post the week’s raids, first kills, and BIS loot
            </label>
            <label class="check">
              <input
                type="checkbox"
                :checked="${(x) => x.recapApproval}"
                @change="${(x, c) => x.edit('recapApproval', (c.event.target as HTMLInputElement).checked)}"
              />
              Wait for an officer to approve each one
            </label>
            <small>Officers get a draft in Discord the day before.</small>
            <div class="grid">
              <div class="field">
                <label for="recap-day">Day</label>
                <select
                  id="recap-day"
                  :value="${(x) => x.recapPostDay}"
                  @change="${(x, c) => x.edit('recapPostDay', (c.event.target as HTMLSelectElement).value)}"
                >
                  <option value="sun">Sunday</option>
                  <option value="mon">Monday</option>
                  <option value="tue">Tuesday</option>
                  <option value="wed">Wednesday</option>
                  <option value="thu">Thursday</option>
                  <option value="fri">Friday</option>
                  <option value="sat">Saturday</option>
                </select>
              </div>
              <div class="field">
                <label for="recap-time">Time</label>
                <input
                  id="recap-time"
                  type="time"
                  :value="${(x) => x.recapPostTime}"
                  @input="${(x, c) => x.edit('recapPostTime', (c.event.target as HTMLInputElement).value)}"
                />
              </div>
              <div class="field">
                <label for="recap-zone">Time zone</label>
                <input
                  id="recap-zone"
                  list="plan-zones"
                  autocomplete="off"
                  placeholder="The guild’s zone"
                  :value="${(x) => x.recapPostZone}"
                  @input="${(x, c) => x.edit('recapPostZone', (c.event.target as HTMLInputElement).value)}"
                />
              </div>
              <div class="field">
                <label for="recap-channel">Channel id</label>
                <input
                  id="recap-channel"
                  inputmode="numeric"
                  autocomplete="off"
                  :value="${(x) => x.recapChannel}"
                  @input="${(x, c) => x.edit('recapChannel', (c.event.target as HTMLInputElement).value)}"
                />
              </div>
            </div>
          </fieldset>
          ${when(
            (x) => x.canConfigure,
            html<VintageCoordinatorDesk>`
              <p class="actions">
                <button type="submit" class="primary" ?disabled="${(x) => x.busy || !x.dirty}">Save settings</button>
                <button type="button" ?disabled="${(x) => x.busy || !x.dirty}" @click="${(x) => x.reset()}">Undo changes</button>
              </p>
            `,
          )}
          ${when(
            (x) => !x.canConfigure,
            html`<p class="note">Officers change ${() => brand().assistantName}’s settings. You can read them here.</p>`,
          )}
        </form>

        <slot name="plan"></slot>

        <section aria-labelledby="h-log">
          <h2 id="h-log">${() => brand().assistantName}’s log</h2>
          ${when((x) => !x.lines.length, html`<p class="note">Nothing logged yet.</p>`)}
          <ol class="log" part="log">${repeat((x) => x.lines, logLine)}</ol>
        </section>
      `,
    )}
  </div>
`;

const styles = css`
  .desk.wide {
    max-inline-size: 60rem;
  }

  h2 {
    margin: 0 0 var(--space-xs);
    font-size: var(--font-size-lg);
    text-wrap: balance;
  }

  section,
  .settings {
    display: grid;
    gap: var(--space-sm);
    min-inline-size: 0;
  }

  .state {
    padding: var(--space-md);
    border: var(--border-width-thin) solid var(--color-border-default);
    border-inline-start: 0.3rem solid var(--color-feedback-success);
    border-radius: 0.5rem;
    background: var(--color-surface-raised);
  }

  .state.paused,
  .state.unconfigured {
    border-inline-start-color: var(--color-accent-primary);
  }

  .log {
    display: grid;
    gap: var(--space-sm);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .entry {
    display: grid;
    grid-template-columns: 11rem minmax(0, 1fr);
    gap: 0.1rem var(--space-sm);
    padding-block: var(--space-xs);
    border-block-end: var(--border-width-thin) solid var(--color-border-default);
    font-size: var(--font-size-sm);
  }

  .entry time {
    color: var(--color-text-secondary);
  }

  .entry .why {
    grid-column: 2;
  }

  @media (max-width: 30rem) {
    .entry {
      grid-template-columns: 1fr;
    }

    .entry .why {
      grid-column: 1;
    }
  }

  .flag {
    margin-inline-start: var(--space-xs);
    font-size: var(--font-size-xs);
    font-weight: var(--font-weight-bold);
    letter-spacing: var(--font-tracking-wide);
    text-transform: uppercase;
    color: var(--color-text-accent);
  }

  .entry.failed .flag {
    color: var(--color-feedback-danger);
  }

  .ranks {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-xs) var(--space-md);
  }

  .check {
    display: inline-flex;
    align-items: center;
    gap: var(--space-xs);
    font-weight: var(--font-weight-regular);
  }

  .choice {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: var(--space-xs);
    align-items: start;
    font-weight: var(--font-weight-regular);
  }

  .choice input {
    margin-block-start: 0.2rem;
  }

  .choice .label {
    display: block;
    font-weight: var(--font-weight-bold);
  }

  .grid {
    display: grid;
    gap: var(--space-sm);
    grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr));
    align-items: start;
  }
`;

/** Every IANA zone the browser knows, for the plan post zone's suggestions. */
function zoneSuggestions(): string[] {
  const intl = Intl as unknown as { supportedValuesOf?: (key: string) => string[] };
  try {
    return intl.supportedValuesOf?.('timeZone') ?? [];
  } catch {
    return [];
  }
}

/**
 * The officers' Bot tab, for Random, the coordinator bot: whether it is running, its settings
 * (attendance mode and the weekly plan post among them), the `plan` slot (the page puts
 * `vintage-weekly-plan` there), then its log with the reason for every entry. Each raid's progress (what it did, what is due,
 * who it is chasing, replacing a signup post) is on the Calendar tab's raids instead. Feed it
 * `coordinator-status` → `config` and the `coordinator-log` rows for the recent raids. Pause,
 * resume, run a check, and send yourself test DMs need `can-act` (leaders); saving the settings needs `can-configure`
 * (officers). After every change it emits `coordinator-changed` so the page reads again.
 *
 * @tagname vintage-coordinator-desk
 * @summary Random's status, settings, and log.
 * @fires coordinator-changed - After an action succeeds, and when Refresh is pressed.
 * @csspart desk - The whole desk.
 * @csspart state - Running, paused, or not set up, with the controls.
 * @csspart status - What just happened.
 * @csspart log - Random's log.
 * @csspart settings - The settings form.
 * @slot plan - The weekly plan, between the settings and the log.
 */
export class VintageCoordinatorDesk extends FASTElement {
  /** `coordinator-status` → `config`; null until it is read. */
  @observable config: CoordinatorDeskConfig | null = null;
  @observable entries: CoordinatorDeskEntry[] = [];
  /** Optional IANA zone for times; the viewer's zone when empty. */
  @attr({ attribute: 'time-zone' }) timeZone = '';
  /** Pause, resume, run a check, and send test DMs (leader tier). */
  @attr({ attribute: 'can-act', mode: 'boolean' }) canAct = false;
  /** Save the settings (officer tier). */
  @attr({ attribute: 'can-configure', mode: 'boolean' }) canConfigure = false;
  @attr({ mode: 'boolean' }) loading = false;
  /** Why the status could not be read. */
  @attr error = '';
  @observable signupChannel = '';
  /** The roster channel id as typed; empty is the signup channel. */
  @observable rosterChannel = '';
  @observable opsChannel = '';
  @observable ranks: string[] = [];
  @observable dmReminders = true;
  @observable tentativeCheck = false;
  @observable weekPost = false;
  @observable attendance: AttendanceMode = 'signup';
  @observable planPost = false;
  @observable planPostDay: string = PLAN_POST_DEFAULTS.day;
  @observable planPostTime: string = PLAN_POST_DEFAULTS.time;
  /** The plan post's zone as typed; empty is the guild's zone. */
  @observable planPostZone = '';
  /** The plan post's channel id as typed; empty is the signup channel. */
  @observable planPostChannel = '';
  @observable recapPost = false;
  @observable recapApproval = true;
  @observable recapPostDay: string = RECAP_DEFAULTS.day;
  @observable recapPostTime: string = RECAP_DEFAULTS.time;
  /** The recap's zone as typed; empty is the guild's zone. */
  @observable recapPostZone = '';
  /** The announcement channel id as typed; the recap needs one. */
  @observable recapChannel = '';
  @observable dirty = false;
  @observable busy = false;
  @observable statusText = '';
  @observable statusKind: 'idle' | 'error' | 'success' = 'idle';
  private reread: ReturnType<typeof setTimeout> | undefined;

  configChanged(): void {
    if (!this.dirty) this.reset();
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    clearTimeout(this.reread);
  }

  private get zone(): string {
    return this.timeZone || browserTimeZone();
  }

  @volatile
  get state(): CoordinatorState {
    if (!this.config) return 'unknown';
    if (this.config.paused) return 'paused';
    return this.config.signupChannelId ? 'running' : 'unconfigured';
  }

  @volatile
  get headline(): string {
    const name = brand().assistantName;
    if (this.state === 'paused') return `${name} is paused`;
    if (this.state === 'unconfigured') return `${name} isn’t set up`;
    return `${name} is running`;
  }

  @volatile
  get stateLine(): string {
    if (this.state === 'paused') {
      return 'Nothing is posted, reminded, or locked until it resumes. What came due meanwhile goes out on the next check.';
    }
    if (this.state === 'unconfigured') {
      return this.canConfigure
        ? 'Give it a signup channel below and it starts on its next check.'
        : 'An officer needs to give it a signup channel before it posts anything.';
    }
    return 'It checks every few minutes. Each raid’s progress is on the Calendar tab.';
  }

  /** Opt-out counts the ranks in rather than chasing them. */
  @volatile
  get ranksLegend(): string {
    return this.attendance === 'opt-out'
      ? `Who ${brand().assistantName} counts in`
      : `Whose answers ${brand().assistantName} chases`;
  }

  @volatile
  get lines(): LogLine[] {
    return [...this.entries]
      .sort((a, b) => b.at - a.at)
      .map((entry) => {
        const lead = ruleLead(entry.rule);
        return {
          entry,
          when: formatWhen(entry.at, this.zone),
          // A note that already names the member (a DM's "Sent to …") keeps the line short.
          what: `${ruleWords(entry.rule)}${lead ? ` (${lead})` : ''} · ${entry.raidName}${entry.who && !entry.detail?.includes(entry.who) ? ` · ${entry.who}` : ''}`,
          flag: entry.status === 'sent' ? '' : entry.status,
        };
      });
  }

  /** Put the settings form back to the saved config. */
  reset(): void {
    this.signupChannel = this.config?.signupChannelId ?? '';
    this.rosterChannel = this.config?.rosterChannelId ?? '';
    this.opsChannel = this.config?.opsChannelId ?? '';
    this.ranks = [...(this.config?.expectedRanks ?? [])];
    this.dmReminders = this.config?.dmReminders ?? true;
    this.tentativeCheck = this.config?.tentativeCheck ?? false;
    this.weekPost = this.config?.weekPost ?? false;
    this.attendance = this.config?.attendance ?? 'signup';
    this.planPost = this.config?.planPost ?? false;
    this.planPostDay = this.config?.planPostDay ?? PLAN_POST_DEFAULTS.day;
    this.planPostTime = this.config?.planPostTime ?? PLAN_POST_DEFAULTS.time;
    this.planPostZone = this.config?.planPostTimeZone ?? '';
    this.planPostChannel = this.config?.planPostChannelId ?? '';
    this.resetRecap();
    this.dirty = false;
  }

  private resetRecap(): void {
    this.recapPost = this.config?.recapPost ?? false;
    this.recapApproval = this.config?.recapApproval ?? true;
    this.recapPostDay = this.config?.recapPostDay ?? RECAP_DEFAULTS.day;
    this.recapPostTime = this.config?.recapPostTime ?? RECAP_DEFAULTS.time;
    this.recapPostZone = this.config?.recapPostTimeZone ?? '';
    this.recapChannel = this.config?.recapChannelId ?? '';
  }

  edit(field: TextField, value: string): void;
  edit(field: Toggle, value: boolean): void;
  edit(field: TextField | Toggle, value: string | boolean): void {
    if (TOGGLES.includes(field as Toggle)) this[field as Toggle] = value as boolean;
    else if (field === 'attendance') this.attendance = value as AttendanceMode;
    else this[field as Exclude<TextField, 'attendance'>] = value as string;
    this.dirty = true;
  }

  toggleRank(rank: string, on: boolean): void {
    const rest = this.ranks.filter((r) => r !== rank);
    this.ranks = on
      ? RANK_CHOICES.map((c) => c.rank).filter((r) => r === rank || rest.includes(r))
      : rest;
    this.dirty = true;
  }

  submit(event: Event): void {
    event.preventDefault();
    void this.save();
  }

  /** The fields that differ from the saved config, or why the form can't be saved. */
  private patch(): { input: Record<string, unknown> } | { problem: string } {
    const saved = this.config;
    if (!saved) return { problem: 'The settings haven’t loaded yet' };
    const signup = this.signupChannel.trim();
    const roster = this.rosterChannel.trim();
    const ops = this.opsChannel.trim();
    const planChannel = this.planPostChannel.trim();
    for (const [label, id] of [
      ['signup channel', signup],
      ['roster channel', roster],
      ['officer channel', ops],
      ['plan post channel', planChannel],
      ['raid recap channel', this.recapChannel.trim()],
    ] as const) {
      if (id && !SNOWFLAKE.test(id)) {
        return { problem: `The ${label} id should be 17 to 20 digits, copied from Discord` };
      }
    }
    if (!this.ranks.length)
      return { problem: `Pick at least one rank for ${brand().assistantName} to chase` };
    const input: Record<string, unknown> = changedChannels(saved, { signup, roster, ops });
    if (this.ranks.join() !== saved.expectedRanks.join()) input.expectedRanks = this.ranks;
    const plan = this.planPostPatch(saved, planChannel);
    if ('problem' in plan) return plan;
    const recap = this.recapPatch(saved);
    if ('problem' in recap) return recap;
    return { input: { ...input, ...plan.input, ...recap.input, ...this.changedToggles(saved) } };
  }

  /** The raid recap's day, time, zone, and channel that differ from the saved config. */
  private recapPatch(
    saved: CoordinatorDeskConfig,
  ): { input: Record<string, unknown> } | { problem: string } {
    const time = this.recapPostTime.trim();
    const zone = this.recapPostZone.trim();
    const channel = this.recapChannel.trim();
    if (!CLOCK.test(time)) return { problem: 'Give the raid recap a time, like 09:00' };
    if (zone && !isTimeZone(zone)) {
      return { problem: 'Use a time zone from the list, like America/Chicago, or leave it empty' };
    }
    if (this.recapPost && !channel) return { problem: 'Give the raid recap a channel to post in' };
    const form: Record<string, string | null> = {
      recapPostDay: this.recapPostDay,
      recapPostTime: time,
      recapPostTimeZone: zone || null,
      recapChannelId: channel || null,
    };
    const was: Record<string, string | null> = {
      recapPostDay: saved.recapPostDay ?? RECAP_DEFAULTS.day,
      recapPostTime: saved.recapPostTime ?? RECAP_DEFAULTS.time,
      recapPostTimeZone: saved.recapPostTimeZone ?? null,
      recapChannelId: saved.recapChannelId ?? null,
    };
    return { input: Object.fromEntries(Object.entries(form).filter(([k, v]) => v !== was[k])) };
  }

  /**
   * Attendance and the plan post's day, time, zone, and channel that differ from the saved config
   * (an older server leaves them out: read as the coordinator's defaults).
   */
  private planPostPatch(
    saved: CoordinatorDeskConfig,
    channel: string,
  ): { input: Record<string, unknown> } | { problem: string } {
    const time = this.planPostTime.trim();
    const zone = this.planPostZone.trim();
    if (!CLOCK.test(time)) return { problem: 'Give the plan post a time, like 18:00' };
    if (zone && !isTimeZone(zone)) {
      return { problem: 'Use a time zone from the list, like America/Chicago, or leave it empty' };
    }
    const form: Record<string, string | null> = {
      attendance: this.attendance,
      planPostDay: this.planPostDay,
      planPostTime: time,
      planPostTimeZone: zone || null,
      planPostChannelId: channel || null,
    };
    const was: Record<string, string | null> = {
      attendance: saved.attendance ?? 'signup',
      planPostDay: saved.planPostDay ?? PLAN_POST_DEFAULTS.day,
      planPostTime: saved.planPostTime ?? PLAN_POST_DEFAULTS.time,
      planPostTimeZone: saved.planPostTimeZone ?? null,
      planPostChannelId: saved.planPostChannelId ?? null,
    };
    return { input: Object.fromEntries(Object.entries(form).filter(([k, v]) => v !== was[k])) };
  }

  /** The checkboxes that differ from the saved config (an older server leaves the newer ones out). */
  private changedToggles(saved: CoordinatorDeskConfig): Record<string, boolean> {
    const was: Record<Toggle, boolean> = {
      dmReminders: saved.dmReminders,
      tentativeCheck: saved.tentativeCheck ?? false,
      weekPost: saved.weekPost ?? false,
      planPost: saved.planPost ?? false,
      recapPost: saved.recapPost ?? false,
      recapApproval: saved.recapApproval ?? true,
    };
    const changed: Record<string, boolean> = {};
    for (const key of TOGGLES) {
      if (this[key] !== was[key]) changed[key] = this[key];
    }
    return changed;
  }

  @command('vintage.coordinator-config-save', {
    label: `Save ${brand().assistantName}’s settings`,
    description: `Save the channels, how attendance works, the ranks ${brand().assistantName} chases, DM reminders, the Tentative check, the week post, the weekly plan post, and the weekly raid recap as the form shows them.`,
    category: 'Officers',
  })
  async save(): Promise<ElementResult<unknown>> {
    if (!this.canConfigure) {
      return failure({
        code: 'COMMAND_DISABLED',
        message: `Officers change ${brand().assistantName}’s settings`,
      });
    }
    const patch = this.patch();
    if ('problem' in patch) {
      this.say('error', `${patch.problem}.`);
      return failure({ code: 'VALIDATION_ERROR', message: patch.problem });
    }
    if (!Object.keys(patch.input).length) {
      this.dirty = false;
      return failure({ code: 'COMMAND_DISABLED', message: 'Nothing changed' });
    }
    return this.act(
      'coordinator-config-set',
      patch.input,
      `Saved. ${brand().assistantName} uses them from its next check.`,
      () => {
        this.dirty = false;
      },
    );
  }

  @command('vintage.coordinator-pause', {
    label: `Pause ${brand().assistantName}`,
    description: `Stop ${brand().assistantName} posting, reminding, and locking until it is resumed.`,
    category: 'Officers',
  })
  async pause(): Promise<ElementResult<unknown>> {
    return this.act(
      'coordinator-pause',
      {},
      `Paused. ${brand().assistantName} won’t post or remind until you resume it.`,
    );
  }

  @command('vintage.coordinator-resume', {
    label: `Resume ${brand().assistantName}`,
    description: `Restart ${brand().assistantName}; anything that came due while it was paused goes out on its next check.`,
    category: 'Officers',
  })
  async resume(): Promise<ElementResult<unknown>> {
    return this.act(
      'coordinator-resume',
      {},
      'Running again. Anything that came due goes out on the next check.',
    );
  }

  @command('vintage.coordinator-run', {
    label: 'Run a check now',
    description: `Have ${brand().assistantName} check now instead of waiting a few minutes. Nothing is sent twice.`,
    category: 'Officers',
  })
  async run(): Promise<ElementResult<unknown>> {
    return this.act(
      'coordinator-run',
      {},
      `${brand().assistantName} is checking now. The log catches up in a few seconds.`,
      () => {
        clearTimeout(this.reread);
        this.reread = setTimeout(() => this.$emit('coordinator-changed'), RUN_REREAD_MS);
      },
    );
  }

  @command('vintage.coordinator-test-dm', {
    label: 'Send me test DMs',
    description:
      'DM yourself the next raid’s reminder DM and Tentative check, marked as a test, to see what members get.',
    category: 'Officers',
  })
  async testDm(): Promise<ElementResult<unknown>> {
    return this.act(
      'coordinator-test-dm',
      {},
      'Check your Discord DMs in a few seconds. The log shows them too.',
      () => {
        clearTimeout(this.reread);
        this.reread = setTimeout(() => this.$emit('coordinator-changed'), RUN_REREAD_MS);
      },
    );
  }

  /** Run a leader or officer command, say how it went, and have the page read again. */
  private async act(
    name: string,
    input: Record<string, unknown>,
    done: string,
    after?: () => void,
  ): Promise<ElementResult<unknown>> {
    if (name !== 'coordinator-config-set' && !this.canAct) {
      return failure({
        code: 'COMMAND_DISABLED',
        message: `Raid leaders and officers run ${brand().assistantName}`,
      });
    }
    if (this.busy) return failure({ code: 'COMMAND_DISABLED', message: 'Busy' });
    this.busy = true;
    try {
      const result = toElementResult(await getCommandClient().run(name, input));
      if (!result.success) {
        this.say('error', describeError(result));
        return result;
      }
      after?.();
      this.say('success', done);
      this.$emit('coordinator-changed');
      return result;
    } finally {
      this.busy = false;
    }
  }

  private say(kind: 'idle' | 'error' | 'success', text: string): void {
    this.statusKind = kind;
    this.statusText = text;
  }
}

if (!customElements.get('vintage-coordinator-desk')) {
  await VintageCoordinatorDesk.define({
    name: 'vintage-coordinator-desk',
    template,
    styles: [deskStyles, styles],
  });
}
