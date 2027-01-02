import {
  css,
  FASTElement,
  html,
  observable,
  repeat,
  volatile,
  when,
} from '@lushly-dev/fast-element';
import { type Tier, tierAllows } from '@vintage/guild-kit/tiers';
import type { RecordBosses } from '@vintage/raids/contract';
import '@vintage/ui-kit/elements/sign-in-card';
import { getCommandClient } from '@vintage/ui-kit/client';
import { classIcon, gameIcon } from '../class-icons';
import { ART, bossPortrait } from '../content/art';
import { formatDateTime } from '../dates';
import {
  classColor,
  dropsFrom,
  installItemTips,
  itemIcon,
  itemName,
  itemQuality,
  itemStyles,
  loadItemBook,
} from '../gear/items';
import { canSignIn, currentSession } from '../session';
import { pageStyles } from './page-styles';

interface Run {
  eventId: string;
  subRaid: number | null;
  place: string;
}

interface Lesson {
  boss: string;
  text: string;
  raidId: string | null;
  bossId: string | null;
}

interface PageBest {
  boss: string;
  percent: number;
  before: number;
  /** That kill's parses on Warcraft Logs. */
  url: string | null;
}

interface PageParse extends PageBest {
  name: string;
  class: string | null;
  others: PageBest[];
}

interface Raider {
  name: string;
  class: string | null;
  /** Their armory page, from the guild roster. */
  armory?: string | null;
}

/** What the page needs of `armory-guild-roster`. */
export interface RosterName {
  id: string;
  name: string;
  surname: string;
  className: string | null;
  profileUrl: string | null;
}

export interface RecapPageRaid extends Run {
  name: string;
  half: string | null;
  /** Nobody logged this half: its team is who the groups had in it. */
  unlogged: boolean;
  startsAt: number;
  group: string | null;
  ono: boolean;
  bosses: RecordBosses | null;
  art: string | null;
  team: Raider[];
  logUrl: string | null;
  highlights: {
    lines: string[];
    times: KillTime[];
    parses: PageParse[];
  };
  lessons: Lesson[];
  /** Only the example has these so far. */
  standouts?: Standout[];
}

/** Someone far above the raid's average that night. */
interface Standout {
  title: string;
  /** A game icon's name, for the picture on the card. */
  icon: string;
  detail: string;
  scores: Score[];
}

/** A number and everyone who got it. Nobody, when it's a count of the raid. */
interface Score {
  value: string;
  who: { name: string; class: string | null }[];
}

interface KillTime {
  boss: string;
  ms: number;
  /** Null when there's no kill from last week to compare. */
  lastMs: number | null;
}

export interface RecapPageKill {
  raidId: string;
  raid: string;
  bossId: string;
  boss: string;
  ono: boolean;
  run: Run | null;
}

export interface RecapPageWin {
  winner: string;
  class: string | null;
  ono: boolean;
  itemId: number;
  itemName: string;
  quality: string | null;
  iconUrl: string | null;
  run: Run | null;
}

/** What `coordinator-recap-get` answers. */
export interface RecapPageData {
  week: string;
  dates: string;
  postsAt: number;
  posted: boolean;
  raids: RecapPageRaid[];
  firstKills: RecapPageKill[];
  bis: RecapPageWin[];
  /** Absent until the server answers with it. */
  disenchanted?: { eventId: string | null; ono: boolean }[];
  others: { week: string; dates: string }[];
}

/** One raid with what happened in it. */
interface Chapter {
  raid: RecapPageRaid | null;
  kills: RecapPageKill[];
  wins: RecapPageWin[];
}

interface Figure {
  value: string;
  label: string;
}

/** One team's week: the main raid's, or the OnO Raiders'. */
interface Side {
  ono: boolean;
  figures: Figure[];
  chapters: Chapter[];
}

const figure = (value: number, one: string, many: string): Figure[] =>
  value ? [{ value: String(value), label: value === 1 ? one : many }] : [];

/** The group, half, or raid night; nothing when that would only repeat the place. */
const whoRan = (raid: RecapPageRaid | null) => {
  const who = raid?.group ?? raid?.half ?? raid?.name ?? '';
  return who === raid?.place ? '' : who;
};

/** Two teams in one raid each get their own heading: "Barrow Deeps, Team 1". */
const titleOf = (raid: RecapPageRaid | null) =>
  raid?.half ? `${raid.place}, ${whoRan(raid)}` : raid?.place;

const sameRun = (run: Run | null, raid: Run) =>
  run?.eventId === raid.eventId && run.subRaid === raid.subRaid && run.place === raid.place;

function duration(ms: number): string {
  const minutes = Math.round(Math.max(0, ms) / 60_000);
  const [h, m] = [Math.floor(minutes / 60), minutes % 60];
  if (!h) return `${m}m`;
  return m ? `${h}h ${m}m` : `${h}h`;
}

/**
 * A raider's armory page. The site may know "Oswyn Vale" as just "Oswyn", which counts when only one
 * character of that class has the name.
 */
export function armoryOf(
  { name, class: cls }: Pick<Raider, 'name' | 'class'>,
  roster: readonly RosterName[],
): string | null {
  const key = name.toLowerCase();
  const full = roster.find((r) => `${r.name} ${r.surname}`.trim().toLowerCase() === key);
  if (full) return full.profileUrl;
  const [first, ...others] = roster.filter(
    (r) => r.name.toLowerCase() === key && r.className?.toLowerCase() === cls,
  );
  return first && !others.length ? first.profileUrl : null;
}

/** A team's raids in order, then anything that couldn't be placed in one. */
export function sideOf(data: RecapPageData, ono: boolean): Side {
  const raids = data.raids.filter((r) => r.ono === ono);
  const kills = data.firstKills.filter((k) => k.ono === ono);
  const wins = data.bis.filter((w) => w.ono === ono);
  const placed = (run: Run | null) => raids.some((r) => sameRun(run, r));
  const chapters: Chapter[] = raids.map((raid) => ({
    raid,
    kills: kills.filter((k) => sameRun(k.run, raid)),
    wins: wins.filter((w) => sameRun(w.run, raid)),
  }));
  const rest = {
    raid: null,
    kills: kills.filter((k) => !placed(k.run)),
    wins: wins.filter((w) => !placed(w.run)),
  };
  if (rest.kills.length || rest.wins.length) chapters.push(rest);
  const bests = raids.reduce(
    (n, r) => r.highlights.parses.reduce((m, p) => m + 1 + p.others.length, n),
    0,
  );
  const dusted = data.disenchanted?.filter((d) => d.ono === ono).length ?? 0;
  const down = raids.reduce((n, r) => n + (r.bosses?.killed ?? 0), 0);
  return {
    ono,
    chapters,
    figures: [
      ...figure(down, 'boss down', 'bosses down'),
      ...figure(kills.length, 'first kill', 'first kills'),
      ...figure(wins.length, 'BIS win', 'BIS wins'),
      ...figure(bests, 'personal best parse', 'personal best parses'),
      ...figure(dusted, 'item disenchanted', 'items disenchanted'),
    ],
  };
}

function raidFigures(raid: RecapPageRaid): Figure[] {
  const { bosses } = raid;
  if (!bosses) return [];
  const killed = bosses.total === null ? `${bosses.killed}` : `${bosses.killed}/${bosses.total}`;
  return [
    { value: killed, label: 'bosses' },
    { value: `${bosses.wipes}`, label: bosses.wipes === 1 ? 'wipe' : 'wipes' },
    { value: duration(bosses.lastEndAt - bosses.firstPullAt), label: 'raid time' },
  ];
}

const cleared = (raid: RecapPageRaid) =>
  raid.bosses !== null && raid.bosses.total !== null && raid.bosses.killed >= raid.bosses.total;

const artStyle = (art: string | null) => {
  const scene = art ? ART.raids[art] : undefined;
  return scene
    ? `--art: url("${scene.src}"); --at: ${scene.position}`
    : `--art: url("${ART.dusk}"); --at: center`;
};

const figures = html<Figure>`
  <div class="figure"><dt>${(f) => f.label}</dt><dd>${(f) => f.value}</dd></div>
`;

const kill = html<RecapPageKill>`
  <li class="kill">
    ${when(
      (k) => bossPortrait(k.raidId, k.bossId),
      html<RecapPageKill>`<img src="${(k) => bossPortrait(k.raidId, k.bossId)}" alt="" width="128" height="128" />`,
    )}
    <span class="first">First kill</span>
    <strong>${(k) => k.boss}</strong>
  </li>
`;

const win = html<RecapPageWin>`
  <tr>
    <td>
      <span class="${(w) => `drop ${w.quality ?? itemQuality(w.itemId)}`}" tabindex="0" data-item="${(w) => w.itemId}">
        ${when(
          (w) => w.iconUrl,
          html<RecapPageWin>`<img class="art" src="${(w) => w.iconUrl}" alt="" width="28" height="28" loading="lazy" />`,
        )}
        ${when(
          (w) => !w.iconUrl,
          itemIcon<RecapPageWin>((w) => w.itemId),
        )}
        ${(w) => itemName(w.itemId, w.itemName)}
      </span>
    </td>
    <td>
      <span class="winner">
        ${when((w) => w.class, html<RecapPageWin>`<img src="${(w) => classIcon(w.class ?? '')}" alt="" />`)}
        <span style="${(w) => classColor(w.class)}">${(w) => w.winner}</span>
      </span>
    </td>
    <td class="from">${(w) => dropsFrom(w.itemId)}</td>
  </tr>
`;

const portraitOf = ({ raidId, bossId }: Lesson) =>
  raidId && bossId ? bossPortrait(raidId, bossId) : undefined;

const lesson = html<Lesson>`
  <li>
    ${when(portraitOf, html<Lesson>`<img src="${portraitOf}" alt="" loading="lazy" />`)}
    <div><strong>${(l) => l.boss}</strong><p>${(l) => l.text}</p></div>
  </li>
`;

/** "2:04" */
const clockText = (ms: number) => {
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

/** Seconds over last week's, from the times as shown, so the row adds up. */
const slowerBy = ({ ms, lastMs }: KillTime) =>
  lastMs === null ? 0 : Math.round(ms / 1000) - Math.round(lastMs / 1000);

/** "-1:12" faster, "+0:15" slower. */
function differenceText(kill: KillTime): string {
  if (kill.lastMs === null) return '–';
  const seconds = slowerBy(kill);
  const sign = seconds < 0 ? '-' : '+';
  return `${seconds ? sign : ''}${clockText(Math.abs(seconds) * 1000)}`;
}

function differenceClass(kill: KillTime): string {
  const seconds = slowerBy(kill);
  if (!seconds) return 'num was';
  return seconds < 0 ? 'num faster' : 'num slower';
}

/** The game's quality colors, as Warcraft Logs colors a parse. */
const parseTier = (percent: number) => {
  if (percent >= 99) return 'top';
  return percent >= 95 ? 'legendary' : 'epic';
};

/** A parse links to that kill's parses on Warcraft Logs. */
const parseLink = html<PageBest>`${when((b) => b.url, html<PageBest>`<a class="${(b) => `parse ${parseTier(b.percent)}`}" href="${(b) => b.url}" target="_blank" rel="noopener" aria-label="${(b) => `${b.percent} on ${b.boss}, on Warcraft Logs`}">${(b) => b.percent}</a>`)}${when((b) => !b.url, html<PageBest>`<span class="${(b) => `parse ${parseTier(b.percent)}`}">${(b) => b.percent}</span>`)}`;

/** Shows or hides the rest of a raider's personal bests. */
function toggleBests(event: Event): void {
  const button = event.currentTarget as HTMLElement;
  const open = button.closest('tbody')?.toggleAttribute('data-open') ?? false;
  button.setAttribute('aria-expanded', String(open));
}

/** A raider's highest personal best, and the others under it once opened. */
const raiderBests = html<PageParse>`
  <tbody class="bests">
    <tr>
      <td>
        <span class="winner">
          ${when((p) => p.class, html<PageParse>`<img src="${(p) => classIcon(p.class ?? '')}" alt="" loading="lazy" />`)}
          <span style="${(p) => classColor(p.class)}">${(p) => p.name}</span>
        </span>
      </td>
      <td>
        ${(p) => p.boss}
        ${when(
          (p) => p.others.length,
          html<PageParse>`<button type="button" class="more" aria-expanded="false" aria-label="${(p) => `${p.others.length} more by ${p.name}`}" @click="${(_, c) => toggleBests(c.event)}">+${(p) => p.others.length} more</button>`,
        )}
      </td>
      <td class="num">${parseLink}</td><td class="num was">${(b) => b.before}</td>
    </tr>
    ${repeat((p) => p.others, html<PageBest>`<tr class="other"><td></td><td>${(b) => b.boss}</td><td class="num">${parseLink}</td><td class="num was">${(b) => b.before}</td></tr>`)}
  </tbody>
`;

const highlightsOf = (c: Chapter) => c.raid?.highlights;
const celebrates = (c: Chapter) => {
  const h = highlightsOf(c);
  return c.kills.length > 0 || !!(h && (h.lines.length || h.times.length || h.parses.length));
};

const highlights = html<Chapter>`
  <section class="part">
    <h5>Highlights</h5>
    ${when((c) => c.kills.length, html<Chapter>`<ul class="kills">${repeat((c) => c.kills, kill)}</ul>`)}
    ${when((c) => highlightsOf(c)?.lines.length, html<Chapter>`<p>${(c) => highlightsOf(c)?.lines.join(' ')}</p>`)}
    <div class="records">
      ${when(
        (c) => highlightsOf(c)?.parses.length,
        html<Chapter>`
          <div class="wins">
            <table>
              <caption>Personal best parses</caption>
              <thead><tr><th scope="col">Raider</th><th scope="col">Boss</th><th scope="col" class="num">Parse</th><th scope="col" class="num">Was</th></tr></thead>
              ${repeat((c) => highlightsOf(c)?.parses ?? [], raiderBests)}
            </table>
          </div>
        `,
      )}
      ${when(
        (c) => highlightsOf(c)?.times.length,
        html<Chapter>`
          <div class="wins">
            <table>
              <caption>Boss times</caption>
              <thead><tr><th scope="col">Boss</th><th scope="col" class="num">Difference</th><th scope="col" class="num">This week</th><th scope="col" class="num">Last week</th></tr></thead>
              <tbody>
                ${repeat(
                  (c) => highlightsOf(c)?.times ?? [],
                  html<KillTime>`
                    <tr>
                      <td>${(k) => k.boss}</td>
                      <td class="${differenceClass}">${differenceText}</td>
                      <td class="num"><strong>${(k) => clockText(k.ms)}</strong></td>
                      <td class="num was">${(k) => (k.lastMs === null ? '–' : clockText(k.lastMs))}</td>
                    </tr>
                  `,
                )}
              </tbody>
            </table>
          </div>
        `,
      )}
    </div>
  </section>
`;

/** Whose night it was, and whether anyone logged it. */
const underTitle = (raid: Chapter['raid']) =>
  [
    raid?.half ? '' : whoRan(raid),
    raid?.unlogged ? `No log for this ${raid.half ? 'team' : 'raid'}` : '',
  ]
    .filter(Boolean)
    .join(' · ');

/** Three or more on one number go by first name, so the card stays as short as the others. */
const isCrowded = (s: Score) => s.who.length > 2;

const score = html<Score>`
  <strong>${(s) => s.value}</strong>
  ${when(
    isCrowded,
    html<Score>`<div class="tied">${repeat(
      (s) => s.who,
      html<
        Score['who'][number]
      >`<span title="${(p) => p.name}" style="${(p) => classColor(p.class)}">${(p) => p.name.split(' ')[0]}</span>`,
    )}</div>`,
    html<Score>`<div class="who">${repeat(
      (s) => s.who,
      html<Score['who'][number]>`
        <span class="winner">
          ${when((p) => p.class, html<Score['who'][number]>`<img src="${(p) => classIcon(p.class ?? '')}" alt="" loading="lazy" />`)}
          <span style="${(p) => classColor(p.class)}">${(p) => p.name}</span>
        </span>
      `,
    )}</div>`,
  )}
`;

const standout = html<Standout>`
  <li>
    <img class="glow" src="${(s) => gameIcon(s.icon)}" alt="" loading="lazy" />
    <header><img src="${(s) => gameIcon(s.icon)}" alt="" loading="lazy" /><h5>${(s) => s.title}</h5></header>
    <div class="${(s) => (s.scores.length > 1 ? 'scores several' : 'scores')}">${repeat((s) => s.scores, score)}</div>
    <p>${(s) => s.detail}</p>
  </li>
`;

const hasEarlyDeaths = (c: Chapter) =>
  c.raid?.standouts?.some((s) => s.title.toLowerCase().includes('early deaths'));

const raider = html<Raider>`
  ${when((p) => p.class, html<Raider>`<img src="${(p) => classIcon(p.class ?? '')}" alt="" loading="lazy" />`)}
  <span style="${(p) => classColor(p.class)}">${(p) => p.name}</span>
`;

/** Who raided, over the banner's art. Only sign-ups are labeled, since they may not have come. */
const team = html<Chapter>`
  <div class="roster">
    ${when((c) => c.raid?.unlogged, html`<p>Signed up</p>`)}
    <ul class="team" aria-label="${(c) => (c.raid?.unlogged ? 'Signed up' : 'The team')}">
      ${repeat(
        (c) => c.raid?.team ?? [],
        html<Raider>`
          <li>
            ${when((p) => p.armory, html<Raider>`<a href="${(p) => p.armory}" target="_blank" rel="noopener noreferrer">${raider}<span class="visually-hidden"> (armory, opens in a new tab)</span></a>`)}
            ${when((p) => !p.armory, html<Raider>`<span class="unlinked">${raider}</span>`)}
          </li>
        `,
      )}
    </ul>
  </div>
`;

/** The loot log is for raiders. */
const seesLoot = () => tierAllows((currentSession()?.tier ?? 'public') as Tier, 'raider');

const chapter = html<Chapter>`
  <article class="chapter">
    ${when(
      (c) => c.raid,
      html<Chapter>`
        <header class="${(c) => (c.raid && cleared(c.raid) ? 'scene cleared' : 'scene')}" style="${(c) => artStyle(c.raid?.art ?? null)}">
          <div class="about">
          <time datetime="${(c) => new Date(c.raid?.startsAt ?? 0).toISOString()}">${(c) => formatDateTime(c.raid?.startsAt ?? 0)}</time>
          <h3>${(c) => titleOf(c.raid)}</h3>
          <p>
            ${(c) => underTitle(c.raid)}
            ${when((c) => c.raid && cleared(c.raid), html`<span class="stamp">Full clear</span>`)}
            ${when(
              (c) => c.raid?.logUrl,
              html`<a class="logs" href="${(c) => c.raid?.logUrl}" target="_blank" rel="noopener">Warcraft Logs</a>`,
            )}
          </p>
          <dl>${repeat((c) => (c.raid ? raidFigures(c.raid) : []), figures)}</dl>
          </div>
          ${when((c) => c.raid?.team.length, team)}
        </header>
      `,
    )}
    ${when(
      (c) => c.raid?.standouts?.length,
      html<Chapter>`
        <h4>Standouts</h4>
        ${when(hasEarlyDeaths, html`<p class="under">An early death is one on a kill, or one of the first three on a wipe.</p>`)}
        <ul class="standouts">${repeat((c) => c.raid?.standouts ?? [], standout)}</ul>
      `,
    )}
    ${when(
      (c) => celebrates(c) || c.raid?.lessons.length,
      html<Chapter>`
        <h4>Takeaways</h4>
        ${when(celebrates, highlights)}
        ${when(
          (c) => c.raid?.lessons.length,
          html<Chapter>`
            <section class="part">
              <h5>Lessons learned</h5>
              <ul class="lessons">${repeat((c) => c.raid?.lessons ?? [], lesson)}</ul>
            </section>
          `,
        )}
      `,
    )}
    ${when(
      (c) => c.wins.length,
      html<Chapter>`
        <h4>${(c) => (c.raid ? 'BIS loot' : 'Other BIS loot')}</h4>
        <div class="wins">
          <table>
            <thead><tr><th scope="col">Item</th><th scope="col">Winner</th><th scope="col" class="from">Dropped by</th></tr></thead>
            <tbody>${repeat((c) => c.wins, win)}</tbody>
          </table>
        </div>
        ${when(seesLoot, html`<p class="under"><a href="/loot">See all loot in the loot log</a></p>`)}
      `,
    )}
  </article>
`;

const template = html<Page>`
  ${when(
    (x) => x.data,
    html<Page>`
        <header class="hero" style="${(x) => artStyle(x.heroArt)}">
          <p class="dates">${(x) => x.data?.dates}</p>
          <h1>Weekly Raid Recap</h1>
          <dl>${repeat((x) => x.main?.figures ?? [], figures)}</dl>
        </header>
    `,
  )}
  <div class="page">
    ${when(
      (x) => !x.allowed,
      html`
        <vintage-sign-in-card heading="Raid recaps are for members" ?available="${() => canSignIn()}">
          Sign in with Discord to read them.
        </vintage-sign-in-card>
      `,
    )}
    ${when((x) => x.error, html<Page>`<h1>Weekly Raid Recap</h1><p class="lead" role="alert">${(x) => x.error}</p>`)}
    ${when(
      (x) => x.data,
      html<Page>`
        ${when((x) => !x.data?.posted, html<Page>`<p class="draft">${(x) => (x.example ? 'Example for feedback. Tell us what you’d add, change, or cut.' : 'Draft. Only raiders and officers can see it.')}</p>`)}
        ${repeat((x) => x.main?.chapters ?? [], chapter)}
        ${when(
          (x) => x.ono?.chapters.length,
          html<Page>`
            <section class="ono" aria-labelledby="h-ono">
              <header class="ono-head">
                <h2 id="h-ono">OnO Raiders</h2>
                <dl>${repeat((x) => x.ono?.figures ?? [], figures)}</dl>
              </header>
              ${repeat((x) => x.ono?.chapters ?? [], chapter)}
            </section>
          `,
        )}
        ${when(
          (x) => x.data?.others.length,
          html<Page>`
            <nav class="others" aria-labelledby="h-others">
              <h2 id="h-others">More recaps</h2>
              <ul>
                ${repeat(
                  (x) => x.data?.others ?? [],
                  html<
                    RecapPageData['others'][number]
                  >`<li><a href="${(o) => `/recaps/${o.week}`}">${(o) => o.dates}</a></li>`,
                )}
              </ul>
            </nav>
          `,
        )}
      `,
    )}
  </div>
`;

const styles = css`
  .page {
    max-inline-size: 70rem;
    gap: var(--space-2xl);
  }

  dl,
  dd,
  h3,
  h4 {
    margin: 0;
  }

  dl {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-md) var(--space-2xl);
  }

  .figure {
    display: flex;
    flex-direction: column-reverse;
  }

  dt {
    color: rgb(255 255 255 / 0.78);
    font-size: var(--font-size-sm);
  }

  dd {
    font-family: var(--font-family-display);
    font-size: clamp(1.5rem, 3vw, 2.25rem);
    font-weight: var(--font-weight-bold);
    line-height: 1.1;
  }

  /* Text sits on the art, which is dark in both themes. */
  .hero,
  .scene {
    position: relative;
    isolation: isolate;
    overflow: hidden;
    display: grid;
    align-content: end;
    color: #fff;
    text-shadow: 0 1px 0.75rem rgb(0 0 0 / 0.75);
  }

  .hero::before,
  .scene::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    background:
      linear-gradient(to top, rgb(8 8 14 / 0.94), rgb(8 8 14 / 0.35) 55%, rgb(8 8 14 / 0.1)),
      linear-gradient(to right, rgb(8 8 14 / 0.75), transparent 65%), var(--art) var(--at) / cover;
  }

  .hero {
    gap: var(--space-md);
    margin-block-start: calc(var(--space-xl) * -1);
    margin-block-end: var(--space-2xl);
    margin-inline: calc(var(--space-inset) * -1);
    padding: var(--space-xl) max(var(--space-inset), calc(50% - 35rem));
  }

  .hero::before {
    animation: drift 14s ease-out both;
  }

  .hero h1 {
    color: inherit;
    font-size: clamp(3rem, 9vw, 7rem);
    line-height: 0.95;
  }

  .hero dd {
    color: var(--color-accent-secondary);
    font-size: clamp(2.5rem, 6vw, 4.5rem);
  }

  .dates {
    font-size: var(--font-size-lg);
  }

  @keyframes drift {
    from {
      transform: scale(1.08);
    }
  }

  .draft {
    padding: var(--space-sm) var(--space-md);
    border-inline-start: 0.3rem solid var(--color-accent-secondary);
    border-radius: 0.5rem;
    background: var(--color-surface-raised);
  }

  .chapter {
    display: grid;
    gap: var(--space-lg);
    min-inline-size: 0;
  }

  .scene {
    grid-template-columns: minmax(0, 1fr);
    align-items: end;
    gap: var(--space-lg);
    min-block-size: 19rem;
    padding: var(--space-lg) var(--space-xl);
    border-radius: 0.75rem;
  }

  .scene:has(.roster) {
    grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
  }

  .about {
    display: grid;
    gap: var(--space-xs);
  }

  .scene.cleared {
    box-shadow:
      0 0 0 2px var(--color-accent-secondary),
      0 0 2.5rem color-mix(in srgb, var(--color-accent-secondary) 35%, transparent);
  }

  .scene h3 {
    font-family: var(--font-family-display);
    font-size: clamp(2rem, 5vw, 3.5rem);
    line-height: 1;
  }

  .scene p {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-sm);
    font-size: var(--font-size-lg);
  }

  .scene dl {
    margin-block-start: var(--space-sm);
  }

  .logs {
    color: inherit;
    font-size: var(--font-size-sm);
  }
  .stamp {
    padding: 0.1rem 0.7rem;
    border-radius: 99rem;
    background: var(--color-accent-secondary);
    color: var(--color-accent-on-secondary);
    font-size: var(--font-size-sm);
    font-weight: var(--font-weight-bold);
    text-shadow: none;
  }

  h4 {
    font-family: var(--font-family-display);
    font-size: var(--font-size-xl);
    line-height: 1;
  }

  .kills,
  .team,
  .lessons,
  .others ul {
    padding: 0;
    list-style: none;
  }

  .part {
    display: grid;
    gap: var(--space-md);
    min-inline-size: 0;
  }

  .part > p {
    margin: 0;
  }

  h5 {
    margin: 0;
    font-size: var(--font-size-lg);
    line-height: 1.2;
  }

  .standouts {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: var(--space-sm);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  /* Dark in both themes, like the banners, so every class color reads. */
  .standouts li {
    position: relative;
    isolation: isolate;
    overflow: hidden;
    display: grid;
    align-content: start;
    gap: 0.35rem;
    padding: 0.6rem 0.75rem;
    border: 1px solid var(--color-border-subtle);
    --gold: #e0ab58;
    border-block-start: 3px solid var(--gold);
    border-radius: var(--radius-md);
    background: #1e1d28;
    color: #fff;
  }

  /* The card's own icon, spread out behind it for color. */
  .standouts .glow {
    position: absolute;
    inset: 0;
    z-index: -1;
    inline-size: 100%;
    block-size: 100%;
    object-fit: cover;
    opacity: 0.2;
    filter: blur(1.1rem) saturate(1.6);
    transform: scale(1.3);
  }

  .standouts header {
    display: flex;
    align-items: center;
    gap: 0.6rem;
  }

  .standouts header img {
    flex: none;
    inline-size: 2.25rem;
    block-size: 2.25rem;
    border: 2px solid var(--gold);
    border-radius: 0.35rem;
  }

  .scores {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    gap: 0.15rem 0.75rem;
  }

  .standouts .several strong {
    font-size: 1.75rem;
  }

  .standouts h5 {
    font-size: 1.05rem;
    color: var(--gold);
  }

  .standouts strong {
    font-family: var(--font-family-display);
    font-size: 2.25rem;
    line-height: 1;
    white-space: nowrap;
  }

  .who {
    display: grid;
    gap: 0.15rem;
  }

  .tied {
    display: flex;
    flex-wrap: wrap;
    column-gap: 0.4rem;
    font-size: var(--font-size-sm);
    font-weight: 600;
    line-height: 1.3;
  }

  .tied span:not(:last-child)::after {
    content: ',';
    color: #fff;
  }

  .standouts .winner img {
    inline-size: 1.25rem;
    block-size: 1.25rem;
  }

  .standouts .winner {
    color: inherit;
    font-size: var(--font-size-sm);
    line-height: 1.3;
  }

  .under {
    margin: calc(var(--space-sm) * -1) 0 0;
    font-size: var(--font-size-sm);
    color: var(--color-text-secondary);
  }

  .standouts p {
    margin: 0;
    font-size: var(--font-size-sm);
    color: rgb(255 255 255 / 0.78);
  }

  .records {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(24rem, 100%), 1fr));
    align-items: start;
    gap: var(--space-md);
  }

  .records .wins table {
    table-layout: auto;
  }

  .records .wins th:first-child {
    inline-size: auto;
  }

  .records .wins caption {
    padding: 0.4rem 0.75rem;
    font-weight: var(--font-weight-bold);
    text-align: start;
  }

  .wins .num {
    text-align: end;
    font-variant-numeric: tabular-nums;
  }

  .more {
    padding: 0.1rem 0.45rem;
    border: 1px solid var(--color-border-strong);
    border-radius: 99rem;
    background: none;
    font: inherit;
    font-size: var(--font-size-sm);
    white-space: nowrap;
    cursor: pointer;
  }

  .more:hover,
  .more[aria-expanded='true'] {
    color: var(--color-text-primary);
    border-color: currentColor;
  }

  .more:focus-visible {
    outline: 2px solid var(--color-accent-secondary);
    outline-offset: 2px;
  }

  .bests:not([data-open]) .other {
    display: none;
  }

  .parse {
    font-weight: var(--font-weight-bold);
  }

  .was,
  .more {
    color: var(--color-text-secondary);
  }

  .faster {
    color: color-mix(in srgb, var(--color-quality-uncommon) 72%, var(--color-text-primary));
  }

  .slower {
    color: var(--color-feedback-danger);
  }

  .parse.top {
    color: color-mix(in srgb, #e268a8 80%, var(--color-text-primary));
  }

  .parse.legendary {
    color: color-mix(in srgb, var(--color-quality-legendary) 72%, var(--color-text-primary));
  }

  .parse.epic {
    color: color-mix(in srgb, var(--color-quality-epic) 62%, var(--color-text-primary));
  }

  .kills {
    grid-template-columns: repeat(auto-fill, minmax(min(16rem, 100%), 1fr));
    gap: var(--space-md);
  }

  .kill {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-content: center;
    column-gap: var(--space-md);
    padding: var(--space-md);
    border: var(--border-width-thin) solid var(--color-accent-secondary);
    border-radius: 0.75rem;
    background: linear-gradient(
      120deg,
      color-mix(in srgb, var(--color-accent-secondary) 22%, var(--color-surface-raised)),
      var(--color-surface-raised) 70%
    );
  }

  .kill img {
    grid-row: 1 / span 2;
    inline-size: 5.5rem;
    block-size: 5.5rem;
    border: 3px solid var(--color-accent-secondary);
    border-radius: 50%;
    background: var(--color-surface-sunken);
    object-fit: cover;
  }

  .kill .first {
    align-self: end;
    color: var(--color-text-secondary);
    font-size: var(--font-size-sm);
  }

  .kill strong {
    font-family: var(--font-family-display);
    font-size: var(--font-size-lg);
    line-height: 1.15;
  }

  .lessons {
    display: grid;
    gap: var(--space-sm);
  }

  .lessons li {
    display: flex;
    align-items: center;
    gap: var(--space-md);
    padding: var(--space-sm) var(--space-md);
    border-inline-start: 0.3rem solid var(--color-accent-secondary);
    border-radius: 0.5rem;
    background: var(--color-surface-raised);
  }

  .lessons img {
    flex: none;
    inline-size: 3rem;
    block-size: 3rem;
    border-radius: 50%;
    background: var(--color-surface-sunken);
    object-fit: cover;
  }

  .lessons p {
    margin: 0;
    color: var(--color-text-secondary);
  }

  .wins {
    border: var(--border-width-thin) solid var(--color-border-default);
    border-radius: 0.5rem;
    overflow: hidden;
  }

  .wins table {
    inline-size: 100%;
    border-collapse: collapse;
    table-layout: fixed;
    font-size: var(--font-size-sm);
    line-height: 1.3;
  }

  .wins th:first-child {
    inline-size: 44%;
  }

  .wins th,
  .wins td {
    padding: 0.25rem 0.75rem;
    text-align: start;
    vertical-align: middle;
  }

  .wins th {
    color: var(--color-text-secondary);
  }

  .wins td {
    border-block-start: var(--border-width-thin) solid var(--color-border-default);
    background: var(--color-surface-raised);
  }

  .drop {
    display: flex;
    align-items: center;
    gap: var(--space-sm);
    font-weight: var(--font-weight-bold);
    cursor: help;
  }

  .drop:focus-visible {
    outline: var(--border-width-thin) solid var(--color-focus-ring);
    outline-offset: 0.15rem;
  }

  .drop .art,
  .drop .icon {
    --icon: 1.75rem;
    flex: none;
    box-sizing: border-box;
    border: 2px solid currentColor;
    border-radius: 0.25rem;
  }

  .wins td.from {
    color: var(--color-text-secondary);
  }

  .winner,
  .team a,
  .unlinked {
    display: flex;
    align-items: center;
    gap: var(--space-xs);
    color: var(--color-text-primary);
    font-weight: var(--font-weight-bold);
  }

  .winner img,
  .team img {
    inline-size: 1.5rem;
    block-size: 1.5rem;
    border-radius: 0.25rem;
  }

  .roster {
    display: grid;
    gap: var(--space-xs);
  }

  .scene .roster p {
    font-size: var(--font-size-sm);
  }

  .team {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(11rem, 100%), 1fr));
    gap: 0.25rem;
    margin: 0;
  }

  .team a,
  .unlinked {
    padding: 0.15rem 0.5rem 0.15rem 0.2rem;
    border-radius: 0.3rem;
    background: rgb(8 8 14 / 0.72);
    color: #fff;
    font-size: var(--font-size-sm);
    line-height: 1.3;
    text-decoration: none;
    text-shadow: none;
  }

  .team .visually-hidden {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  .team a:hover {
    text-decoration: underline;
  }

  .team a:focus-visible {
    outline: 2px solid var(--color-accent-secondary);
    outline-offset: 2px;
  }

  .ono {
    gap: var(--space-xl);
    padding-block-start: var(--space-2xl);
    border-block-start: 3px solid var(--color-accent-primary);
  }

  .ono-head {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    justify-content: space-between;
    gap: var(--space-md) var(--space-2xl);
  }

  .ono-head h2 {
    font-size: clamp(2.25rem, 6vw, 4rem);
    line-height: 1;
  }

  .ono-head dt {
    color: var(--color-text-secondary);
  }

  .others {
    display: grid;
    gap: var(--space-sm);
  }

  .others ul {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-sm) var(--space-lg);
  }

  @media (max-width: 64rem) {
    .standouts {
      grid-template-columns: repeat(auto-fill, minmax(min(15rem, 100%), 1fr));
    }
  }

  @media (max-width: 56rem) {
    .scene:has(.roster) {
      grid-template-columns: minmax(0, 1fr);
    }
  }

  @media (max-width: 40rem) {
    .team {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .wins .from {
      display: none;
    }

    .wins th:first-child {
      inline-size: 58%;
    }

    .wins th,
    .wins td {
      padding-inline: 0.5rem;
    }

    .scene {
      padding: var(--space-md);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .hero::before {
      animation: none;
    }
  }
`;

const weekFromPath = (path: string) => /^\/?recaps\/([\d-]+)\/?$/.exec(path)?.[1] ?? '';
const isExample = (path: string) => /^\/?recap\/example\/?$/.test(path);

/** `/recaps/<post day>`: one week's raid recap in full; `/recaps` is the newest. */
export class Page extends FASTElement {
  /** Set by the router; a link to another week keeps the page and changes only this. */
  @observable week = weekFromPath(location.pathname);
  @observable data: RecapPageData | null = null;
  @observable error = '';
  /** `/recap/example`, a week with its log results for raiders' feedback. */
  @observable example = false;
  private removeTips?: () => void;
  private reads = 0;

  get allowed(): boolean {
    return tierAllows((currentSession()?.tier ?? 'public') as Tier, 'friend');
  }

  @volatile
  get main(): Side | null {
    return this.data && sideOf(this.data, false);
  }

  @volatile
  get ono(): Side | null {
    return this.data && sideOf(this.data, true);
  }

  /** The art of the raid with the week's newest first kill, else of its last raid. */
  @volatile
  get heroArt(): string | null {
    const raids = (this.data?.raids ?? []).filter((r) => r.art);
    const news = this.data?.firstKills.filter((k) => !k.ono).at(-1)?.raidId;
    return (
      (raids.find((r) => r.art === news) ?? raids.filter((r) => !r.ono).at(-1) ?? raids[0])?.art ??
      null
    );
  }

  connectedCallback(): void {
    super.connectedCallback();
    this.example = isExample(location.pathname);
    if (this.shadowRoot) this.removeTips = installItemTips(this.shadowRoot);
    if (!this.allowed) return;
    void loadItemBook();
    void this.load();
  }

  disconnectedCallback(): void {
    this.removeTips?.();
    super.disconnectedCallback();
  }

  weekChanged(before: string | undefined, week: string | undefined): void {
    if (before !== undefined && week !== before && this.isConnected && this.allowed)
      void this.load();
  }

  async load(): Promise<void> {
    const read = ++this.reads;
    const example = this.example ? await import('../recap-example') : null;
    const week = example?.EXAMPLE_WEEK ?? this.week;
    const [result, roster] = await Promise.all([
      getCommandClient().read<RecapPageData>('coordinator-recap-get', week ? { week } : {}),
      getCommandClient().read<RosterName[]>('armory-guild-roster', {}),
    ]);
    if (read !== this.reads) return;
    const data = result.success ? (result.data ?? null) : null;
    // Without the roster, the names just aren't links.
    const names = (roster.success && roster.data) || [];
    const shown = data && example ? example.withExampleLogs(data, names) : data;
    this.data = shown && {
      ...shown,
      raids: shown.raids.map((raid) => ({
        ...raid,
        team: raid.team.map((who) => ({ ...who, armory: armoryOf(who, names) })),
      })),
    };
    this.error = result.success ? '' : (result.error?.message ?? 'Couldn’t load the recap.');
  }
}

if (!customElements.get('vintage-recap-page')) {
  await Page.define({
    name: 'vintage-recap-page',
    template,
    styles: [pageStyles, itemStyles, styles],
  });
}
