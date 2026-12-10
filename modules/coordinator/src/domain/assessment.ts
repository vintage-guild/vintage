// The weekly roster and recruitment assessment (#130). Deterministic triggers, AI only for
// wording (PLAN §6.2): every Monday from 16:00 UTC the coordinator looks at the comp gaps of the
// coming raids and the site's recruiting needs, works out which classes could fill a tank or
// healer gap, and posts that to the ops channel with one "Raise <class> <role> to high" button
// each.
// The model may reword the facts; the facts, the suggestions, and the buttons are code.
import type { CompRole, TargetRole } from '@vintage/comp-solver';
import {
  actionRow,
  ButtonStyle,
  button,
  discordTimestamp,
  type MessageData,
  TimestampStyle,
  truncate,
} from '@vintage/discord-kit';
import { type ClassNeed, needNote } from '@vintage/site/contract';
import {
  classRoles,
  DEFAULT_GAME_FLAVOR,
  flavorData,
  type GameFlavor,
  type WowClass,
} from '@vintage/wow-data';
import type { TickEvent, TickMember } from '../store';
import { compFor } from './render';

/** The roles the assessment suggests classes for; DPS gaps are left to officers. */
const SUGGESTED_ROLES = ['tank', 'healer'] as const;

/**
 * Suggested first: classes built around tanking or healing, then the hybrids. Classes not
 * listed follow in the game's class order.
 */
const SUGGESTION_ORDER: readonly WowClass[] = ['warrior', 'priest', 'shaman', 'druid', 'paladin'];
const suggestionRank = (c: WowClass) => {
  const i = SUGGESTION_ORDER.indexOf(c);
  return i === -1 ? SUGGESTION_ORDER.length : i;
};

/** The game's classes that can fill each role the assessment suggests for (from wow-data). */
export function roleClasses(
  flavor: GameFlavor = DEFAULT_GAME_FLAVOR,
): Record<(typeof SUGGESTED_ROLES)[number], WowClass[]> {
  const { classNames } = flavorData(flavor);
  const fill = (role: (typeof SUGGESTED_ROLES)[number]) =>
    classNames
      .filter((c) => classRoles(c, flavor).includes(role))
      .sort((a, b) => suggestionRank(a) - suggestionRank(b));
  return { tank: fill('tank'), healer: fill('healer') };
}

/** At most this many raids are looked at, and this many buttons offered (one action row). */
export const ASSESSMENT_RAIDS = 3;
export const MAX_SUGGESTIONS = 5;

const RAISE_PREFIX = 'recruit:hi:';
/** `recruit:hi:<class>:<role>`. Buttons posted before roles existed carry only the class. */
export const raiseNeedCustomId = (wowClass: WowClass, role: CompRole) =>
  `${RAISE_PREFIX}${wowClass}:${role}`;
/** The class and role a raise button names; `any` for a button posted before roles existed. */
export function parseRaiseNeedCustomId(
  customId: string,
): { wowClass: string; role: string } | null {
  if (!customId.startsWith(RAISE_PREFIX)) return null;
  const [wowClass, role] = customId.slice(RAISE_PREFIX.length).split(':');
  return wowClass ? { wowClass, role: role || 'any' } : null;
}

/** This week's Monday 16:00 UTC: the assessment is due from then. */
export function assessmentSlot(now: number): number {
  const d = new Date(now);
  const sinceMonday = (d.getUTCDay() + 6) % 7;
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - sinceMonday, 16);
}

/** The week's rule key, `assessment-2026-10-26`, or null before this week's slot. */
export function assessmentRule(now: number): string | null {
  const slot = assessmentSlot(now);
  return now >= slot ? `assessment-${new Date(slot).toISOString().slice(0, 10)}` : null;
}

export interface RoleGap {
  eventId: string;
  raid: string;
  startsAt: number;
  role: TargetRole;
  have: number;
  target: number;
}

export interface Suggestion {
  wowClass: WowClass;
  role: CompRole;
  /** The class's need for this role on the site now (or its `any` line), or null when unlisted. */
  from: ClassNeed['need'] | null;
}

export interface Assessment {
  gaps: RoleGap[];
  suggestions: Suggestion[];
  needs: ClassNeed[];
  raids: number;
}

export function buildAssessment(
  events: readonly TickEvent[],
  members: readonly TickMember[],
  needs: readonly ClassNeed[],
  flavor: GameFlavor = DEFAULT_GAME_FLAVOR,
): Assessment {
  const coming = events.slice(0, ASSESSMENT_RAIDS);
  const gaps: RoleGap[] = coming.flatMap((tick) =>
    compFor(tick, [...members]).gaps.flatMap((g) =>
      g.kind === 'role'
        ? [
            {
              eventId: tick.event.id,
              raid: tick.event.name,
              startsAt: tick.event.startsAt,
              role: g.role,
              have: g.have,
              target: g.target,
            },
          ]
        : [],
    ),
  );
  const short = new Set(gaps.map((g) => g.role));
  const suggestions: Suggestion[] = [];
  const fillers = roleClasses(flavor);
  for (const role of SUGGESTED_ROLES) {
    if (!short.has(role)) continue;
    const candidates = fillers[role]
      .map((wowClass) => ({
        wowClass,
        role,
        from:
          needs.find((n) => n.wowClass === wowClass && n.role === role)?.need ??
          needs.find((n) => n.wowClass === wowClass && n.role === 'any')?.need ??
          null,
      }))
      .filter((s) => s.from !== 'high')
      // Listed classes first (a medium need is one step from high), then unlisted ones.
      .sort((a, b) => Number(a.from === null) - Number(b.from === null));
    for (const s of candidates) {
      if (!suggestions.some((x) => x.wowClass === s.wowClass && x.role === s.role)) {
        suggestions.push(s);
      }
    }
  }
  return {
    gaps,
    suggestions: suggestions.slice(0, MAX_SUGGESTIONS),
    needs: [...needs],
    raids: coming.length,
  };
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const ROLE_NAME: Record<TargetRole, string> = {
  tank: 'tanks',
  healer: 'healers',
  dps: 'DPS',
  melee: 'melee',
  ranged: 'ranged',
};

/** The facts in plain lines: what the model may reword, and the fallback when it can't. */
export function assessmentFacts(a: Assessment): string {
  const open = a.needs.filter((n) => n.need !== 'closed');
  const lines = [
    `**Weekly roster check** · ${a.raids} upcoming raid${a.raids === 1 ? '' : 's'}`,
    a.gaps.length
      ? `Gaps: ${a.gaps
          .map(
            (g) =>
              `${g.raid} ${discordTimestamp(g.startsAt, TimestampStyle.SHORT_DATE)}: ${ROLE_NAME[g.role]} ${g.have}/${g.target}`,
          )
          .join(' · ')}`
      : 'No role gaps in the coming raids.',
    `Recruiting now: ${
      open.length
        ? open
            .map(
              (n) =>
                `${cap(n.wowClass)}${n.role === 'any' ? '' : ` ${n.role}`}${needNote(n.specs) ? ` (${needNote(n.specs)})` : ''} ${n.need}`,
            )
            .join(' · ')
        : 'nothing listed'
    }`,
  ];
  if (a.suggestions.length) {
    lines.push(
      `Suggested: raise ${a.suggestions.map((s) => `${cap(s.wowClass)} ${s.role}`).join(', ')} to high for the ${[
        ...new Set(a.suggestions.map((s) => ROLE_NAME[s.role])),
      ].join(' and ')} gap.`,
    );
  }
  return lines.join('\n');
}

export const WORDING_INSTRUCTIONS = [
  "You write the weekly roster note for a World of Warcraft guild's officers.",
  'Rewrite the facts below as three or four short, friendly sentences. Keep every number, raid name, date marker (text like <t:123:d>), and class exactly as given. Add nothing that is not in the facts. No greeting, no sign-off.',
].join('\n');

/** The post: the wording (or the facts), then one button per suggestion. */
export function renderAssessment(a: Assessment, wording: string | null): MessageData {
  const body = wording?.trim() ? `**Weekly roster check**\n${wording.trim()}` : assessmentFacts(a);
  return {
    content: truncate(body, 2000),
    components: a.suggestions.length
      ? [
          actionRow(
            ...a.suggestions.map((s) =>
              button(
                raiseNeedCustomId(s.wowClass, s.role),
                `Raise ${cap(s.wowClass)} ${s.role} to high`,
                ButtonStyle.PRIMARY,
              ),
            ),
          ),
        ]
      : [],
    allowed_mentions: { parse: [] },
  };
}
