import {
  css,
  FASTElement,
  html,
  observable,
  repeat,
  volatile,
  when,
} from '@lushly-dev/fast-element';
import type { CoordinatorAction } from '@vintage/coordinator/contract';
import type { CommandResult } from '@vintage/guild-kit';
import { type Tier, tierAllows } from '@vintage/guild-kit/tiers';
import type { KillLogEntry, Progress } from '@vintage/progress/contract';
import {
  accessOf,
  asRostered,
  buffsFor,
  eventTemplate,
  type RaidEvent,
  SCHEDULE_AHEAD_DAYS,
  type Schedule,
  type Signup,
  targetsOf,
} from '@vintage/raids/contract';
import type { GuildProfile, GuildTheme, Recruiting } from '@vintage/site/contract';
import { readCoordinatorLog } from '../coordinator-log';
import '@vintage/ui-kit/elements/agent-panel';
import '@vintage/ui-kit/elements/application-questions';
import '@vintage/ui-kit/elements/applications-desk';
import '@vintage/ui-kit/elements/calendar-desk';
import '@vintage/ui-kit/elements/calendar-forms';
import '@vintage/ui-kit/elements/coordinator-desk';
import '@vintage/ui-kit/elements/guild-profile-desk';
import '@vintage/ui-kit/elements/guild-theme-desk';
import '@vintage/ui-kit/elements/polls-desk';
import '@vintage/ui-kit/elements/progress-desk';
import '@vintage/ui-kit/elements/recruiting-desk';
import '@vintage/ui-kit/elements/roster-desk';
import '@vintage/ui-kit/elements/sign-in-card';
import '@vintage/ui-kit/elements/tonight';
import '@vintage/ui-kit/elements/weekly-plan';
import '@vintage/ui-kit/elements/raid-groups';
import '@vintage/ui-kit/elements/raid-recap';
import { brand } from '@vintage/ui-kit/brand';
import { getCommandClient, type Unsubscribe, watchCommand } from '@vintage/ui-kit/client';
import {
  type AgentPanelContext,
  STARTER_PROMPTS,
} from '@vintage/ui-kit/elements/agent-panel-model';
import type { ApplicationsDeskRow } from '@vintage/ui-kit/elements/applications-desk';
import type { ApplyQuestion } from '@vintage/ui-kit/elements/apply-form';
import type { CalendarRaid, CalendarSchedule } from '@vintage/ui-kit/elements/calendar-shared';
import type {
  CoordinatorDeskConfig,
  CoordinatorDeskEntry,
  CoordinatorDeskRaid,
} from '@vintage/ui-kit/elements/coordinator-desk';
import type { PollsDeskPoll, PollsDeskResults } from '@vintage/ui-kit/elements/polls-desk';
import type { RaidGroupOption, RaidGroupRow } from '@vintage/ui-kit/elements/raid-groups';
import type { RaidRecapPreview, RecapWeekChoice } from '@vintage/ui-kit/elements/raid-recap';
import type { RosterDeskMember, RosterDeskRoles } from '@vintage/ui-kit/elements/roster-desk';
import type {
  TonightBuff,
  TonightRaid,
  TonightRecentRaid,
  TonightSignup,
  TonightTargets,
  TonightWaiting,
} from '@vintage/ui-kit/elements/tonight';
import type { PlanWeekChoice, WeeklyPlanPreview } from '@vintage/ui-kit/elements/weekly-plan';
import { calendarRaid, type RaidListRow } from '../calendar';
import { formatDateTime, formatMonthDay, formatWeekday, preferredTimeZone } from '../dates';
import { GAME_FLAVOR } from '../game-flavor';
import { applyGuildTheme } from '../guild-theme';
import { markCurrentLink } from '../nav';
import {
  type OfficerSection,
  type OfficerTabId,
  officerEventFromUrl,
  officerEventHref,
  officerTabHref,
  sectionFromUrl,
  tabFromUrl as sectionTab,
} from '../officer-sections';
import { raidHref } from '../raids';
import { canSignIn, currentSession } from '../session';
import { currentView } from '../view';
import { pageStyles } from './page-styles';

/** Whether Random's side panel is open, for this browser tab. */
const ASSISTANT_KEY = 'vintage:agent-open';

function readAssistantOpen(): boolean {
  try {
    return sessionStorage.getItem(ASSISTANT_KEY) === '1';
  } catch {
    return false;
  }
}

/** The raids an export can be checked against: the last week and the next day, as Discord offers. */
const EXPORT_BEHIND_MS = 7 * 86_400_000;
const EXPORT_AHEAD_MS = 86_400_000;

/**
 * The quarters' tabs, by job rather than by module (docs/features/active/role-aware-views).
 * A tab not built yet lists what it will hold and stays disabled until it is.
 */
const TABS = [
  { id: 'tonight', label: 'Tonight', ready: true, hint: '' },
  { id: 'calendar', label: 'Calendar', ready: true, hint: '' },
  { id: 'coordinator', label: 'Bot', ready: true, hint: '' },
  { id: 'roles', label: 'Discord roles', ready: true, hint: '' },
  { id: 'guild', label: 'Guild', ready: true, hint: '' },
  { id: 'theme', label: 'Theme', ready: true, hint: '' },
  { id: 'recruiting', label: 'Recruiting', ready: true, hint: '' },
  { id: 'applications', label: 'Applications', ready: true, hint: '' },
  { id: 'polls', label: 'Polls', ready: true, hint: '' },
  { id: 'progress', label: 'Progress', ready: true, hint: '' },
] as const;

type Tab = (typeof TABS)[number];
type TabId = OfficerTabId;

/**
 * The tab an address opens: `?tab=` when its section has it, else the section's first. A bare
 * `/officers` takes the section holding `?tab=` (src/officer-sections.ts).
 */
export function tabFromUrl(search: string, pathname = '/officers'): TabId {
  return sectionTab(search, sectionFromUrl(pathname, search));
}

/** One row of `poll-list`: the poll, its frozen result once closed, and the ballot count. */
type PollRow = Omit<PollsDeskPoll, 'results'> & { results: PollsDeskResults | null };

/** One row of `raid-list`. */
type RaidRow = RaidListRow;

/** How far back and ahead the Calendar tab reads: last month, and every raid recurring events make. */
const CALENDAR_BEHIND_MS = 31 * 86_400_000;
const CALENDAR_AHEAD_MS = (SCHEDULE_AHEAD_DAYS + 1) * 86_400_000;

export { calendarRaid };

/** A `schedule-list` row as the calendar desk reads it. */
export function calendarSchedule(s: Schedule): CalendarSchedule {
  return {
    id: s.id,
    name: s.name,
    instance: s.instance,
    kind: s.kind,
    access: accessOf(s),
    size: s.size,
    raidTypeId: s.raidTypeId ?? null,
    parts: s.parts ?? null,
    difficulty: s.difficulty ?? null,
    keystoneLevel: s.keystoneLevel ?? null,
    roleTargets: s.roleTargets,
    recurrence: { ...s.recurrence, weekdays: [...s.recurrence.weekdays] },
    durationMinutes: s.durationMinutes,
    timings: { ...s.timings, reminderHours: [...s.timings.reminderHours] },
    notes: s.notes ?? null,
  };
}

/** How far back the Bot tab reads its log: the raids of the last week, after they started. */
const LOG_BEHIND_MS = 7 * 86_400_000;

/** `coordinator-status` as the Bot and Calendar tabs read it. */
interface CoordinatorStatus {
  config: CoordinatorDeskConfig;
  upcoming: CoordinatorDeskRaid[];
}

/**
 * A `coordinator-log` row as the Bot tab's log reads it. A DM's target is a member id, so
 * `names` (member id → display name) turns it into who got it.
 */
export function coordinatorEntry(
  action: CoordinatorAction,
  raidName: string,
  names: ReadonlyMap<string, string> = new Map(),
): CoordinatorDeskEntry {
  return {
    id: action.id,
    eventId: action.eventId,
    raidName,
    rule: action.rule,
    status: action.status,
    detail: action.detail,
    at: action.finishedAt ?? action.claimedAt,
    who: names.get(action.target) ?? null,
  };
}

/** The slice of `coordinator-status` Tonight reads. */
interface StatusData {
  upcoming: { eventId: string; waiting: { memberId: string; displayName: string }[] }[];
}

/** The slice of an `armory-guild-roster` entry the Comp card reads: whose professions are whose. */
interface RosterProfessions {
  characterId: string | null;
  professions: { name: string }[];
}

/** Members with a tank or healer character, and anyone already a group's regular, by name. */
function coreChoices(
  members: readonly { id: string; displayName: string }[],
  characters: readonly { memberId: string; role: string; alsoRoles?: string[] }[],
  groups: readonly RaidGroupRow[],
): RaidGroupOption[] {
  const holds = (role: string) => role === 'tank' || role === 'healer';
  const core = new Set([
    ...characters
      .filter((c) => [c.role, ...(c.alsoRoles ?? [])].some(holds))
      .map((c) => c.memberId),
    ...groups.flatMap((g) => g.coreMemberIds),
  ]);
  return members
    .filter((m) => core.has(m.id))
    .map((m) => ({ id: m.id, name: m.displayName }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The slice of a `character-list` entry the Tonight board reads: each member's main character
 * for the waiting card, and every character's roles for the spec picker.
 */
interface CharacterRow {
  id: string;
  memberId: string;
  class: string;
  role: string | null;
  alsoRoles?: string[];
  isMain: boolean;
}

/**
 * A signup as the Tonight board shows it: the roster's spec and role when a leader changed them
 * (#411), with what the player signed up as alongside. The signup itself stays as they answered.
 */
function asTonightSignup(s: Signup): TonightSignup {
  const played = asRostered(s);
  return played === s ? s : { ...played, signedUpSpec: s.spec, signedUpRole: s.role };
}

/**
 * Every buff the board shows, for a raid (`eventTemplate` asks for buffs only for raids). The
 * board checks each against who's seated: raid-wide on the Buffs card, party-only per group.
 */
function buffsFrom(event: RaidEvent): TonightBuff[] {
  if (!eventTemplate(event, GAME_FLAVOR).requirements?.length) return [];
  return buffsFor(GAME_FLAVOR).map((r) => ({
    id: r.id,
    label: r.label,
    category: r.category,
    scope: r.scope,
    slot: r.slot,
    providers: r.providers.map((p) => ({ ...p })),
    count: r.count,
    spellId: r.spellId,
  }));
}

const template = html<Page>`
  <div class="page wide">
    <header class="head">
      <div class="title">
        <span class="eyebrow">Officers’ quarters</span>
        <h1>${(x) => x.section.label}</h1>
      </div>
      ${when(
        (x) => x.allowed,
        html<Page>`
          <button
            type="button"
            class="ask"
            aria-expanded="${(x) => String(x.assistantOpen)}"
            aria-keyshortcuts="Alt+A"
            title="Alt+A"
            @click="${(x) => x.toggleAssistant()}"
          >${(x) => `${x.assistantOpen ? 'Hide' : 'Ask'} ${brand().assistantName}`}</button>
        `,
      )}
    </header>

    ${when(
      (x) => !x.allowed,
      html<Page>`
        ${when(
          () => !currentSession(),
          html`
            <vintage-sign-in-card heading="Officers only" ?available="${() => canSignIn()}">
              Sign in with Discord. The quarters open to raid leaders and officers.
            </vintage-sign-in-card>
          `,
        )}
        ${when(
          () => currentSession(),
          html`<p class="lead">This room is for raid leaders and officers. Your rank doesn’t open it; ask an officer if that’s wrong.</p>`,
        )}
      `,
    )}

    ${when(
      (x) => x.allowed,
      html<Page>`
        <div class="room ${(x) => (x.assistantOpen ? 'with-panel' : '')}">
        <div class="work">
        ${when(
          (x) => x.sectionTabs.length > 1,
          html<Page>`
        <nav class="tabs" aria-label="${(x) => x.section.label}">
          ${repeat(
            (x) => x.sectionTabs,
            html<Tab>`
              <button
                type="button"
                class="tab"
                aria-current="${(t, c) => (t.id === (c.parent as Page).tab ? 'page' : 'false')}"
                ?disabled="${(t) => !t.ready}"
                title="${(t) => (t.ready ? '' : `Coming: ${t.hint}`)}"
                @click="${(t, c) => (c.parent as Page).select(t.id)}"
              >${(t) => t.label}${(t) => (t.ready ? '' : ' · soon')}</button>
            `,
          )}
          ${repeat(
            (x) => x.section.links ?? [],
            html<{
              label: string;
              path: string;
            }>`<a class="tab" href="${(l) => l.path}">${(l) => l.label}</a>`,
          )}
        </nav>
          `,
        )}

        ${when(
          (x) => x.tab === 'polls',
          html<Page>`
            <vintage-polls-desk
              time-zone="${() => preferredTimeZone() ?? ''}"
              :polls="${(x) => x.polls}"
              @polls-changed="${(x) => x.loadPolls()}"
            ></vintage-polls-desk>
            ${when(
              (x) => x.pollsError,
              html<Page>`<p class="error" role="alert">${(x) => x.pollsError}</p>`,
            )}
          `,
        )}

        ${when(
          (x) => x.tab === 'calendar',
          html<Page>`
            <vintage-calendar-desk
              time-zone="${() => preferredTimeZone() ?? ''}"
              ?can-edit="${(x) => x.canLead}"
              ?loading="${(x) => !x.calendarLoaded}"
              error="${(x) => x.calendarError}"
              :raids="${(x) => x.calendarRaids}"
              :schedules="${(x) => x.calendarSchedules}"
              :bot="${(x) => x.calendarBot}"
              @calendar-changed="${(x) => x.loadCalendar()}"
            ></vintage-calendar-desk>
          `,
        )}

        ${when(
          (x) => x.tab === 'coordinator',
          html<Page>`
            <vintage-coordinator-desk
              time-zone="${() => preferredTimeZone() ?? ''}"
              ?can-act="${(x) => x.canLead}"
              ?can-configure="${(x) => x.canEditRecruiting}"
              ?loading="${(x) => !x.coordinatorLoaded}"
              error="${(x) => x.coordinatorError}"
              :config="${(x) => x.coordinatorConfig}"
              :entries="${(x) => x.coordinatorEntries}"
              @coordinator-changed="${(x) => x.loadCoordinator()}"
            >
              <vintage-weekly-plan
                slot="plan"
                time-zone="${() => preferredTimeZone() ?? ''}"
                week="${(x) => x.planWeek}"
                ?can-edit="${(x) => x.canEditRecruiting}"
                ?loading="${(x) => !x.planLoaded}"
                error="${(x) => x.planError}"
                :preview="${(x) => x.planPreview}"
                @plan-week-changed="${(x, c) => x.showPlanWeek((c.event as CustomEvent<PlanWeekChoice>).detail)}"
                @plan-changed="${(x) => x.loadPlan()}"
              ></vintage-weekly-plan>
              <vintage-raid-recap
                slot="plan"
                time-zone="${() => preferredTimeZone() ?? ''}"
                week="${(x) => x.recapWeek}"
                ?can-edit="${(x) => x.canEditRecruiting}"
                ?loading="${(x) => !x.recapLoaded}"
                error="${(x) => x.recapError}"
                :preview="${(x) => x.recapPreview}"
                :groups="${(x) => x.raidGroups}"
                @recap-week-changed="${(x, c) => x.showRecapWeek((c.event as CustomEvent<RecapWeekChoice>).detail)}"
                @recap-changed="${(x) => x.loadRecap()}"
              ></vintage-raid-recap>
              <vintage-raid-groups
                slot="plan"
                ?can-edit="${(x) => x.canEditRecruiting}"
                ?loading="${(x) => !x.raidGroupsLoaded}"
                error="${(x) => x.raidGroupsError}"
                :groups="${(x) => x.raidGroups}"
                :schedules="${(x) => x.raidGroupSchedules}"
                :members="${(x) => x.raidGroupMembers}"
                @raid-groups-changed="${(x) => x.reloadRaidGroups()}"
              ></vintage-raid-groups>
            </vintage-coordinator-desk>
          `,
        )}

        ${when(
          (x) => x.tab === 'roles',
          html<Page>`
            <vintage-roster-desk
              roles-only
              time-zone="${() => preferredTimeZone() ?? ''}"
              ?can-configure="${(x) => x.canEditRecruiting}"
              ?loading="${(x) => !x.rosterLoaded}"
              error="${(x) => x.rosterError}"
              :members="${(x) => x.rosterMembers}"
              :roles="${(x) => x.rosterRoles}"
              @roster-changed="${(x) => x.loadRoster()}"
            ></vintage-roster-desk>
          `,
        )}

        ${when(
          (x) => x.tab === 'progress',
          html<Page>`
            <vintage-progress-desk
              time-zone="${() => preferredTimeZone() ?? ''}"
              ?can-record="${(x) => x.canLead}"
              ?can-remove="${(x) => x.canEditRecruiting}"
              ?loading="${(x) => !x.progressLoaded}"
              error="${(x) => x.progressError}"
              :raids="${(x) => x.progress?.raids ?? []}"
              :latest="${(x) => x.progress?.latest ?? null}"
              :kills="${(x) => x.progressKills}"
              ?open="${(x) => x.progress?.open ?? false}"
              opens-on="${(x) => x.progress?.opensOn ?? ''}"
              @progress-changed="${(x) => x.loadProgress()}"
            ></vintage-progress-desk>
          `,
        )}

        ${when(
          (x) => x.tab === 'recruiting',
          html<Page>`
            <vintage-recruiting-desk
              time-zone="${() => preferredTimeZone() ?? ''}"
              ?can-edit="${(x) => x.canEditRecruiting}"
              :recruiting="${(x) => x.recruiting}"
              :error="${(x) => x.recruitingError}"
              @recruiting-changed="${(x) => x.loadRecruiting()}"
            ></vintage-recruiting-desk>
          `,
        )}

        ${when(
          (x) => x.tab === 'applications',
          html<Page>`
            <vintage-applications-desk
              :applications="${(x) => x.applications}"
              error="${(x) => x.applicationsError}"
              @applications-changed="${(x) => x.loadApplications()}"
            ></vintage-applications-desk>
            ${when(
              (x) => x.canEditRecruiting,
              html<Page>`
                <vintage-application-questions
                  :revision="${(x) => x.applicationRevision}"
                  :questions="${(x) => x.applicationQuestions}"
                  :error="${(x) => x.applicationQuestionsError}"
                  @questions-changed="${(x) => x.loadApplicationQuestions()}"
                ></vintage-application-questions>
              `,
            )}
          `,
        )}

        ${when(
          (x) => x.tab === 'guild',
          html<Page>`
            <vintage-guild-profile-desk
              time-zone="${() => preferredTimeZone() ?? ''}"
              ?can-edit="${(x) => x.canEditRecruiting}"
              :profile="${(x) => x.profile}"
              :error="${(x) => x.profileError}"
              @profile-changed="${(x) => x.loadProfile()}"
            ></vintage-guild-profile-desk>
          `,
        )}

        ${when(
          (x) => x.tab === 'theme',
          html<Page>`
            <vintage-guild-theme-desk
              time-zone="${() => preferredTimeZone() ?? ''}"
              ?can-edit="${(x) => x.canEditRecruiting}"
              :theme="${(x) => x.theme}"
              :error="${(x) => x.themeError}"
              @theme-changed="${(x) => x.loadTheme()}"
            ></vintage-guild-theme-desk>
          `,
        )}

        ${when(
          (x) => x.tab === 'tonight' && x.raids.length > 1,
          html<Page>`
            <label class="picker">
              <span>Raid</span>
              <select @change="${(x, c) => x.pick((c.event.target as HTMLSelectElement).value)}">
                ${repeat(
                  (x) => x.raids,
                  html<
                    RaidRow,
                    Page
                  >`<option value="${(r) => r.event.id}" ?selected="${(r, c) => r.event.id === c.parent.selectedId}">${(r) => raidOption(r.event)}</option>`,
                )}
              </select>
            </label>
          `,
        )}

        ${when(
          (x) => x.tab === 'tonight' && !!x.raid && x.canLead,
          html<Page>`
            <p class="actions" aria-label="Manage this event">
              <button type="button" @click="${(x) => x.editSelectedEvent()}">Move event</button>
              <button type="button" class="danger-outline" @click="${(x) => x.cancelSelectedEvent()}">Cancel event</button>
            </p>
            ${when(
              (x) => x.editingEvent,
              html<Page>`
                <vintage-raid-form
                  default-zone="${() => brand().timeZone}"
                  :now="${() => Date.now()}"
                  :raid="${(x) => x.editingEvent}"
                  @form-submit="${(x, c) => x.saveSelectedEvent((c.event as CustomEvent<{ command: 'raid-update'; input: unknown }>).detail)}"
                  @form-cancel="${(x) => (x.editingEvent = null)}"
                ></vintage-raid-form>
              `,
            )}
            ${when((x) => x.eventActionError, html<Page>`<p class="error" role="alert">${(x) => x.eventActionError}</p>`)}
          `,
        )}

        ${when(
          (x) => x.tab === 'tonight',
          html<Page>`
            <vintage-tonight
              time-zone="${() => preferredTimeZone() ?? ''}"
              ?can-record="${(x) => x.canEditRecruiting}"
              viewer-id="${() => currentSession()?.memberId ?? ''}"
              :raid="${(x) => x.raid}"
              :signups="${(x) => x.boardSignups}"
              :targets="${(x) => x.targets}"
              :buffs="${(x) => x.buffs}"
              :professions="${(x) => x.professions}"
              :waiting="${(x) => x.waitingRows}"
              posts-label="${(x) => x.postsLabel}"
              :recentRaids="${(x) => x.recentRaids}"
              ?loading="${(x) => !x.loaded}"
              @tonight-changed="${(x) => x.onTonightChanged()}"
            ></vintage-tonight>
            ${when(
              (x) => x.raid,
              html<Page>`<p><a href="${(x) => raidHref(x.raid?.id ?? '')}">See this raid as members do</a></p>`,
            )}
            ${when(
              (x) => x.loadError,
              html<Page>`<p class="error" role="alert">${(x) => x.loadError}</p>`,
            )}
          `,
        )}
        </div>
        ${when(
          (x) => x.assistantOpen,
          html<Page>`
            <aside class="assist" aria-label="${() => `${brand().assistantName}, the guild assistant`}">
              <vintage-agent-panel
                :context="${(x) => x.assistantContext}"
                :prompts="${(x) => STARTER_PROMPTS[x.tab] ?? []}"
                :showUsage="${(x) => x.canEditRecruiting}"
                @agent-changed="${(x) => x.reloadTab()}"
                @agent-close="${(x) => x.toggleAssistant(false)}"
              ></vintage-agent-panel>
            </aside>
          `,
        )}
        </div>
      `,
    )}
  </div>
`;

/**
 * Why a site-module tab (Recruiting, Guild) has nothing to edit. Its read is public, so "not
 * found" can only mean the guild server predates that command: it needs a deploy, not a higher
 * rank.
 */
export function siteReadError(what: string, error?: { code?: string; message?: string }): string {
  if (error?.code === 'COMMAND_NOT_FOUND') {
    return `The guild server doesn’t have the ${what} yet. It needs the latest deploy; until then the site shows the starter text.`;
  }
  return `Couldn’t read the ${what}: ${error?.message ?? 'the server didn’t answer'}. Try again in a moment.`;
}

const raidOption = (e: RaidEvent) =>
  `${formatWeekday(e.startsAt)} ${formatMonthDay(e.startsAt)} · ${e.name} (${e.size ?? 'open'})`;

const styles = css`
  /* A working room, not a landing page: a modest title and tight sections, so a desk's form and
     its list fit on one screen. The desks inside use the desk scale (desk-styles.ts). */
  .page.wide {
    max-inline-size: 80rem;
    gap: var(--desk-space-lg);
  }

  .head {
    display: flex;
    align-items: end;
    justify-content: space-between;
    gap: var(--space-md);
  }

  .title {
    display: grid;
    gap: 0.2rem;
  }

  .ask {
    min-block-size: var(--desk-control-height);
    font: var(--font-weight-medium) var(--desk-font-size) var(--font-family-sans);
    padding: 0 var(--desk-space-md);
    border-radius: var(--desk-control-radius);
    border: var(--border-width-thin) solid var(--color-border-strong);
    background: var(--color-surface-raised);
    color: var(--color-text-primary);
    cursor: pointer;
  }

  .ask[aria-expanded='true'] {
    box-shadow: inset 0 -2px 0 var(--color-accent-secondary);
  }

  /* The panel sits beside the work on a wide screen and below it on a narrow one. */
  .room {
    display: grid;
    gap: var(--desk-space-lg);
  }

  .work {
    display: grid;
    gap: var(--desk-space-lg);
    min-inline-size: 0;
    align-content: start;
  }

  /* Narrow: the panel follows the tabs in the page. */
  .assist {
    block-size: 36rem;
  }

  /* Wide: docked to the window's right edge, top to bottom; the site makes room for it
     (styles.css, html[data-assistant-open]). */
  @media (min-width: 72rem) {
    .assist {
      position: fixed;
      inset-block: 0;
      inset-inline-end: 0;
      inline-size: var(--assistant-panel-width);
      block-size: auto;
      z-index: 20;
    }

    .assist vintage-agent-panel::part(panel) {
      border-radius: 0;
      border-block: 0;
      border-inline-end: 0;
      min-block-size: 0;
    }
  }

  .head h1 {
    font-size: var(--font-size-xl);
  }

  .eyebrow {
    font-family: var(--font-family-mono);
    font-size: var(--font-size-xs);
    letter-spacing: var(--font-tracking-wide);
    text-transform: uppercase;
    color: var(--color-accent-secondary);
  }

  .tabs {
    display: flex;
    flex-wrap: wrap;
    gap: var(--desk-space-xs);
    border-block-end: var(--border-width-thin) solid var(--color-border-default);
    padding-block-end: var(--desk-space-xs);
  }

  .tab {
    display: inline-flex;
    align-items: center;
    box-sizing: border-box;
    min-block-size: var(--desk-control-height);
    font: var(--font-weight-medium) var(--desk-font-size) var(--font-family-sans);
    padding: 0 var(--desk-space-sm);
    border: 0;
    border-radius: var(--desk-control-radius);
    background: transparent;
    color: var(--color-text-secondary);
    text-decoration: none;
  }

  .tab[aria-current='page'] {
    background: var(--color-surface-raised);
    color: var(--color-text-primary);
    box-shadow: inset 0 -2px 0 var(--color-accent-secondary);
  }

  .tab:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .picker {
    display: flex;
    align-items: center;
    gap: var(--space-sm);
    font-size: var(--font-size-sm);
    color: var(--color-text-secondary);
  }

  .picker select {
    block-size: var(--desk-control-height);
    font: var(--desk-font-size) var(--font-family-sans);
    padding: 0 var(--desk-control-pad-inline);
    border-radius: var(--desk-control-radius);
    border: var(--border-width-thin) solid var(--color-border-strong);
    background: var(--color-surface-raised);
    color: var(--color-text-primary);
    max-inline-size: 100%;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--desk-space-sm);
    margin: 0;
  }

  .actions button {
    box-sizing: border-box;
    min-block-size: var(--desk-control-height);
    font: var(--font-weight-medium) var(--desk-font-size) var(--font-family-sans);
    padding: 0 var(--desk-space-sm);
    border-radius: var(--desk-control-radius);
    border: var(--border-width-thin) solid var(--color-border-strong);
    background: var(--color-surface-raised);
    color: var(--color-text-primary);
    cursor: pointer;
  }

  .actions button.danger-outline {
    color: var(--color-feedback-danger);
  }

  .actions button:focus-visible {
    outline: var(--border-width-thin) solid var(--color-focus-ring);
    outline-offset: var(--border-width-thin);
  }

  .actions button:disabled {
    cursor: not-allowed;
    opacity: 0.55;
  }

  .error {
    color: var(--color-text-accent);
  }
`;

/**
 * `/officers`: the officers' quarters, for raid leaders and officers. The view decides whether
 * to show the room; every action inside is a command that checks its own tier, so an under-tier
 * caller who got here would be refused anyway. Tonight reads `raid-list`, `signup-list`,
 * `coordinator-status`, and `armory-guild-roster` (professions); Polls reads `poll-list` and `poll-results`;
 * Calendar reads `raid-list`, `schedule-list`, and `coordinator-status`; Bot reads
 * `coordinator-status`, `coordinator-log`, and `coordinator-plan-preview` and runs the
 * coordinator's leader commands (officers save the weekly plan with `coordinator-plan-set`); Recruiting reads `recruiting-get` and saves with `recruiting-set`; Guild reads
 * `guild-profile-get` and saves with `guild-profile-set` (both officers only to save); Theme reads
 * `guild-theme-get` and saves with `guild-theme-set` (officers), then repaints the site; Progress
 * reads `progress-get` and records with `kill-record`; Discord roles reads `member-list` (for the
 * last sync) and `guild-roles-get` and saves the role map with `guild-roles-set` (officers,
 * preview then confirm). The tabs come in three sections, each a header link
 * (`/officers/events`, `/officers/guild`, `/officers/bot`; src/officer-sections.ts).
 */
export class Page extends FASTElement {
  /** Leaders and officers see the room; everyone else gets the sign-in card or a note. */
  readonly allowed = currentView() === 'officer';
  @observable raids: RaidRow[] = [];
  @observable selectedId = officerEventFromUrl(location.pathname) ?? '';
  @observable signups: TonightSignup[] = [];
  @observable waiting: { memberId: string; displayName: string }[] = [];
  /** Each registered character's professions, by character id, from the guild roster. */
  @observable professions: Record<string, string[]> = {};
  private professionsRead = false;
  /** Each member's main character (class, role), by member id, for the waiting card's chips. */
  @observable mainCharacters: Record<
    string,
    { characterId: string; class: string; role: string | null }
  > = {};
  /** Each character's roster roles now (its role, then also plays), by character id. */
  @observable characterRoles: Record<string, string[]> = {};
  private mainCharactersRead = false;
  /** Raids an export can be checked against (Tonight's export panel). */
  @observable recentRaids: TonightRecentRaid[] = [];
  @observable loadError = '';
  /** The first load has settled; later re-reads keep showing the last answer. */
  @observable loaded = false;
  @observable applications: ApplicationsDeskRow[] = [];
  @observable applicationsError = '';
  @observable applicationRevision: string | undefined;
  @observable applicationQuestions: ApplyQuestion[] | null = null;
  @observable applicationQuestionsError = '';
  /** Events, Guild, or Bot, from the address (src/officer-sections.ts). */
  readonly section: OfficerSection = sectionFromUrl(location.pathname, location.search);
  /** The section's tabs, in its order. */
  readonly sectionTabs: readonly Tab[] = this.section.tabs.flatMap((id) =>
    TABS.filter((t) => t.id === id),
  );
  /** The open tab, from `?tab=` (the section's first by default). */
  @observable tab: TabId = sectionTab(location.search, this.section);

  /**
   * The router copies query parameters onto the page, so `?tab=roster` or `?tab=polls` arrives
   * here raw. Keep only a tab this section has: an older name maps to its new tab, anything else
   * to the section's first.
   */
  tabChanged(_previous: TabId | undefined, next: TabId): void {
    if (!this.section) return;
    const allowed = sectionTab(`?tab=${encodeURIComponent(String(next ?? ''))}`, this.section);
    if (allowed !== next) this.tab = allowed;
  }
  /** Random's side panel (#168): open or closed is kept for the browser tab. */
  @observable assistantOpen = readAssistantOpen();
  private onAssistantKey = (event: KeyboardEvent) => {
    // The physical A key: on a Mac, Option+A types å, so event.key would miss it.
    // A held key repeats; one press toggles once.
    if (event.repeat) return;
    if (event.altKey && !event.ctrlKey && !event.metaKey && event.code === 'KeyA') {
      event.preventDefault();
      this.toggleAssistant();
    }
  };
  @observable polls: PollsDeskPoll[] = [];
  @observable pollsError = '';
  @observable recruiting: Recruiting | null = null;
  @observable recruitingError = '';
  @observable profile: GuildProfile | null = null;
  @observable profileError = '';
  /** `guild-theme-get`, for the Theme tab's editor. */
  @observable theme: GuildTheme | null = null;
  @observable themeError = '';
  @observable calendarRaids: CalendarRaid[] = [];
  @observable calendarSchedules: CalendarSchedule[] = [];
  /** Vintage's progress on the raids coming up, shown on their rows; empty if it can't be read. */
  @observable calendarBot: CoordinatorDeskRaid[] = [];
  @observable calendarError = '';
  @observable calendarLoaded = false;
  @observable editingEvent: CalendarRaid | null = null;
  @observable eventActionError = '';
  /** Bumped per calendar read, so a slow earlier read never lands over a newer one. */
  private calendarRead = 0;
  @observable coordinatorConfig: CoordinatorDeskConfig | null = null;
  @observable coordinatorEntries: CoordinatorDeskEntry[] = [];
  @observable coordinatorError = '';
  @observable coordinatorLoaded = false;
  /** Bumped per Bot tab read, as the calendar's is. */
  private coordinatorRead = 0;
  /** The Bot tab's weekly plan: the week shown and its `coordinator-plan-preview`. */
  @observable planWeek: PlanWeekChoice = 'this';
  @observable planPreview: WeeklyPlanPreview | null = null;
  @observable planError = '';
  @observable planLoaded = false;
  /** Bumped per plan read, as the calendar's is. */
  private planRead = 0;
  /** The Bot tab's raid recap: the one shown and its `coordinator-recap-preview`. */
  @observable recapWeek: RecapWeekChoice = 'next';
  @observable recapPreview: RaidRecapPreview | null = null;
  @observable recapError = '';
  @observable recapLoaded = false;
  private recapRead = 0;
  /** The Bot tab's raid groups, and the recurring raids, tanks, and healers to pick from. */
  @observable raidGroups: RaidGroupRow[] = [];
  @observable raidGroupSchedules: RaidGroupOption[] = [];
  @observable raidGroupMembers: RaidGroupOption[] = [];
  @observable raidGroupsError = '';
  @observable raidGroupsLoaded = false;
  private raidGroupsRead = 0;
  @observable progress: Progress | null = null;
  @observable progressKills: KillLogEntry[] = [];
  @observable progressError = '';
  @observable progressLoaded = false;
  /** Bumped per ledger read, as the calendar's is. */
  private progressRead = 0;
  @observable rosterMembers: RosterDeskMember[] = [];
  @observable rosterRoles: RosterDeskRoles | null = null;
  @observable rosterError = '';
  @observable rosterLoaded = false;
  /** Bumped per roster read, as the calendar's is. */
  private rosterRead = 0;
  /** Active live-query subscriptions for Tonight (list + selected raid detail). */
  private tonightWindow: RaidRow[] = [];
  private linkedRaidSub: Unsubscribe | undefined;
  private tonightSubs: Unsubscribe[] = [];
  private tonightDetailSubs: Unsubscribe[] = [];
  private tonightStatus: StatusData | undefined;
  private watchedTonightId = '';
  /**
   * Every calendar command is leader tier, as are Random's pause, resume, run, and repost, and
   * `kill-record`; a preview below that reads them without the buttons.
   */
  readonly canLead = tierAllows((currentSession()?.tier ?? 'public') as Tier, 'leader');
  /**
   * `recruiting-set`, `guild-profile-set`, `coordinator-config-set`, `guild-roles-set`, and
   * `raid-export-record` are officer tier; raid leaders read the band, the profile, Random's
   * settings, and the role map, and can check exports here, but can't save or record them.
   */
  readonly canEditRecruiting = tierAllows((currentSession()?.tier ?? 'public') as Tier, 'officer');

  @volatile
  get raid(): TonightRaid | null {
    const e = this.raids.find((r) => r.event.id === this.selectedId)?.event;
    return e
      ? {
          id: e.id,
          name: e.name,
          startsAt: e.startsAt,
          size: e.size,
          status: e.status,
          rosterApprovedAt: e.rosterApprovedAt,
          raidTypeId: e.raidTypeId ?? null,
          splitByParts: Boolean(e.parts),
          runsWhole: Boolean(e.parts?.some((p) => p.groups === 1)),
          subRaidCount: e.subRaidCount ?? null,
          subRaidLeaders: e.subRaidLeaders ?? null,
        }
      : null;
  }

  /** The selected raid's buffs, for the board to check against who's seated. */
  @volatile
  get buffs(): TonightBuff[] {
    const e = this.raids.find((r) => r.event.id === this.selectedId)?.event;
    return e ? buffsFrom(e) : [];
  }

  /** The selected raid's role targets (its own, or its kind's default), for the Comp card. */
  @volatile
  get targets(): TonightTargets | null {
    const e = this.raids.find((r) => r.event.id === this.selectedId)?.event;
    return e ? { ...targetsOf(e, GAME_FLAVOR) } : null;
  }

  /** Reads the guild roster's professions once: they change daily, not during a raid night. */
  private async loadProfessions(): Promise<void> {
    if (this.professionsRead) return;
    this.professionsRead = true;
    const result = await getCommandClient().read<RosterProfessions[]>('armory-guild-roster', {});
    if (!result.success) {
      this.professionsRead = false;
      return;
    }
    const byCharacter: Record<string, string[]> = {};
    for (const entry of result.data ?? []) {
      if (entry.characterId) byCharacter[entry.characterId] = entry.professions.map((p) => p.name);
    }
    this.professions = byCharacter;
  }

  /** Reads every member's main character once, for the waiting card's class and role chips. */
  private async loadMainCharacters(): Promise<void> {
    if (this.mainCharactersRead) return;
    this.mainCharactersRead = true;
    const result = await getCommandClient().read<CharacterRow[]>('character-list', {
      allGuild: true,
    });
    if (!result.success) {
      this.mainCharactersRead = false;
      return;
    }
    const byMember: Record<string, { characterId: string; class: string; role: string | null }> =
      {};
    const roles: Record<string, string[]> = {};
    for (const c of result.data ?? []) {
      if (c.isMain) byMember[c.memberId] = { characterId: c.id, class: c.class, role: c.role };
      roles[c.id] = [...(c.role ? [c.role] : []), ...(c.alsoRoles ?? [])];
    }
    this.mainCharacters = byMember;
    this.characterRoles = roles;
  }

  /** When Vintage posts the picked raid's signup on Discord, or empty once it's posted. */
  @volatile
  get postsLabel(): string {
    const row = this.raids.find((r) => r.event.id === this.selectedId);
    return row?.posted === false && row.postsAt ? formatDateTime(row.postsAt) : '';
  }

  /** The signups with each character's roster roles now, for the spec picker. */
  @volatile
  get boardSignups(): TonightSignup[] {
    return this.signups.map((s) => {
      const roles = s.characterId ? this.characterRoles[s.characterId] : undefined;
      return roles ? { ...s, rosterRoles: roles } : s;
    });
  }

  /** Who hasn't answered, joined with their main character's class and role for the waiting card. */
  @volatile
  get waitingRows(): TonightWaiting[] {
    return this.waiting.map((w) => {
      const main = this.mainCharacters[w.memberId];
      return {
        memberId: w.memberId,
        displayName: w.displayName,
        characterId: main?.characterId ?? null,
        class: main?.class ?? null,
        role: main?.role ?? null,
      };
    });
  }

  /** What the panel sends with a question: this tab, and the raid picked on Tonight. */
  @volatile
  get assistantContext(): AgentPanelContext {
    const label = TABS.find((t) => t.id === this.tab)?.label ?? 'Tonight';
    const page = `Officers’ quarters · ${label}`;
    const e = this.raids.find((r) => r.event.id === this.selectedId)?.event;
    return this.tab === 'tonight' && e
      ? { page, selection: { kind: 'raid', id: e.id, label: raidOption(e) } }
      : { page };
  }

  toggleAssistant(open = !this.assistantOpen): void {
    this.assistantOpen = open;
    document.documentElement.toggleAttribute('data-assistant-open', open);
    try {
      sessionStorage.setItem(ASSISTANT_KEY, open ? '1' : '0');
    } catch {
      // Private mode: the choice lasts as long as the page.
    }
  }

  /** After Random ran a confirmed change: read the open tab again so it shows the change. */
  reloadTab(): void {
    void this.load();
    this.loadTab(this.tab);
  }

  disconnectedCallback(): void {
    this.stopWatchingTonight();
    super.disconnectedCallback();
    document.removeEventListener('keydown', this.onAssistantKey);
    // Leaving the quarters gives the site its full width back.
    document.documentElement.removeAttribute('data-assistant-open');
  }

  connectedCallback(): void {
    super.connectedCallback();
    if (!this.allowed) return;
    document.addEventListener('keydown', this.onAssistantKey);
    document.documentElement.toggleAttribute('data-assistant-open', this.assistantOpen);
    if (this.tab === 'tonight') this.watchTonight();
    else void this.load();
    this.loadTab(this.tab);
    // An older `/officers?tab=…` link: show the section's own address, so its header link is marked.
    const href =
      this.selectedId && this.section.id === 'events' && this.tab === 'tonight'
        ? officerEventHref(this.selectedId)
        : officerTabHref(this.section, this.tab);
    if (`${location.pathname}${location.search}` !== href) {
      history.replaceState(history.state, '', `${href}${location.hash}`);
      markCurrentLink(location.pathname);
    }
  }

  /** What a tab reads when it opens. Tonight watches its raid instead. */
  private loadTab(id: TabId): void {
    if (id === 'polls') void this.loadPolls();
    if (id === 'recruiting') void this.loadRecruiting();
    if (id === 'applications') {
      void this.loadApplications();
      void this.loadApplicationQuestions();
    }
    if (id === 'guild') void this.loadProfile();
    if (id === 'theme') void this.loadTheme();
    if (id === 'calendar') void this.loadCalendar();
    if (id === 'coordinator') void this.loadCoordinator();
    if (id === 'progress') void this.loadProgress();
    if (id === 'roles') void this.loadRoster();
  }

  /** Switch tabs and keep the choice in the address, so `/officers/guild?tab=recruiting` links work. */
  select(id: TabId): void {
    if (!this.sectionTabs.some((t) => t.id === id && t.ready) || id === this.tab) return;
    const leavingTonight = this.tab === 'tonight';
    this.tab = id;
    history.replaceState(history.state, '', officerTabHref(this.section, id));
    if (leavingTonight) this.stopWatchingTonight();
    if (id === 'tonight') this.watchTonight();
    this.loadTab(id);
  }

  /**
   * Every raid from a month back to two months ahead, whatever its status, with signup counts,
   * every schedule, and Vintage's progress on the raids coming up
   * (`coordinator-status`; a failed read just leaves it off the rows). Each change on the desk
   * reads again; only the latest read is kept.
   */
  async loadCalendar(): Promise<void> {
    const client = getCommandClient();
    const now = Date.now();
    const read = ++this.calendarRead;
    try {
      const [raids, schedules, bot] = await Promise.all([
        client.read<RaidRow[]>('raid-list', {
          from: now - CALENDAR_BEHIND_MS,
          to: now + CALENDAR_AHEAD_MS,
          statuses: ['open', 'locked', 'cancelled', 'completed'],
        }),
        client.read<Schedule[]>('schedule-list', {}),
        client.read<CoordinatorStatus>('coordinator-status', {}),
      ]);
      if (read !== this.calendarRead) return;
      const failed = !raids.success ? raids : !schedules.success ? schedules : null;
      this.calendarError = failed ? (failed.error?.message ?? 'Could not read the calendar') : '';
      if (raids.success) this.calendarRaids = (raids.data ?? []).map(calendarRaid);
      if (schedules.success) this.calendarSchedules = (schedules.data ?? []).map(calendarSchedule);
      this.calendarBot = bot.success ? (bot.data?.upcoming ?? []) : [];
    } finally {
      this.calendarLoaded = true;
    }
  }

  /**
   * The Bot tab: Random's status and settings from `coordinator-status`, and its log (DMs named from
   * `member-list`) for the upcoming raids
   * and the last week's (a raid leaves `upcoming` once it starts, but its final roster is
   * worth reading after). Only the latest read is kept.
   */
  async loadCoordinator(): Promise<void> {
    // A settings change (the plan post on or off, its day or channel) changes the week's preview.
    void this.loadPlan();
    void this.loadRecap();
    void this.loadRaidGroups();
    const client = getCommandClient();
    const now = Date.now();
    const read = ++this.coordinatorRead;
    try {
      const [status, recent, members] = await Promise.all([
        client.read<CoordinatorStatus>('coordinator-status', {}),
        client.read<RaidRow[]>('raid-list', {
          from: now - LOG_BEHIND_MS,
          to: now,
          statuses: ['open', 'locked', 'cancelled', 'completed'],
        }),
        client.read<{ id: string; displayName: string }[]>('member-list', {}),
      ]);
      if (read !== this.coordinatorRead) return;
      if (!status.success || !status.data) {
        this.coordinatorError = `Couldn’t ask ${brand().assistantName} how it’s doing: ${status.error?.message ?? 'the server didn’t answer'}.`;
        return;
      }
      const raids = new Map<string, string>(status.data.upcoming.map((u) => [u.eventId, u.name]));
      for (const r of recent.success ? (recent.data ?? []) : [])
        raids.set(r.event.id, r.event.name);
      // Who each DM went to; a failed read just leaves the names off.
      const names = new Map(
        (members.success ? (members.data ?? []) : []).map((m) => [m.id, m.displayName]),
      );
      const logs = await readCoordinatorLog([...raids.keys()], 50);
      if (read !== this.coordinatorRead) return;
      this.coordinatorError = '';
      this.coordinatorConfig = status.data.config;
      this.coordinatorEntries = [...raids].flatMap(([eventId, name]) =>
        (logs.get(eventId) ?? []).map((a) => coordinatorEntry(a, name, names)),
      );
    } finally {
      if (read === this.coordinatorRead) this.coordinatorLoaded = true;
    }
  }

  /** Show another week's plan: clear the last week's first, so nothing is saved to it. */
  showPlanWeek(week: PlanWeekChoice): void {
    if (week !== 'this' && week !== 'next') return;
    this.planWeek = week;
    this.planPreview = null;
    void this.loadPlan();
  }

  /**
   * The Bot tab's weekly plan: `coordinator-plan-preview` for the week shown (the plan, who's
   * out of each guild raid, and whether the post is up). Only the latest read is kept.
   */
  async loadPlan(): Promise<void> {
    const read = ++this.planRead;
    this.planLoaded = false;
    try {
      const preview = await getCommandClient().read<WeeklyPlanPreview>('coordinator-plan-preview', {
        week: this.planWeek,
      });
      if (read !== this.planRead) return;
      if (!preview.success || !preview.data) {
        this.planError = `Couldn’t read the week’s plan: ${preview.error?.message ?? 'the server didn’t answer'}.`;
        return;
      }
      this.planError = '';
      this.planPreview = preview.data;
    } finally {
      if (read === this.planRead) this.planLoaded = true;
    }
  }

  /** Show the next recap or the last one. */
  showRecapWeek(week: RecapWeekChoice): void {
    if (week !== 'next' && week !== 'last') return;
    this.recapWeek = week;
    this.recapPreview = null;
    void this.loadRecap();
  }

  /** The Bot tab's raid recap: `coordinator-recap-preview`. Only the latest read is kept. */
  async loadRecap(): Promise<void> {
    const read = ++this.recapRead;
    this.recapLoaded = false;
    try {
      const preview = await getCommandClient().read<RaidRecapPreview>('coordinator-recap-preview', {
        week: this.recapWeek,
      });
      if (read !== this.recapRead) return;
      if (!preview.success || !preview.data) {
        this.recapError = `Couldn’t read the raid recap: ${preview.error?.message ?? 'the server didn’t answer'}.`;
        return;
      }
      this.recapError = '';
      this.recapPreview = preview.data;
    } finally {
      if (read === this.recapRead) this.recapLoaded = true;
    }
  }

  /** A group's regulars decide which raids are its, so the recap is read again too. */
  reloadRaidGroups(): void {
    void this.loadRaidGroups();
    void this.loadRecap();
  }

  /**
   * The Bot tab's raid groups: `raid-group-list`, with the recurring raids and the members who
   * play a tank or healer to pick from. Only the latest read is kept.
   */
  async loadRaidGroups(): Promise<void> {
    const client = getCommandClient();
    const read = ++this.raidGroupsRead;
    try {
      const [groups, schedules, members, characters] = await Promise.all([
        client.read<RaidGroupRow[]>('raid-group-list', {}),
        client.read<RaidGroupOption[]>('schedule-list', {}),
        client.read<{ id: string; displayName: string }[]>('member-list', {}),
        client.read<{ memberId: string; role: string; alsoRoles?: string[] }[]>('character-list', {
          allGuild: true,
        }),
      ]);
      if (read !== this.raidGroupsRead) return;
      if (!groups.success) {
        this.raidGroupsError = `Couldn’t read the raid groups: ${groups.error?.message ?? 'the server didn’t answer'}.`;
        return;
      }
      this.raidGroupsError = '';
      this.raidGroups = groups.data ?? [];
      this.raidGroupSchedules = (schedules.data ?? []).map(({ id, name }) => ({ id, name }));
      this.raidGroupMembers = coreChoices(
        members.data ?? [],
        characters.data ?? [],
        this.raidGroups,
      );
    } finally {
      if (read === this.raidGroupsRead) this.raidGroupsLoaded = true;
    }
  }

  /**
   * Everyone on the rolls from `member-list` and the role map from `guild-roles-get`. Only the
   * latest read is kept. A failed role-map read leaves the members showing.
   */
  async loadRoster(): Promise<void> {
    const client = getCommandClient();
    const read = ++this.rosterRead;
    try {
      const [members, roles] = await Promise.all([
        client.read<RosterDeskMember[]>('member-list', {}),
        client.read<RosterDeskRoles>('guild-roles-get', {}),
      ]);
      if (read !== this.rosterRead) return;
      const failed = [members, roles].find((r) => !r.success);
      this.rosterError = failed
        ? `Couldn’t read the roster: ${failed.error?.message ?? 'the server didn’t answer'}.`
        : '';
      if (members.success) this.rosterMembers = members.data ?? [];
      if (roles.success) this.rosterRoles = roles.data ?? {};
    } finally {
      if (read === this.rosterRead) this.rosterLoaded = true;
    }
  }

  /** The ledger from `progress-get` and kill log from `kill-list`. Only the latest read is kept. */
  async loadProgress(): Promise<void> {
    const read = ++this.progressRead;
    try {
      const client = getCommandClient();
      const [result, list] = await Promise.all([
        client.read<Progress>('progress-get', {}),
        client.read<{ kills: KillLogEntry[] }>('kill-list', {}),
      ]);
      if (read !== this.progressRead) return;
      if (!result.success || !result.data) {
        this.progressError = `Couldn’t read the ledger: ${result.error?.message ?? 'the server didn’t answer'}.`;
        return;
      }
      this.progressError = '';
      this.progress = result.data;
      this.progressKills = list.success && list.data ? list.data.kills : [];
    } finally {
      if (read === this.progressRead) this.progressLoaded = true;
    }
  }

  /**
   * Every draft, open, and closed poll the caller may see. Closed polls carry their frozen
   * result; open ones get their live tally from `poll-results`, which officers always see and
   * which answers `RESULTS_HIDDEN` to a leader when the poll keeps it back.
   */
  async loadPolls(): Promise<void> {
    const client = getCommandClient();
    const list = await client.read<PollRow[]>('poll-list', {
      statuses: ['draft', 'open', 'closed'],
    });
    if (!list.success) {
      this.pollsError = list.error?.message ?? 'Could not read the polls';
      return;
    }
    this.pollsError = '';
    const rows = list.data ?? [];
    this.polls = await Promise.all(
      rows.map(async (p): Promise<PollsDeskPoll> => {
        if (p.status !== 'open') return p;
        const tally = await client.read<{ results: PollsDeskResults }>('poll-results', {
          pollId: p.id,
        });
        return { ...p, results: tally.success ? (tally.data?.results ?? null) : null };
      }),
    );
  }

  /** The band as it reads now, for the editor. */
  /** Officers' applications; raid leaders see why the desk is empty. */
  async loadApplications(): Promise<void> {
    const result = await getCommandClient().read<ApplicationsDeskRow[]>('application-list', {
      limit: 100,
    });
    if (result.success) {
      this.applications = result.data ?? [];
      this.applicationsError = '';
    } else {
      this.applications = [];
      this.applicationsError =
        result.error?.code === 'COMMAND_NOT_FOUND'
          ? 'Officers review applications. Raid leaders see them in the recruitment channel if an officer shares it.'
          : (result.error?.message ?? 'Could not read the applications');
    }
  }

  /** The application's questions, for the editor. */
  async loadApplicationQuestions(): Promise<void> {
    const result = await getCommandClient().read<{ questions: ApplyQuestion[]; revision: string }>(
      'application-form-get',
    );
    this.applicationQuestionsError = result.success
      ? ''
      : (result.error?.message ?? 'Could not read the questions');
    if (result.success && result.data) {
      this.applicationRevision = result.data.revision;
      this.applicationQuestions = result.data.questions;
    }
  }

  async loadRecruiting(): Promise<void> {
    const result = await getCommandClient().read<Recruiting>('recruiting-get');
    this.recruitingError = result.success ? '' : siteReadError('recruiting band', result.error);
    if (result.success && result.data) this.recruiting = result.data;
  }

  /** The guild profile as it reads now, for the editor. */
  async loadProfile(): Promise<void> {
    const result = await getCommandClient().read<GuildProfile>('guild-profile-get');
    this.profileError = result.success ? '' : siteReadError('guild profile', result.error);
    if (result.success && result.data) this.profile = result.data;
  }

  /** The guild's colors, for the editor; after a save they repaint the site too. */
  async loadTheme(): Promise<void> {
    const result = await getCommandClient().read<GuildTheme>('guild-theme-get');
    this.themeError = result.success ? '' : siteReadError('guild colors', result.error);
    if (result.success && result.data) {
      this.theme = result.data;
      applyGuildTheme(result.data.css);
    }
  }

  // An open raid can already have started or be beyond the calendar window.
  private outsideWindow(rows: RaidRow[]): boolean {
    return !!this.selectedId && !rows.some((r) => r.event.id === this.selectedId);
  }

  private applyTonightRaids(rows: RaidRow[], linked?: CommandResult<RaidRow>): void {
    if (linked && !linked.success && linked.error?.code !== 'RAID_NOT_FOUND') {
      this.loadError = linked.error?.message ?? 'Could not read the linked raid';
      return;
    }
    this.loadError = '';
    if (linked?.data) rows = [...rows, linked.data];
    this.raids = rows.filter((r) => r.event.status === 'open' || r.event.status === 'locked');
    if (this.raids.some((r) => r.event.id === this.selectedId)) return;
    const next = this.raids[0]?.event.id ?? '';
    // Keep the default tab URL on first load, but replace a selection that disappeared.
    if (this.selectedId) this.selectEvent(next);
    else this.selectedId = next;
  }

  private selectEvent(eventId: string): void {
    this.linkedRaidSub?.();
    this.linkedRaidSub = undefined;
    this.editingEvent = null;
    this.eventActionError = '';
    this.selectedId = eventId;
    if (this.section.id === 'events' && this.tab === 'tonight') {
      history.replaceState(
        history.state,
        '',
        eventId ? officerEventHref(eventId) : this.section.path,
      );
      markCurrentLink(location.pathname);
    }
    if (this.tab === 'tonight' && this.$fastController.isConnected) {
      this.watchTonightDetail(eventId);
    }
  }

  pick(eventId: string): void {
    this.selectEvent(eventId);
    if (this.tab !== 'tonight' || !this.$fastController.isConnected) void this.load();
    else if (this.outsideWindow(this.tonightWindow)) this.watchTonightSelection(this.tonightWindow);
  }

  /** Keep event settings and roster together on the deep-linkable Tonight management screen. */
  editSelectedEvent(): void {
    const row = this.raids.find((r) => r.event.id === this.selectedId);
    if (!row || !this.canLead) return;
    this.eventActionError = '';
    this.editingEvent = calendarRaid(row);
  }

  async saveSelectedEvent(submit: { command: 'raid-update'; input: unknown }): Promise<void> {
    const result = await getCommandClient().run('raid-update', submit.input);
    if (!result.success) {
      this.eventActionError = result.error?.message ?? 'Could not save the event';
      return;
    }
    this.editingEvent = null;
    this.eventActionError = '';
    await this.load();
  }

  async cancelSelectedEvent(): Promise<void> {
    const row = this.raids.find((r) => r.event.id === this.selectedId);
    if (!row || !this.canLead) return;
    this.eventActionError = '';
    const preview = await getCommandClient().run<{
      preview?: { signups?: number };
      confirmToken?: string;
    }>('raid-cancel', { eventId: row.event.id });
    if (!preview.success || !preview.data?.confirmToken) {
      this.eventActionError = preview.error?.message ?? 'Could not prepare cancellation';
      return;
    }
    const count = preview.data.preview?.signups ?? 0;
    const detail = count
      ? `${count} signup${count === 1 ? '' : 's'} will stay for history.`
      : 'Nobody has signed up.';
    if (!window.confirm(`Cancel ${row.event.name}? ${detail} This cannot be undone.`)) return;
    const result = await getCommandClient().run(
      'raid-cancel',
      { eventId: row.event.id },
      { confirmToken: preview.data.confirmToken },
    );
    if (!result.success) {
      this.eventActionError = result.error?.message ?? 'Could not cancel the event';
      return;
    }
    if (this.selectedId === row.event.id) {
      this.applyTonightRaids(this.raids.filter((r) => r.event.id !== row.event.id));
    }
    await this.load();
  }

  /** Live clients push Tonight updates automatically; one-shot clients re-read. */
  onTonightChanged(): void {
    if (!getCommandClient().watch) void this.load();
  }

  private stopWatchingTonightDetail(): void {
    for (const stop of this.tonightDetailSubs) stop();
    this.tonightDetailSubs = [];
    this.watchedTonightId = '';
  }

  private stopWatchingTonight(): void {
    this.linkedRaidSub?.();
    this.linkedRaidSub = undefined;
    for (const stop of this.tonightSubs) stop();
    this.tonightSubs = [];
    this.tonightStatus = undefined;
    this.stopWatchingTonightDetail();
  }

  private showWaiting(status: StatusData | undefined): void {
    this.waiting = status?.upcoming.find((u) => u.eventId === this.selectedId)?.waiting ?? [];
  }

  /** Signups follow the selection. Live status covers the entire tab. */
  private watchTonightDetail(eventId: string): void {
    this.stopWatchingTonightDetail();
    this.watchedTonightId = eventId;
    this.signups = [];
    this.showWaiting(this.tonightStatus);
    if (!eventId) return;
    const client = getCommandClient();
    this.tonightDetailSubs = [
      watchCommand<Signup[]>(
        client,
        'signup-list',
        { eventId },
        (signups) => {
          if (this.watchedTonightId !== eventId) return;
          this.signups = signups.success ? (signups.data ?? []).map(asTonightSignup) : [];
          this.loaded = true;
        },
        () => {
          if (this.watchedTonightId !== eventId) return;
          this.signups = [];
          this.loaded = true;
        },
      ),
    ];
    if (!client.watch) {
      this.tonightDetailSubs.push(
        watchCommand<StatusData>(client, 'coordinator-status', { eventId }, (status) => {
          this.showWaiting(status.success ? status.data : undefined);
        }),
      );
    }
  }

  private watchTonightSelection(rows: RaidRow[]): void {
    this.linkedRaidSub?.();
    this.linkedRaidSub = undefined;

    const eventId = this.selectedId;
    const update = (linked?: CommandResult<RaidRow>) => {
      if (eventId !== this.selectedId) return;
      this.applyTonightRaids(rows, linked);
      if (this.loadError) {
        this.loaded = true;
        return;
      }
      if (!this.selectedId || this.selectedId !== this.watchedTonightId) {
        this.watchTonightDetail(this.selectedId);
      }
      if (!this.selectedId) this.loaded = true;
    };
    if (this.outsideWindow(rows)) {
      this.linkedRaidSub = watchCommand<RaidRow>(
        getCommandClient(),
        'raid-get',
        { eventId },
        update,
        (err) => {
          this.loadError = err.message || 'Could not read the linked raid';
          this.loaded = true;
        },
      );
    } else update();
  }

  /** Subscribe live to Tonight's upcoming raids, recent raids, and selected raid detail. */
  private watchTonight(): void {
    this.stopWatchingTonight();
    void this.loadProfessions();
    void this.loadMainCharacters();
    const client = getCommandClient();
    const now = Date.now();
    this.tonightSubs = [
      watchCommand<RaidRow[]>(
        client,
        'raid-list',
        { to: now + CALENDAR_AHEAD_MS },
        (list) => {
          if (!list.success) {
            this.loadError = list.error?.message ?? 'Could not read the calendar';
            this.loaded = true;
            return;
          }
          this.tonightWindow = list.data ?? [];
          this.watchTonightSelection(this.tonightWindow);
        },
        (err) => {
          this.loaded = true;
          this.loadError = err.message || 'Could not read the calendar';
        },
      ),
      watchCommand<RaidRow[]>(
        client,
        'raid-list',
        {
          from: now - EXPORT_BEHIND_MS,
          to: now + EXPORT_AHEAD_MS,
          statuses: ['open', 'locked', 'completed'],
        },
        (recent) => {
          this.recentRaids = recent.success
            ? (recent.data ?? []).map(({ event }) => ({
                id: event.id,
                name: event.name,
                startsAt: event.startsAt,
              }))
            : [];
        },
        () => {
          this.recentRaids = [];
        },
      ),
    ];
    if (client.watch) {
      const update = (data?: StatusData) => {
        this.tonightStatus = data;
        this.showWaiting(data);
      };
      this.tonightSubs.push(
        watchCommand<StatusData>(
          client,
          'coordinator-status',
          {},
          (status) => update(status.success ? status.data : undefined),
          () => update(),
        ),
      );
    }
  }

  /** Read the calendar, then tonight's signups and non-responders for the picked raid. */
  async load(): Promise<void> {
    try {
      await this.read();
    } finally {
      this.loaded = true;
    }
  }

  private async read(): Promise<void> {
    const client = getCommandClient();
    const now = Date.now();
    const [list, recent] = await Promise.all([
      client.read<RaidRow[]>('raid-list', { to: now + CALENDAR_AHEAD_MS }),
      client.read<RaidRow[]>('raid-list', {
        from: now - EXPORT_BEHIND_MS,
        to: now + EXPORT_AHEAD_MS,
        statuses: ['open', 'locked', 'completed'],
      }),
    ]);
    this.recentRaids = recent.success
      ? (recent.data ?? []).map(({ event }) => ({
          id: event.id,
          name: event.name,
          startsAt: event.startsAt,
        }))
      : [];
    if (!list.success) {
      this.loadError = list.error?.message ?? 'Could not read the calendar';
      return;
    }
    const rows = list.data ?? [];
    const selected = this.selectedId;
    const linked = this.outsideWindow(rows)
      ? await client.read<RaidRow>('raid-get', { eventId: selected })
      : undefined;
    if (selected !== this.selectedId) return;
    this.applyTonightRaids(rows, linked);
    if (this.loadError) return;
    const eventId = this.selectedId;
    if (!eventId) {
      this.signups = [];
      this.waiting = [];
      return;
    }
    const [signups, status] = await Promise.all([
      client.read<Signup[]>('signup-list', { eventId }),
      client.read<StatusData>('coordinator-status', { eventId }),
      this.loadProfessions(),
      this.loadMainCharacters(),
    ]);
    if (eventId !== this.selectedId) return;
    this.signups = signups.success ? (signups.data ?? []).map(asTonightSignup) : [];
    this.showWaiting(status.success ? status.data : undefined);
  }
}

await Page.define({
  name: 'vintage-officers-page',
  template,
  styles: [pageStyles, styles],
});
