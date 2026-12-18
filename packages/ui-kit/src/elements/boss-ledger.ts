import { attr, css, FASTElement, html, observable, repeat, when } from '@lushly-dev/fast-element';
import {
  DIFFICULTY_LABELS,
  DIFFICULTY_SHORT,
  difficultyTally,
  RAID_DIFFICULTIES,
  type RaidDifficulty,
} from '@vintage/wow-data';

/** One drop; `quality` is a Blizzard quality name (`--color-quality-<quality>`). */
export interface LedgerLoot {
  name: string;
  quality: string;
}

/** One boss row of `progress-get`: the guild's first kill, or null. */
export interface LedgerBoss {
  id: string;
  name: string;
  /** The name is datamined from the beta client; the ledger says so on hover. */
  datamined: boolean;
  firstKillAt: number | null;
  loot: LedgerLoot[];
  /** A retail boss's first kill per difficulty; missing or empty on Forever. */
  firstKills?: Partial<Record<RaidDifficulty, number>>;
  /** The boss's portrait for its slot. Without one, the slot shows the boss's initials. */
  icon?: string;
}

export interface LedgerRaid {
  id: string;
  name: string;
  size: number;
  bosses: LedgerBoss[];
  /** A retail raid's progress per difficulty; missing or empty on Forever. */
  difficulties?: { difficulty: RaidDifficulty; killed: number; total: number }[];
}

/** The latest first kill, for the callout above the ledger. */
export interface LedgerKill {
  raidName: string;
  bossName: string;
  /** A retail kill's difficulty; missing or null on Forever. */
  difficulty?: RaidDifficulty | null;
  killedAt: number;
  loot: LedgerLoot[];
}

type SlotState = 'killed' | 'next' | 'open' | 'locked';

interface SlotView {
  boss: LedgerBoss;
  state: SlotState;
  /** The hover and focus tooltip, also the accessible name. */
  tip: string;
  /** First-kill date, short, under the portrait. */
  date: string;
  /** Up to two initials, the portrait's stand-in until the boss has art. */
  initials: string;
}

/** Scene art for a raid row: the image and, optionally, where its subject is (`object-position`). */
export interface LedgerArt {
  src: string;
  /** CSS `object-position`, so the crop keeps the subject (the dragon, the tree) in the strip. */
  position?: string;
}

interface RaidView {
  raid: LedgerRaid;
  art: LedgerArt | null;
  killed: number;
  tally: string;
  slots: SlotView[];
}

const sceneArt = (a: string | LedgerArt | undefined): LedgerArt | null =>
  a === undefined ? null : typeof a === 'string' ? { src: a } : a;

const monthDay = (ms: number) =>
  new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/** A `YYYY-MM-DD` calendar date as "Dec 9", the same in every zone. */
function calendarDay(date: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  return m ? monthDay(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime()) : null;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 'es'}`;

function slotState(boss: LedgerBoss, open: boolean, nextId: string | null): SlotState {
  if (boss.firstKillAt !== null) return 'killed';
  if (!open) return 'locked';
  return boss.id === nextId ? 'next' : 'open';
}

const STATUS: Record<Exclude<SlotState, 'killed'>, string | null> = {
  next: 'next target',
  open: 'not yet',
  locked: null, // the unlock label
};

/** One slot: its state, its face date, and the tooltip that doubles as its accessible name. */
function slotView(
  boss: LedgerBoss,
  open: boolean,
  nextId: string | null,
  opensLabel: string,
): SlotView {
  const state = slotState(boss, open, nextId);
  const date = boss.firstKillAt === null ? '' : monthDay(boss.firstKillAt);
  const status = state === 'killed' ? `first kill ${date}` : (STATUS[state] ?? opensLabel);
  // A retail boss also says when it first died on each difficulty: "M Dec 20 · H Dec 11".
  const byDifficulty = [...RAID_DIFFICULTIES]
    .reverse()
    .filter((d) => boss.firstKills?.[d] !== undefined)
    .map((d) => `${DIFFICULTY_SHORT[d]} ${monthDay(boss.firstKills![d]!)}`);
  const tip = [boss.name, status, ...byDifficulty, ...(boss.datamined ? ['datamined name'] : [])]
    .filter(Boolean)
    .join(' · ');
  return { boss, state, tip, date, initials: initialsOf(boss.name) };
}

/** "Elder Tangleclaw" → "ET", "Amethrax" → "A"; skips "the", "and", "of". */
function initialsOf(name: string): string {
  return name
    .split(/[\s-]+/)
    .filter((w) => w && !/^(the|and|of)$/i.test(w))
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
}

/**
 * "k / n" (the unlock date is said once, by the page, not on every closed row), then a retail
 * raid's tally per difficulty. A raid whose bosses aren't listed yet says so.
 */
function tallyOf(killed: number, total: number, raid: LedgerRaid): string {
  if (total === 0) return 'bosses not listed yet';
  const base = killed === total ? `${killed} / ${total} · cleared` : `${killed} / ${total}`;
  const perDifficulty = difficultyTally(raid.difficulties ?? []);
  return perDifficulty ? `${base} · ${perDifficulty}` : base;
}

const check = html`<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

const lootLine = html<LedgerLoot>`<span class="item q-${(l) => l.quality}" part="loot">[${(l) => l.name}]</span>`;

const template = html<VintageBossLedger>`
  <div class="ledger" part="ledger">
    ${when(
      (x) => x.latest,
      html<VintageBossLedger>`
        <article class="callout" part="callout">
          <span class="badge">${check}</span>
          <div class="text">
            <span class="eyebrow">Latest progression</span>
            <h3 class="kill">${(x) => x.latest?.bossName}</h3>
            <p class="meta">
              ${(x) => x.latest?.raidName} ·
              ${(x) => (x.latest?.difficulty ? `${DIFFICULTY_LABELS[x.latest.difficulty]} ·` : '')}
              <time datetime="${(x) => new Date(x.latest?.killedAt ?? 0).toISOString()}">
                ${(x) => monthDay(x.latest?.killedAt ?? 0)}
              </time>
            </p>
            ${when(
              (x) => (x.latest?.loot.length ?? 0) > 0,
              html<VintageBossLedger>`<p class="loot">${repeat((x) => x.latest?.loot ?? [], lootLine)}</p>`,
            )}
          </div>
        </article>
      `,
    )}
    <ol class="raids" part="raids">
      ${repeat(
        (x) => x.rows,
        html<RaidView>`
          <li class="${(r) => (r.art ? 'raid scene' : 'raid')}">
            ${when(
              (r) => r.art,
              html<RaidView>`<img
                class="art"
                src="${(r) => r.art?.src}"
                alt=""
                loading="lazy"
                decoding="async"
                style="${(r) => (r.art?.position ? `object-position: ${r.art.position}` : null)}"
              />`,
            )}
            <div class="head">
              <h3 class="name">${(r) => r.raid.name}</h3>
              <span class="size">${(r) => r.raid.size} players · ${(r) => plural(r.raid.bosses.length, 'boss')}</span>
              <span class="tally" part="tally">${(r) => r.tally}</span>
            </div>
            <ol class="slots" aria-label="${(r) => r.raid.name} bosses">
              ${repeat(
                (r) => r.slots,
                html<SlotView>`
                  <li class="slot ${(s) => s.state}" tabindex="0" aria-label="${(s) => s.tip}">
                    <span class="boss" aria-hidden="true">${(s) => s.boss.name}</span>
                    <span class="face" aria-hidden="true">
                      ${when(
                        (s) => s.boss.icon,
                        html<SlotView>`<img class="icon" src="${(s) => s.boss.icon}" alt="" loading="lazy" decoding="async" />`,
                      )}
                      ${when((s) => !s.boss.icon, html<SlotView>`<span class="initials">${(s) => s.initials}</span>`)}
                      ${when((s) => s.state === 'killed', html<SlotView>`<span class="mark">${check}</span>`)}
                    </span>
                    <span class="date" aria-hidden="true">${(s) => (s.state === 'killed' ? s.date : s.state === 'next' ? 'Next' : '')}</span>
                    <span class="tip" role="tooltip" aria-hidden="true">${(s) => s.tip}</span>
                  </li>
                `,
                { positioning: true },
              )}
            </ol>
          </li>
        `,
      )}
    </ol>
    ${when(
      (x) => x.hasDatamined,
      html`<p class="note" part="note">Hover or focus a slot for the boss. Barrow Deeps and Hyjal Summit names are datamined from the beta client, not published by Blizzard.</p>`,
    )}
  </div>
`;

const styles = css`
  :host {
    display: block;
    color: var(--color-text-primary);
    font-family: var(--font-family-sans);
  }

  .ledger {
    display: grid;
    gap: var(--space-md);
  }

  h3,
  p,
  ol {
    margin: 0;
  }

  ol {
    padding: 0;
    list-style: none;
  }

  .eyebrow {
    font-family: var(--font-family-mono);
    font-size: var(--font-size-xs);
    letter-spacing: var(--font-tracking-wider);
    text-transform: uppercase;
    color: var(--color-text-secondary);
  }

  /* the latest progression callout */
  .callout {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: var(--space-sm);
    align-items: start;
    padding: var(--space-md);
    border-radius: 0.4rem;
    border: var(--border-width-thin) solid var(--color-border-strong);
    border-inline-start: var(--border-width-thick) solid var(--color-accent-secondary);
    background: linear-gradient(
      135deg,
      color-mix(in srgb, var(--color-accent-secondary) 14%, var(--color-surface-raised)),
      var(--color-surface-raised) 55%
    );
    box-shadow: var(--shadow-raised);
  }

  .badge {
    display: inline-grid;
    place-items: center;
    inline-size: 2.4rem;
    block-size: 2.4rem;
    border-radius: 50%;
    background: var(--color-accent-secondary);
    color: var(--color-accent-on-secondary);
    box-shadow: 0 6px 18px color-mix(in srgb, var(--color-accent-secondary) 40%, transparent);
  }

  .badge svg {
    inline-size: 1.1rem;
    block-size: 1.1rem;
  }

  .text {
    display: grid;
    gap: 0.2rem;
    min-inline-size: 0;
  }

  .kill {
    font-family: var(--font-family-display);
    font-weight: var(--font-weight-heavy);
    font-size: var(--font-size-lg);
    line-height: 1.1;
    letter-spacing: var(--font-tracking-tight);
  }

  .meta {
    font-size: var(--font-size-sm);
    color: var(--color-text-secondary);
  }

  .loot {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-xs);
    font-size: var(--font-size-sm);
    font-weight: var(--font-weight-medium);
  }

  .item.q-poor {
    color: var(--color-quality-poor);
  }

  .item.q-common {
    color: var(--color-quality-common);
  }

  .item.q-uncommon {
    color: var(--color-quality-uncommon);
  }

  .item.q-rare {
    color: var(--color-quality-rare);
  }

  .item.q-epic {
    color: var(--color-quality-epic);
  }

  .item.q-legendary {
    color: var(--color-quality-legendary);
  }

  /* the rows */
  .raids {
    display: grid;
  }

  .raid {
    display: grid;
    grid-template-columns: minmax(11rem, 15rem) 1fr;
    gap: var(--space-sm) var(--space-md);
    align-items: center;
    padding-block: var(--space-sm);
    border-block-start: var(--border-width-thin) solid var(--color-border-default);
  }

  .raid:first-child {
    border-block-start: 0;
    padding-block-start: 0;
  }

  /* A raid with scene art: the scene fills the row under a fade that keeps the name and the
     slots legible. Rounded corners come from the row, so the art inherits them. */
  .raid.scene {
    position: relative;
    isolation: isolate;
    min-block-size: 11rem;
    margin-block-start: var(--space-sm);
    padding: var(--space-md);
    border: var(--border-width-thin) solid var(--color-border-default);
    border-radius: 0.6rem;
    box-shadow: var(--shadow-low);
  }

  .raid.scene:first-child {
    margin-block-start: 0;
  }

  .raid.scene > .art {
    position: absolute;
    inset: 0;
    z-index: -2;
    inline-size: 100%;
    block-size: 100%;
    border-radius: inherit;
    object-fit: cover;
    object-position: 72% 50%;
    opacity: 0.85;
  }

  .raid.scene::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    border-radius: inherit;
    background: linear-gradient(
      90deg,
      color-mix(in srgb, var(--color-surface-canvas) 94%, transparent) 0%,
      color-mix(in srgb, var(--color-surface-canvas) 88%, transparent) 24%,
      color-mix(in srgb, var(--color-surface-canvas) 62%, transparent) 46%,
      color-mix(in srgb, var(--color-surface-canvas) 28%, transparent) 68%,
      color-mix(in srgb, var(--color-surface-canvas) 8%, transparent) 100%
    );
  }

  /* Before the raids unlock the scenes sit back; they light up when the doors open. */
  :host(:not([open])) .raid.scene > .art {
    opacity: 0.6;
    filter: saturate(0.7);
  }

  .head {
    display: grid;
    gap: 0.15rem;
  }

  .name {
    font-family: var(--font-family-display);
    font-weight: var(--font-weight-bold);
    font-size: var(--font-size-md);
    letter-spacing: var(--font-tracking-tight);
  }

  .size {
    font-size: var(--font-size-sm);
    color: var(--color-text-secondary);
  }

  .tally {
    font-family: var(--font-family-mono);
    font-size: var(--font-size-xs);
    letter-spacing: var(--font-tracking-wide);
    text-transform: uppercase;
    color: var(--color-text-secondary);
    font-variant-numeric: tabular-nums;
  }

  .slots {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-sm) var(--space-xs);
  }

  /* One boss: its name, its portrait (a check in the corner once it's down), the kill date. */
  .slot {
    position: relative;
    display: grid;
    grid-template-rows: 2lh auto 1lh;
    justify-items: center;
    gap: 0.3rem;
    inline-size: 4.5rem;
    font-size: 0.65rem;
    line-height: 1.15;
    cursor: default;
  }

  .boss {
    align-self: end;
    max-inline-size: 100%;
    font-weight: var(--font-weight-medium);
    text-align: center;
    color: var(--color-text-primary);
    text-shadow: 0 1px 3px var(--color-shadow-strong);
    overflow-wrap: anywhere;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow: hidden;
  }

  .face {
    position: relative;
    display: grid;
    place-items: center;
    inline-size: 3.25rem;
    block-size: 3.25rem;
    border-radius: 0.35rem;
    border: var(--border-width-thin) solid var(--color-border-strong);
    background: color-mix(in srgb, var(--color-surface-canvas) 70%, transparent);
    box-shadow: var(--shadow-edge);
  }

  .icon {
    inline-size: 100%;
    block-size: 100%;
    border-radius: inherit;
    object-fit: cover;
  }

  .initials {
    font-family: var(--font-family-display);
    font-weight: var(--font-weight-bold);
    font-size: var(--font-size-md);
    letter-spacing: var(--font-tracking-tight);
    color: var(--color-text-secondary);
  }

  .slot.open .face,
  .slot.locked .face {
    opacity: 0.6;
  }

  .slot.open .icon,
  .slot.locked .icon {
    filter: grayscale(1);
  }

  .slot.open .boss,
  .slot.locked .boss {
    color: var(--color-text-secondary);
  }

  .slot.locked .face {
    border-color: var(--color-border-default);
    border-style: dotted;
  }

  .slot.next .face {
    border-style: dashed;
    border-color: var(--color-accent-primary);
    background: color-mix(in srgb, var(--color-accent-primary) 14%, var(--color-surface-canvas));
  }

  .slot.next .initials {
    color: var(--color-text-primary);
  }

  .slot.killed .face {
    border: var(--border-width-thick) solid var(--color-accent-secondary);
    background: color-mix(in srgb, var(--color-accent-secondary) 28%, var(--color-surface-canvas));
    box-shadow:
      inset 0 1px 0 var(--color-highlight-gloss),
      0 6px 16px color-mix(in srgb, var(--color-accent-secondary) 35%, transparent);
  }

  .slot.killed .initials {
    color: var(--color-accent-secondary);
  }

  .mark {
    position: absolute;
    inset-block-start: -0.5rem;
    inset-inline-end: -0.5rem;
    display: grid;
    place-items: center;
    inline-size: 1.2rem;
    block-size: 1.2rem;
    border-radius: 50%;
    background: var(--color-accent-secondary);
    color: var(--color-accent-on-secondary);
    box-shadow: 0 2px 6px var(--color-shadow-strong);
    line-height: 0;
  }

  .mark svg {
    inline-size: 0.75rem;
    block-size: 0.75rem;
  }

  .date {
    font-family: var(--font-family-mono);
    font-size: 0.6rem;
    line-height: 1;
    letter-spacing: var(--font-tracking-wide);
    text-transform: uppercase;
    white-space: nowrap;
    color: var(--color-text-secondary);
    text-shadow: 0 1px 3px var(--color-shadow-strong);
  }

  .slot.killed .date {
    color: var(--color-accent-secondary);
  }

  .slot.next .date {
    color: var(--color-accent-primary);
  }

  .slot:focus-visible {
    outline: none;
  }

  .slot:focus-visible .face {
    outline: var(--border-width-thin) solid var(--color-focus-ring);
    outline-offset: 2px;
  }

  /* the tooltip: boss name, state, and the datamined note */
  .tip {
    position: absolute;
    inset-block-end: calc(100% + 0.45rem);
    inset-inline-start: 50%;
    z-index: 2;
    inline-size: max-content;
    max-inline-size: min(14rem, 80vw);
    padding: 0.4rem 0.6rem;
    border-radius: 0.3rem;
    border: var(--border-width-thin) solid var(--color-border-strong);
    background: var(--color-surface-sunken);
    color: var(--color-text-primary);
    font-family: var(--font-family-sans);
    font-size: var(--font-size-sm);
    line-height: var(--font-leading-normal);
    text-align: center;
    text-transform: none;
    letter-spacing: 0;
    box-shadow: 0 10px 24px var(--color-shadow-strong);
    translate: -50% 0;
    /* Hidden tips take no layout space, so they never widen the page. */
    display: none;
    pointer-events: none;
  }

  .slot:hover .tip,
  .slot:focus-visible .tip {
    display: block;
  }

  .slot:first-child .tip {
    inset-inline-start: 0;
    translate: 0;
    text-align: start;
  }

  .slot:last-child .tip {
    inset-inline-start: auto;
    inset-inline-end: 0;
    translate: 0;
    text-align: end;
  }

  .note {
    font-size: var(--font-size-sm);
    color: var(--color-text-secondary);
    max-inline-size: 60ch;
  }

  @media (max-width: 40rem) {
    .raid {
      grid-template-columns: 1fr;
      gap: var(--space-xs);
    }

    .raid.scene {
      min-block-size: 9rem;
      padding: var(--space-sm);
    }

    .head {
      grid-template-columns: 1fr auto;
      align-items: baseline;
    }

    .head .size {
      grid-column: 1;
    }

    .head .tally {
      grid-column: 2;
      grid-row: 1 / span 2;
      align-self: center;
      text-align: end;
    }

    .slot {
      inline-size: 3.9rem;
    }

    .face {
      inline-size: 2.75rem;
      block-size: 2.75rem;
    }
  }
`;

/**
 * The progression ledger: one row per raid with one slot per boss. Each slot has the boss's name
 * over its portrait (`icon`, or its initials without one). A killed boss gets a gold frame, a
 * check in the corner, and its first-kill date underneath; the next target has a dashed verdigris
 * frame. Hover or focus adds the state, and a note when the name is datamined. A "latest
 * progression" card above the rows names the latest kill with its loot in quality colors. Feed it
 * `progress-get`.
 *
 * @tagname vintage-boss-ledger
 * @summary Per-raid boss slots with first-kill dates and the latest kill's loot.
 * @csspart ledger - The whole block.
 * @csspart callout - The latest progression card.
 * @csspart loot - One item in the loot line.
 * @csspart raids - The rows. A row with scene art (`art`) draws it behind the name and slots.
 * @csspart tally - A row's "k / n" or "unlocks" label.
 * @csspart note - The datamined note.
 */
export class VintageBossLedger extends FASTElement {
  /** Raids and their bosses, from `progress-get`. */
  @observable raids: LedgerRaid[] = [];
  /** The latest first kill, or null for no callout. */
  @observable latest: LedgerKill | null = null;
  /** Scene art by raid id (a URL, or `{ src, position }`), behind that row; others stay plain. */
  @observable art: Record<string, string | LedgerArt> = {};
  /** Whether the raids have unlocked. Closed rows show `unlocks <date>` and no next target. */
  @attr({ mode: 'boolean' }) open = false;
  /** The unlock day as a calendar date (`2026-12-09`), so the label reads the same in every zone. */
  @attr({ attribute: 'opens-on' }) opensOn = '';

  get opensLabel(): string {
    const day = calendarDay(this.opensOn);
    return day ? `unlocks ${day}` : 'not open yet';
  }

  get hasDatamined(): boolean {
    return this.raids.some((r) => r.bosses.some((b) => b.datamined));
  }

  get rows(): RaidView[] {
    const open = this.open;
    const opensLabel = this.opensLabel;
    const art = this.art;
    return this.raids.map((raid) => {
      const killed = raid.bosses.filter((b) => b.firstKillAt !== null).length;
      const nextId = open ? (raid.bosses.find((b) => b.firstKillAt === null)?.id ?? null) : null;
      return {
        raid,
        art: sceneArt(art[raid.id]),
        killed,
        tally: tallyOf(killed, raid.bosses.length, raid),
        slots: raid.bosses.map((boss) => slotView(boss, open, nextId, opensLabel)),
      };
    });
  }
}

if (!customElements.get('vintage-boss-ledger')) {
  await VintageBossLedger.define({ name: 'vintage-boss-ledger', template, styles });
}
