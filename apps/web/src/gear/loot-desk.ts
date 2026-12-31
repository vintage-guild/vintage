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
import type {
  BisSlotRaider,
  GargulAwardChange,
  GargulAwardFacts,
  GargulAwardView,
  GargulRoll,
  LootItemDetails,
  LootTierView,
  RollType,
} from '@vintage/loot/contract';
import { bisConflict } from '@vintage/loot-core';
import {
  fitsGearSlot,
  GEAR_SLOT_LABELS,
  GEAR_SLOTS,
  type GearSlot,
  gearItems,
  type WornSlot,
} from '@vintage/loot-table';
import { getCommandClient } from '@vintage/ui-kit/client';
import { deskStyles } from '@vintage/ui-kit/elements/desk-styles';
import { spellIconUrl } from '@vintage/wow-data';
import { formatLongDate } from '../dates';
import './bis-grid';
import {
  addItems,
  characterLink,
  classColor,
  installItemTips,
  itemIcon,
  itemName,
  itemQuality,
  itemSlot,
  itemStyles,
  loadItemBook,
  nightLabel,
  pill,
  pillStyles,
  rollLabel,
  tierLabel,
} from './items';

const PLACES: Partial<Record<WornSlot, string>> = {
  finger: 'rings',
  trinket: 'trinkets',
  'main-hand': 'weapons',
  'off-hand': 'weapons',
  'one-hand': 'weapons',
  'two-hand': 'weapons',
};
const placeOf = (slot: WornSlot | null) => (slot ? (PLACES[slot] ?? slot) : 'that slot');

/** One of a raider's places, as "Uses X's BIS for …" says it. */
function oneOf(slot: WornSlot): string {
  if (slot === 'finger') return 'one ring';
  if (slot === 'trinket') return 'one trinket';
  if (slot === 'two-hand') return 'main hand and off hand';
  if (slot === 'main-hand' || slot === 'off-hand') return slot.replace('-', ' ');
  return slot === 'one-hand' ? 'one weapon slot' : slot;
}

type LootView = 'awards' | 'slots';

/** The winner select's value for a disenchanted item; no character name has a bar in it. */
const DISENCHANTED = '|de|';

const sameName = (a: string | null, b: string | null) => a?.toLowerCase() === b?.toLowerCase();

/** What narrows the awards besides the raid; an empty one narrows nothing. */
interface Filters {
  /** The winner's name in lower case. */
  player: string;
  roll: '' | RollKind;
  slot: '' | GearSlot;
}

type RollKind = RollType | 'none' | 'disenchanted';

interface FilterOption {
  value: string;
  label: string;
}

const NO_FILTERS: Filters = { player: '', roll: '', slot: '' };

const ROLL_KINDS: readonly { value: RollKind; label: string }[] = [
  { value: 'bis', label: rollLabel('bis') },
  { value: 'ms', label: rollLabel('ms') },
  { value: 'os', label: rollLabel('os') },
  { value: 'none', label: rollLabel(null) },
  { value: 'disenchanted', label: 'Disenchanted' },
];

/** The gear slots with both rings as one, and both trinkets. */
const SLOT_KINDS: readonly { value: GearSlot; label: string }[] = GEAR_SLOTS.filter(
  (slot) => !slot.endsWith('-2'),
).map((slot) => ({ value: slot, label: GEAR_SLOT_LABELS[slot].replace(/ \d$/, '') }));

const rollKind = (award: GargulAwardView): RollKind =>
  award.winner ? (award.rollType ?? 'none') : 'disenchanted';

const fitsSlot = (award: GargulAwardView, slot: GearSlot) =>
  award.slot !== null && fitsGearSlot(slot, award.slot);

interface Night {
  night: string;
  name: string | null;
}

const raidLabel = ({ night, name }: Night) => [name, nightLabel(night)].filter(Boolean).join(' · ');

interface Listed {
  tier: LootTierView;
  tiers: LootTierView[];
  nights: Night[];
  awards: GargulAwardView[];
  items: LootItemDetails[];
  raiders: { name: string; class: string }[];
}

interface Draft {
  /** Null while adding an award. */
  ref: string | null;
  /** The raid an added award is for. */
  night: string;
  itemText: string;
  itemId: number | null;
  winner: string;
  rollType: RollType | null;
  reason: string;
}

type Change = GargulAwardView['changes'][number];

const factsText = (facts: GargulAwardFacts) =>
  [
    itemName(facts.itemId, facts.itemName),
    facts.winner ?? 'Disenchanted',
    ...(facts.winner ? [rollLabel(facts.rollType)] : []),
  ].join(', ');

const VERBS: Record<GargulAwardChange['action'], string> = {
  added: 'added this award',
  edited: 'changed this award',
  removed: 'removed this award',
  restored: 'restored this award',
};

/** "Aeryn changed this award from Gloves, Bram, BIS to Gloves, Mina, BIS." */
function changeText({ action, byName, before, after }: Change): string {
  const who = byName ?? 'An officer';
  if (action === 'edited' && before && after) {
    const [from, to] = [factsText(before), factsText(after)];
    if (from === to) return `${who} confirmed this award.`;
    return `${who} changed ${from} to ${to}.`;
  }
  return `${who} ${VERBS[action]}.`;
}

function issueText(award: GargulAwardView): string {
  const { issue } = award;
  switch (issue?.kind) {
    case 'repeat': {
      const items = issue.wins.map((win) => itemName(win.itemId, win.itemName)).join(' and ');
      return `Not counted, BIS for ${placeOf(award.slot)} already used on ${items}`;
    }
    case 'duplicate':
      return 'Possible duplicate';
    case 'no-roll':
      return 'No roll recorded';
    case 'several-rolls':
      return 'Rolled more than once';
    case 'unknown-slot':
      return 'Unknown slot, not counted';
    default:
      return '';
  }
}

const tagOf = (award: GargulAwardView): string => {
  if (award.removed) return 'Removed · Officers only';
  if (!award.exported) return 'Added';
  const { exported } = award;
  const same =
    exported.itemId === award.itemId &&
    sameName(exported.winner, award.winner) &&
    exported.rollType === award.rollType;
  return same ? '' : 'Edited';
};

const formTemplate = html<AwardForm>`
  <datalist id="item-list">
    ${repeat((x) => x.desk.itemMatches, html<string>`<option value="${(n) => n}"></option>`)}
  </datalist>
  <form class="panel" @submit="${(x, c) => x.desk.saveDraft(c.event)}">
    <div class="grid">
      ${when(
        (x) => x.desk.draft && !x.desk.draft.ref,
        html<AwardForm>`<label class="field wide"
          >Raid
          <select
            name="night"
            @change="${(x, c) => x.desk.change({ night: (c.event.target as HTMLSelectElement).value })}"
          >
            ${repeat(
              (x) => x.desk.nights,
              html<Night, AwardForm>`<option
                value="${(n) => n.night}"
                :selected="${(n, c) => c.parent.desk.draft?.night === n.night}"
              >
                ${raidLabel}
              </option>`,
            )}
          </select>
        </label>`,
      )}
      <label class="field"
        >Item
        <input
          name="item"
          list="item-list"
          autocomplete="off"
          required
          :value="${(x) => x.desk.draft?.itemText ?? ''}"
          @input="${(x, c) => x.desk.typeItem((c.event.target as HTMLInputElement).value)}"
        />
      </label>
      <label class="field"
        >Winner
        <select
          name="winner"
          required
          @change="${(x, c) => x.desk.change({ winner: (c.event.target as HTMLSelectElement).value })}"
        >
          <option value="" ?selected="${(x) => !x.desk.draft?.winner}"></option>
          ${repeat(
            (x) => x.desk.winners,
            html<string, AwardForm>`<option
              value="${(n) => n}"
              ?selected="${(n, c) => sameName(c.parent.desk.draft?.winner ?? null, n)}"
            >
              ${(n) => n}
            </option>`,
          )}
          <option value="${DISENCHANTED}" ?selected="${(x) => x.desk.draft?.winner === DISENCHANTED}">
            Disenchanted
          </option>
        </select>
      </label>
      <label class="field"
        >Won with
        <select
          name="rollType"
          ?disabled="${(x) => x.desk.draft?.winner === DISENCHANTED}"
          @change="${(x, c) =>
            x.desk.change({
              rollType: ((c.event.target as HTMLSelectElement).value || null) as RollType | null,
            })}"
        >
          ${repeat(
            () => ['bis', 'ms', 'os', ''] as const,
            html<RollType | '', AwardForm>`<option
              value="${(t) => t}"
              ?selected="${(t, c) => (c.parent.desk.draft?.rollType ?? '') === t}"
            >
              ${(t) => rollLabel(t || null)}
            </option>`,
          )}
        </select>
      </label>
      <label class="field wide"
        >Reason
        <input
          name="reason"
          autocomplete="off"
          minlength="3"
          maxlength="240"
          placeholder="Awarded to the wrong person in game"
          :value="${(x) => x.desk.draft?.reason ?? ''}"
          @input="${(x, c) => x.desk.change({ reason: (c.event.target as HTMLInputElement).value })}"
        />
      </label>
    </div>
    ${when(
      (x) => x.desk.effect,
      html<AwardForm>`<p class="${(x) => `effect ${x.desk.effect?.blocked ? 'blocked' : ''}`}" role="status">
        ${(x) => x.desk.effect?.text}
      </p>`,
    )}
    ${when((x) => x.desk.formError, html<AwardForm>`<p class="error" role="alert">${(x) => x.desk.formError}</p>`)}
    <div class="actions">
      <button type="submit" class="primary" ?disabled="${(x) => !x.desk.canSave}">
        ${(x) => (x.desk.draft?.ref ? 'Save' : 'Add award')}
      </button>
      <button type="button" @click="${(x) => x.desk.close()}">Cancel</button>
      ${when(
        (x) => x.desk.draft?.ref,
        html<AwardForm>`<button
          type="button"
          class="danger push"
          ?disabled="${(x) => x.desk.saving || !x.desk.hasReason}"
          @click="${(x) => x.desk.removeAward()}"
        >
          Remove award
        </button>`,
      )}
    </div>
  </form>
`;

const changesView = html<GargulAwardView, LootDesk>`
  <div>
    <h3>Changes</h3>
    ${when((a) => !a.changes.length, html`<p class="note">Same as the export.</p>`)}
    <ul>
      ${repeat(
        (a) => a.changes,
        html<Change>`<li>
          ${changeText} ${(ch) => ch.reason}
          <span class="note">${(ch) => formatLongDate(ch.at)}</span>
        </li>`,
      )}
    </ul>
    ${when(
      (a) => tagOf(a) === 'Edited',
      html<GargulAwardView, LootDesk>`<button
        type="button"
        ?disabled="${(_a, c) => c.parent.saving}"
        @click="${(a, c) => c.parent.restore(a)}"
      >
        Back to the export
      </button>`,
    )}
  </div>
`;

const details = html<GargulAwardView, LootDesk>`
  <div class="${(_a, c) => `panel ${c.parent.readOnly ? '' : 'cols'}`}">
    <div>
      <h3>Rolls</h3>
      ${when((a) => !a.rolls.length, html`<p class="note">No rolls in the export.</p>`)}
      <ul>
        ${repeat(
          (a) => a.rolls,
          html<GargulRoll>`<li>
            <span class="amount">${(r) => r.amount}</span>
            <b style="${(r) => classColor(r.class)}">${(r) => r.player}</b>
            ${when(
              (r) => r.type,
              pill<GargulRoll>((r) => r.type),
            )}
            ${when((r) => !r.type, html`<span class="pill none">Other</span>`)}
          </li>`,
        )}
      </ul>
    </div>
    ${when((_a, c) => !c.parent.readOnly, changesView)}
  </div>
`;

/** With the icon of the game's Disenchant spell (13262 in Forever). */
const disenchantedLabel = html`<span class="disenchanted"
  ><img
    src="${() => spellIconUrl('spell_holy_removecurse')}"
    alt=""
    width="20"
    height="20"
    loading="lazy"
    decoding="async"
    referrerpolicy="no-referrer"
  />Disenchanted</span
>`;

const nightHeading = html<GargulAwardView, LootDesk>`<h3 class="night">
  <button
    type="button"
    aria-expanded="${(a, c) => String(!c.parent.isCollapsed(a.night))}"
    @click="${(a, c) => c.parent.toggleNight(a.night)}"
  >
    <span class="raid">${(a, c) => c.parent.raidOf(a)}</span>
    <span class="total">${(a, c) => c.parent.totalOf(a.night)}</span>
  </button>
</h3>`;

const awardLine = html<GargulAwardView, LootDesk>`
  <div class="${(a, c) => `row ${!c.parent.readOnly && issueText(a) ? 'ask' : ''} ${a.removed ? 'gone' : ''}`}" data-ref="${(a) => a.ref}">
    <span
      class="item"
      tabindex="0"
      data-item="${(a) => a.itemId}"
      data-item-name="${(a) => a.itemName}"
      data-won="${(a) => (a.winner && !a.removed ? a.awardedAt : null)}"
    >
      ${itemIcon<GargulAwardView>((a) => a.itemId)}
      <span>
        <span class="${(a) => `item-name ${itemQuality(a.itemId)}`}"
          >${(a) => itemName(a.itemId, a.itemName)}</span
        >
        ${when(
          (a, c) => !c.parent.readOnly && issueText(a),
          html<GargulAwardView>`<span class="issue">${issueText}</span>`,
        )}
      </span>
    </span>
    <span>
      ${when(
        (a) => a.winner,
        characterLink<GargulAwardView>((a) => ({ name: a.winner ?? '', class: a.winnerClass })),
      )}
      ${when((a) => !a.winner, disenchantedLabel)}
      ${when(
        (a, c) => !c.parent.readOnly && tagOf(a),
        html<GargulAwardView>`<span class="tag">${tagOf}</span>`,
      )}
    </span>
    <span>
      ${when(
        (a) => a.winner,
        pill<GargulAwardView>((a) => a.rollType),
      )}
      ${when((a) => !a.winner, html`<span class="pill de">Disenchanted</span>`)}
    </span>
    <span class="row-actions">
      <button
        type="button"
        aria-expanded="${(a, c) => String(c.parent.openRef === a.ref && !c.parent.draft)}"
        aria-label="${(a) => `Rolls for ${itemName(a.itemId, a.itemName)}`}"
        @click="${(a, c) => c.parent.toggleRolls(a.ref)}"
      >
        Rolls
      </button>
      ${when(
        (a) => a.removed,
        html<GargulAwardView, LootDesk>`<button
          type="button"
          ?disabled="${(_a, c) => c.parent.saving}"
          @click="${(a, c) => c.parent.restore(a)}"
        >
          Restore
        </button>`,
      )}
      ${when(
        (a, c) => !a.removed && !c.parent.readOnly,
        html<GargulAwardView, LootDesk>`<button
          type="button"
          aria-label="${(a) => `Edit ${itemName(a.itemId, a.itemName)}`}"
          @click="${(a, c) => c.parent.edit(a)}"
        >
          Edit
        </button>`,
      )}
    </span>
  </div>
  ${when((a, c) => c.parent.openRef === a.ref && !c.parent.draft, details)}
  ${when(
    (a, c) => c.parent.draft?.ref === a.ref,
    html<
      GargulAwardView,
      LootDesk
    >`<vintage-award-form :desk="${(_a, c) => c.parent}"></vintage-award-form>`,
  )}
`;

const awardRow = html<GargulAwardView, LootDesk>`
  ${when((a, c) => c.parent.startsNight(a), nightHeading)}
  ${when((a, c) => !c.parent.isCollapsed(a.night), awardLine)}
`;

const issuesButton = html<LootDesk>`
  <button
    type="button"
    aria-pressed="${(x) => String(x.onlyIssues)}"
    ?disabled="${(x) => !x.issueCount && !x.onlyIssues}"
    @click="${(x) => {
      x.onlyIssues = !x.onlyIssues;
      x.close();
    }}"
  >
    ${(x) => (x.onlyIssues ? 'Show all' : `Needs a look · ${x.issueCount}`)}
  </button>
`;

const filterSelect = (key: keyof Filters, label: string, all: string) => html<LootDesk>`
  <select
    aria-label="${label}"
    @change="${(x, c) => x.filterBy(key, (c.event.target as HTMLSelectElement).value)}"
  >
    <option value="" :selected="${(x) => !x.filters[key]}">${all}</option>
    ${repeat(
      (x) => x.filterOptions[key],
      html<FilterOption, LootDesk>`<option
        value="${(o) => o.value}"
        :selected="${(o, c) => c.parent.filters[key] === o.value}"
      >
        ${(o) => o.label}
      </option>`,
    )}
  </select>
`;

const filterControls = html<LootDesk>`
  ${filterSelect('player', 'Player', 'All players')}
  ${filterSelect('roll', 'Roll type', 'All roll types')}
  ${filterSelect('slot', 'Item slot', 'All slots')}
  ${when(
    (x) => x.filtered,
    html<LootDesk>`<button type="button" @click="${(x) => x.clearFilters()}">Clear filters</button>`,
  )}
`;

const addButtons = html<LootDesk>`
  <span class="adds push">
  ${when(
    (x) => x.nights.length,
    html<LootDesk>`<button type="button" @click="${(x) => x.add()}">Add award</button>`,
  )}
  <button
    type="button"
    class="primary"
    aria-expanded="${(x) => String(x.importing)}"
    @click="${(x) => x.toggleImport()}"
  >
    Import from Gargul
  </button>
  </span>
`;

const awardsView = html<LootDesk>`
  <div class="bar">
    ${when(
      (x) => x.nights.length,
      html<LootDesk>`<select
          aria-label="Raid"
          @change="${(x, c) => x.selectNight((c.event.target as HTMLSelectElement).value)}"
        >
          <option value="" :selected="${(x) => !x.night}">All events</option>
          ${repeat(
            (x) => x.nights,
            html<Night, LootDesk>`<option
              value="${(n) => n.night}"
              :selected="${(n, c) => c.parent.night === n.night}"
            >
              ${raidLabel}
            </option>`,
          )}
        </select>
        ${filterControls} ${when((x) => !x.readOnly, issuesButton)}`,
    )}
    ${when((x) => !x.readOnly, addButtons)}
  </div>
  ${when(
    (x) => x.importing,
    html<LootDesk>`<form class="panel box" @submit="${(x, c) => x.importLoot(c.event)}">
      <label class="field"
        >Gargul export
        <textarea
          name="export"
          rows="7"
          required
          spellcheck="false"
          placeholder="Paste the Detailed (JSON) export"
        ></textarea>
      </label>
      <p class="note">Awards you’ve corrected keep your changes.</p>
      ${when((x) => x.formError, html<LootDesk>`<p class="error" role="alert">${(x) => x.formError}</p>`)}
      <div class="actions">
        <button type="submit" class="primary" ?disabled="${(x) => x.saving}">Import</button>
        <button type="button" @click="${(x) => x.toggleImport()}">Cancel</button>
      </div>
    </form>`,
  )}
  ${when((x) => x.draft && !x.draft.ref, html<LootDesk>`<vintage-award-form class="box" :desk="${(x) => x}"></vintage-award-form>`)}
  ${when(
    (x) => x.nights.length,
    html<LootDesk>`<div class="list">
      <div class="row head" aria-hidden="true">
        <span>Item</span><span>Winner</span><span>Won with</span><span></span>
      </div>
      ${repeat((x) => x.shownAwards, awardRow)}
      ${when(
        (x) => !x.shownAwards.length,
        html<LootDesk>`<div class="row">
          <span class="note"
            >${(x) => (x.filtered ? 'No loot matches these filters.' : 'Nothing to check.')}</span
          >
        </div>`,
      )}
    </div>`,
  )}
  ${when(
    (x) => x.loaded && !x.nights.length && !x.error,
    html`<p class="note">No loot in this tier yet.</p>`,
  )}
`;

const tierButtons = html<LootDesk>`
  <button type="button" aria-expanded="${(x) => String(x.tierForm === 'edit')}" @click="${(x) => x.openTier('edit')}">
    Edit tier
  </button>
  <button type="button" aria-expanded="${(x) => String(x.tierForm === 'new')}" @click="${(x) => x.openTier('new')}">
    Start new tier
  </button>
`;

const template = html<LootDesk>`
  <div class="bar">
    <div class="views">
      ${repeat(
        () => ['awards', 'slots'] as const,
        html<LootView, LootDesk>`<button
          type="button"
          aria-pressed="${(v, c) => String(c.parent.view === v)}"
          @click="${(v, c) => c.parent.show(v)}"
        >
          ${(v) => (v === 'slots' ? 'BIS slots' : 'Loot log')}
        </button>`,
      )}
    </div>
    <span class="push"></span>
    ${when(
      (x) => x.tiers.length,
      html<LootDesk>`<select
        aria-label="Raid tier"
        @change="${(x, c) => x.selectTier((c.event.target as HTMLSelectElement).value)}"
      >
        ${repeat(
          (x) => x.tiers,
          html<LootTierView, LootDesk>`<option
            value="${(t) => t.id}"
            ?selected="${(t, c) => c.parent.tierId === t.id}"
          >
            ${tierLabel}
          </option>`,
        )}
      </select>`,
    )}
    ${when((x) => !x.readOnly, tierButtons)}
  </div>
  ${when(
    (x) => x.tierForm,
    html<LootDesk>`<form class="panel box" @submit="${(x, c) => x.saveTier(c.event)}">
      <div class="grid">
        <label class="field"
          >${(x) => (x.tierForm === 'new' ? 'New tier' : 'Name')}
          <input
            name="tier"
            required
            maxlength="60"
            autocomplete="off"
            :value="${(x) => x.tierName}"
            @input="${(x, c) => {
              x.tierName = (c.event.target as HTMLInputElement).value;
            }}"
          />
        </label>
        ${when(
          (x) => x.tierForm === 'new' || x.currentTier?.startsOn,
          html<LootDesk>`<label class="field"
            >First raid
            <input
              type="date"
              name="startsOn"
              required
              :value="${(x) => x.tierStartsOn}"
              @input="${(x, c) => {
                x.tierStartsOn = (c.event.target as HTMLInputElement).value;
              }}"
            />
          </label>`,
        )}
      </div>
      ${when(
        (x) => x.tierForm === 'new',
        html<LootDesk>`<p class="effect">
          Everyone’s BIS slots start empty. ${(x) => x.tiers[0]?.name} moves to the archive with its
          awards.
        </p>`,
      )}
      ${when((x) => x.formError, html<LootDesk>`<p class="error" role="alert">${(x) => x.formError}</p>`)}
      <div class="actions">
        <button type="submit" class="primary" ?disabled="${(x) => x.saving}">
          ${(x) => (x.tierForm === 'new' ? 'Start tier' : 'Save')}
        </button>
        <button type="button" @click="${(x) => x.close()}">Cancel</button>
      </div>
    </form>`,
  )}
  <p class="status success" role="status">${(x) => x.status}</p>
  ${when((x) => x.error, html<LootDesk>`<p class="error" role="alert">${(x) => x.error}</p>`)}
  ${when((x) => x.view === 'awards', awardsView)}
  ${when(
    (x) =>
      x.view === 'slots' &&
      x.readOnly &&
      x.loaded &&
      !x.error &&
      !x.slotRaiders.length &&
      !x.slotOthers.length,
    html`<p class="note">Nobody has won loot in this tier yet.</p>`,
  )}
  ${when(
    (x) => x.view === 'slots' && (!x.readOnly || x.slotRaiders.length),
    html<LootDesk>`<vintage-bis-grid
        ?pickable="${(x) => !x.readOnly}"
        :raiders="${(x) => x.slotRaiders}"
        @award-picked="${(x, c) => x.goTo((c.event as CustomEvent<string>).detail)}"
      ></vintage-bis-grid>
      ${when((x) => !x.readOnly, html`<p class="note">Click an item to correct it.</p>`)}`,
  )}
  ${when(
    (x) => x.view === 'slots' && x.slotOthers.length,
    html<LootDesk>`<details class="others">
      <summary>Recruits and pugs · ${(x) => x.slotOthers.length}</summary>
      <vintage-bis-grid
        ?pickable="${(x) => !x.readOnly}"
        :raiders="${(x) => x.slotOthers}"
        @award-picked="${(x, c) => x.goTo((c.event as CustomEvent<string>).detail)}"
      ></vintage-bis-grid>
    </details>`,
  )}
`;

const styles = css`
  /* The slots table scrolls inside the desk instead of widening the page. */
  :host {
    min-inline-size: 0;
  }

  .others {
    margin-block-start: var(--space-md);
  }

  .others summary {
    inline-size: fit-content;
    margin-block-end: var(--space-sm);
    color: var(--color-text-secondary);
    font-weight: var(--font-weight-bold);
    cursor: pointer;
  }

  .bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-sm);
    margin-block-end: var(--space-md);
  }

  .push {
    margin-inline-start: auto;
  }

  .views {
    display: flex;
    gap: var(--space-xs);
  }

  .adds {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-sm);
  }

  .views button {
    border-color: transparent;
    background: none;
    color: var(--color-text-secondary);
  }

  .views button[aria-pressed='true'] {
    border-color: var(--color-border-strong);
    background: var(--color-surface-raised);
    color: var(--color-text-primary);
  }

  .status,
  :host > .error {
    margin-block-end: var(--space-md);
  }

  h3 {
    margin: 0;
    font: var(--font-weight-bold) var(--font-size-md) var(--font-family-display);
  }

  .list {
    border: var(--border-width-thin) solid var(--color-border-default);
    border-radius: 0.5rem;
    overflow: hidden;
  }

  .row {
    --disenchanted: color-mix(in srgb, var(--color-quality-epic) 60%, var(--color-text-primary));

    display: grid;
    grid-template-columns: minmax(0, 2.2fr) minmax(0, 1.5fr) 6.5rem auto;
    gap: var(--space-md);
    align-items: center;
    padding: 0.55rem 0.875rem;
    border-block-start: var(--border-width-thin) solid var(--color-border-default);
    background: var(--color-surface-raised);
  }

  .row.head {
    grid-template-columns: minmax(0, 2.2fr) minmax(0, 1.5fr) 6.5rem 8.4rem;
    border-block-start: 0;
    background: none;
    color: var(--color-text-secondary);
    font-size: var(--desk-font-size-label);
    font-weight: var(--font-weight-bold);
  }

  .night {
    border-block-start: var(--border-width-thin) solid var(--color-border-default);
    background: var(--color-surface-sunken);
  }

  .night button {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    inline-size: 100%;
    padding: 0.6rem 0.875rem;
    border: 0;
    border-radius: 0;
    background: none;
    color: inherit;
    font: inherit;
    text-align: start;
    cursor: pointer;
  }

  .night button:hover {
    background: var(--color-surface-raised);
  }

  /* The list clips its overflow, so the ring goes inside. */
  .night button:focus-visible {
    outline-offset: calc(-1 * var(--border-width-thin) - 2px);
  }

  .night button::before {
    flex: none;
    inline-size: 0.4rem;
    block-size: 0.4rem;
    border: solid currentcolor;
    border-width: 0 2px 2px 0;
    rotate: 45deg;
    content: '';
  }

  .night button[aria-expanded='false']::before {
    rotate: -45deg;
  }

  .total {
    margin-inline-start: auto;
    color: var(--color-text-secondary);
    font: var(--font-size-sm) var(--font-family-sans);
    white-space: nowrap;
  }

  .row.ask {
    box-shadow: inset 4px 0 0 var(--color-signup-tentative);
  }

  /* The tag says who sees the row, so it stays at full strength. */
  .row.gone > :not(.row-actions) > :not(.tag) {
    opacity: 0.6;
  }

  .row.gone .item-name {
    text-decoration: line-through;
  }

  .icon {
    --icon: 2rem;
  }

  .issue {
    display: block;
    color: var(--color-signup-tentative);
    font-size: var(--font-size-xs);
  }

  .tag {
    margin-inline-start: 0.4rem;
    color: var(--color-accent-secondary);
    font-size: var(--font-size-xs);
  }

  .disenchanted {
    --to: color-mix(in srgb, var(--color-quality-rare) 55%, var(--color-text-primary));

    display: inline-flex;
    align-items: center;
    vertical-align: middle;
    gap: 0.4rem;
    background: linear-gradient(90deg, var(--disenchanted), var(--to));
    background-clip: text;
    color: transparent;
    font-weight: var(--font-weight-bold);
    white-space: nowrap;
  }

  .disenchanted img {
    border-radius: 0.2rem;
  }

  @media (forced-colors: active) {
    .disenchanted {
      color: CanvasText;
    }
  }

  .pill.de {
    border-color: var(--disenchanted);
    color: var(--disenchanted);
  }

  .row-actions {
    display: flex;
    justify-content: flex-end;
    gap: 0.375rem;
    min-inline-size: 8.4rem;
  }

  .panel {
    padding: var(--space-md) 0.875rem;
    background: var(--color-surface-sunken);
  }

  .list > .panel {
    border-block-start: var(--border-width-thin) solid var(--color-border-default);
  }

  .box {
    display: block;
    margin-block-end: var(--space-md);
    border: var(--border-width-thin) solid var(--color-border-default);
    border-radius: 0.5rem;
    overflow: hidden;
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: var(--space-md);
  }

  .wide {
    grid-column: 1 / -1;
  }

  .effect {
    margin: var(--space-md) 0 0;
    padding: 0.5rem 0.7rem;
    border-inline-start: 4px solid var(--color-accent-secondary);
    background: var(--color-surface-raised);
  }

  .effect.blocked {
    border-color: var(--color-feedback-danger);
  }

  .panel > :is(.actions, .error, .note) {
    margin-block-start: var(--space-md);
  }

  .danger {
    color: var(--color-feedback-danger);
  }

  .cols {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--space-lg);
  }

  .panel ul {
    display: grid;
    gap: 0.3rem;
    margin: 0.4rem 0 0;
    padding: 0;
    list-style: none;
  }

  .cols button {
    margin-block-start: var(--space-sm);
  }

  .amount {
    display: inline-block;
    min-inline-size: 2rem;
    font-family: var(--font-family-mono);
  }

  @media (max-width: 52rem) {
    .grid,
    .cols {
      grid-template-columns: minmax(0, 1fr);
    }

    .row {
      grid-template-columns: minmax(0, 1fr) auto;
    }

    .row.head {
      display: none;
    }

    .row > .item,
    .row > .row-actions {
      grid-column: 1 / -1;
    }
  }
`;

/** The add and edit form. The desk holds what is being edited; this only draws it. */
export class AwardForm extends FASTElement {
  @observable desk!: LootDesk;

  connectedCallback(): void {
    super.connectedCallback();
    this.shadowRoot?.querySelector<HTMLElement>('input')?.focus();
  }
}

/**
 * What `/loot` shows: every award with its rolls, and the BIS slots each raider has used. Officers
 * also import a Gargul export (`gargul-import`), correct the awards (`gargul-award-*`), and start or
 * change a tier (`loot-tier-*`). `readonly` leaves those out, for everyone else.
 */
export class LootDesk extends FASTElement {
  @attr({ attribute: 'readonly', mode: 'boolean' }) readOnly = false;
  @observable view: LootView = 'awards';
  @observable tiers: LootTierView[] = [];
  @observable tierId = '';
  @observable nights: Night[] = [];
  /** The raid showing; empty for the whole tier. */
  @observable night = '';
  @observable filters: Filters = NO_FILTERS;
  /** The raids folded to their headings in the whole tier's list. */
  @observable collapsed: readonly string[] = [];
  @observable awards: GargulAwardView[] = [];
  @observable raiders: Listed['raiders'] = [];
  @observable slotRaiders: BisSlotRaider[] = [];
  /** Winners without a raiding rank: recruits, and pugs from outside the guild. */
  @observable slotOthers: BisSlotRaider[] = [];
  @observable onlyIssues = false;
  @observable openRef = '';
  @observable draft: Draft | null = null;
  @observable importing = false;
  @observable tierForm: 'new' | 'edit' | null = null;
  @observable tierName = '';
  @observable tierStartsOn = '';
  @observable loaded = false;
  @observable saving = false;
  @observable status = '';
  @observable error = '';
  @observable formError = '';
  private removeTips?: () => void;

  @volatile
  get currentTier(): LootTierView | undefined {
    return this.tiers.find((tier) => tier.id === this.tierId);
  }

  /** The chosen raid's awards, or the whole tier's with the latest raid first, as filtered. */
  @volatile
  private get filteredAwards(): GargulAwardView[] {
    const { player, roll, slot } = this.filters;
    const nights = this.night ? [this.night] : this.nights.map((n) => n.night);
    return nights.flatMap((night) =>
      this.awards.filter(
        (award) =>
          award.night === night &&
          (!player || award.winner?.toLowerCase() === player) &&
          (!roll || rollKind(award) === roll) &&
          (!slot || fitsSlot(award, slot)),
      ),
    );
  }

  @volatile
  get filtered(): boolean {
    return Object.values(this.filters).some(Boolean);
  }

  /** What each filter offers: only what the tier has, whichever raid is showing. */
  @volatile
  get filterOptions(): Record<keyof Filters, readonly FilterOption[]> {
    const { awards } = this;
    const players = new Map<string, string>();
    for (const { winner } of awards) {
      if (winner && !players.has(winner.toLowerCase())) players.set(winner.toLowerCase(), winner);
    }
    return {
      player: [...players]
        .map(([value, label]) => ({ value, label }))
        .sort((a, b) => a.label.localeCompare(b.label)),
      roll: ROLL_KINDS.filter(({ value }) => awards.some((award) => rollKind(award) === value)),
      slot: SLOT_KINDS.filter(({ value }) => awards.some((award) => fitsSlot(award, value))),
    };
  }

  @volatile
  get issueCount(): number {
    return this.filteredAwards.filter((award) => award.issue).length;
  }

  @volatile
  get shownAwards(): GargulAwardView[] {
    return this.onlyIssues
      ? this.filteredAwards.filter((award) => award.issue)
      : this.filteredAwards;
  }

  /** Whether a raid's heading goes above this award: the first of its night in the whole tier. */
  startsNight(award: GargulAwardView): boolean {
    return !this.night && this.shownAwards.find((a) => a.night === award.night) === award;
  }

  /** One raid on its own has no heading to unfold it with, so it always shows. */
  isCollapsed(night: string): boolean {
    return !this.night && this.collapsed.includes(night);
  }

  toggleNight(night: string): void {
    this.close();
    this.collapsed = this.collapsed.includes(night)
      ? this.collapsed.filter((n) => n !== night)
      : [...this.collapsed, night];
  }

  /** "8 items", or "2 of 8 items" while something narrows the list. Removed awards don't count. */
  totalOf(night: string): string {
    const count = (awards: GargulAwardView[]) =>
      awards.filter((award) => award.night === night && !award.removed).length;
    const total = count(this.awards);
    const items = `${total} item${total === 1 ? '' : 's'}`;
    return this.filtered || this.onlyIssues ? `${count(this.shownAwards)} of ${items}` : items;
  }

  raidOf(award: GargulAwardView): string {
    const raid = this.nights.find((n) => n.night === award.night);
    return raid ? raidLabel(raid) : '';
  }

  /** The guild's raiders, and anyone who rolled or won this tier. */
  @volatile
  get winners(): string[] {
    const names = new Map<string, string>();
    for (const name of [
      ...this.raiders.map((raider) => raider.name),
      ...this.awards.flatMap((award) => [
        award.winner ?? '',
        ...award.rolls.map((roll) => roll.player),
      ]),
    ]) {
      if (name && !names.has(name.toLowerCase())) names.set(name.toLowerCase(), name);
    }
    return [...names.values()].sort((a, b) => a.localeCompare(b));
  }

  @volatile
  get itemMatches(): string[] {
    const text = this.draft?.itemText.trim().toLowerCase() ?? '';
    if (text.length < 2 || this.draft?.itemId) return [];
    const names = gearItems()
      .filter((item) => item.itemName.toLowerCase().includes(text))
      .sort((a, b) => b.itemLevel - a.itemLevel)
      .map((item) => item.itemName);
    return [...new Set(names)].slice(0, 20);
  }

  @volatile
  get hasReason(): boolean {
    return (this.draft?.reason.trim().length ?? 0) >= 3;
  }

  /** What saving would do to anyone's BIS slots; `blocked` when it would make a repeat. */
  @volatile
  get effect(): { text: string; blocked: boolean } | null {
    const { draft } = this;
    if (!draft) return null;
    if (!draft.itemId) {
      return draft.itemText.trim().length > 2 && this.itemMatches.length === 0
        ? { text: 'No item by that name. Try its item ID.', blocked: true }
        : null;
    }
    const slot = itemSlot(draft.itemId);
    const before = this.awards.find((award) => award.ref === draft.ref);
    if (draft.rollType === 'bis' && slot && draft.winner && draft.winner !== DISENCHANTED) {
      const won = this.awards.flatMap((award) =>
        award.ref !== draft.ref &&
        !award.removed &&
        award.rollType === 'bis' &&
        award.slot &&
        award.issue?.kind !== 'repeat' &&
        sameName(award.winner, draft.winner)
          ? [{ slot: award.slot, award }]
          : [],
      );
      const used = bisConflict(won, slot);
      if (used) {
        const items = used.map((win) => itemName(win.award.itemId, win.award.itemName));
        return {
          text: `${draft.winner} already used BIS for ${placeOf(slot)} on ${items.join(' and ')}. Change the winner or roll type.`,
          blocked: true,
        };
      }
      return { text: `Uses ${draft.winner}’s BIS for ${oneOf(slot)}.`, blocked: false };
    }
    if (before?.rollType === 'bis' && before.winner && before.slot && !before.issue) {
      return {
        text: `${before.winner} gets their BIS for ${placeOf(before.slot)} back.`,
        blocked: false,
      };
    }
    return null;
  }

  @volatile
  get canSave(): boolean {
    const { draft } = this;
    return Boolean(
      draft?.itemId && draft.winner && this.hasReason && !this.effect?.blocked && !this.saving,
    );
  }

  connectedCallback(): void {
    super.connectedCallback();
    if (this.shadowRoot) {
      this.removeTips = installItemTips(this.shadowRoot);
    }
    void loadItemBook();
    void this.load();
  }

  disconnectedCallback(): void {
    this.removeTips?.();
    super.disconnectedCallback();
  }

  async load(tierId = this.tierId): Promise<void> {
    const input = tierId ? { tierId } : {};
    const client = getCommandClient();
    const [list, slots] = await Promise.all([
      client.read<Listed>('gargul-list', input),
      client.read<{ raiders: BisSlotRaider[]; others: BisSlotRaider[] }>('bis-slots-get', input),
    ]);
    this.loaded = true;
    if (!list.success || !list.data) {
      this.error = list.error?.message ?? 'Could not load the loot.';
      return;
    }
    this.error = '';
    const { tier, tiers, nights, awards, items, raiders } = list.data;
    addItems(items);
    this.tiers = tiers;
    this.tierId = tier.id;
    this.nights = nights;
    // An officer previewing the site as a raider is sent the removed ones too.
    this.awards = this.readOnly ? awards.filter((award) => !award.removed) : awards;
    this.raiders = raiders;
    this.slotRaiders = slots.data?.raiders ?? [];
    this.slotOthers = slots.data?.others ?? [];
    if (!nights.some((n) => n.night === this.night)) this.night = '';
    this.dropGoneFilters();
  }

  close(): void {
    this.openRef = '';
    this.draft = null;
    this.importing = false;
    this.tierForm = null;
    this.formError = '';
  }

  show(view: LootView): void {
    this.close();
    this.status = '';
    this.view = view;
    this.$emit('view-shown', view);
  }

  async selectTier(id: string): Promise<void> {
    this.close();
    this.status = '';
    this.onlyIssues = false;
    this.filters = NO_FILTERS;
    this.night = '';
    await this.load(id);
  }

  selectNight(night: string): void {
    this.close();
    this.status = '';
    this.onlyIssues = false;
    this.night = night;
  }

  filterBy(key: keyof Filters, value: string): void {
    this.close();
    this.status = '';
    this.filters = { ...this.filters, [key]: value } as Filters;
  }

  clearFilters(): void {
    this.close();
    this.filters = NO_FILTERS;
  }

  /** A correction or another tier can leave a filter on something no longer there. */
  private dropGoneFilters(): void {
    const { filters, filterOptions } = this;
    const kept = (key: keyof Filters) =>
      filterOptions[key].some(({ value }) => value === filters[key]) ? filters[key] : '';
    this.filters = { player: kept('player'), roll: kept('roll'), slot: kept('slot') } as Filters;
  }

  toggleRolls(ref: string): void {
    const open = this.openRef === ref && !this.draft;
    this.close();
    if (!open) this.openRef = ref;
  }

  toggleImport(): void {
    const open = this.importing;
    this.close();
    this.importing = !open;
  }

  edit(award: GargulAwardView): void {
    this.close();
    this.status = '';
    this.draft = {
      ref: award.ref,
      night: award.night,
      itemText: itemName(award.itemId, award.itemName),
      itemId: award.itemId,
      winner: award.winner ?? DISENCHANTED,
      rollType: award.rollType,
      reason: '',
    };
  }

  add(): void {
    this.close();
    this.status = '';
    this.draft = {
      ref: null,
      night: this.night || (this.nights[0]?.night ?? ''),
      itemText: '',
      itemId: null,
      winner: '',
      rollType: 'bis',
      reason: '',
    };
  }

  change(part: Partial<Draft>): void {
    if (this.draft) this.draft = { ...this.draft, ...part };
  }

  /** An item by its full name, or by id for one the table doesn't have. */
  typeItem(text: string): void {
    const name = text.trim().toLowerCase();
    const known =
      gearItems().find((item) => item.itemName.toLowerCase() === name)?.itemId ??
      this.awards.find((award) => award.itemName?.toLowerCase() === name)?.itemId;
    this.change({
      itemText: text,
      itemId: known ?? (/^[1-9]\d{0,8}$/.test(name) ? Number(name) : null),
    });
  }

  /** From BIS slots: the award behind an item, ready to correct. */
  goTo(ref: string): void {
    const award = this.awards.find((a) => a.ref === ref);
    if (!award) return;
    this.show('awards');
    this.night = award.night;
    this.onlyIssues = false;
    this.filters = NO_FILTERS;
    this.edit(award);
  }

  private async run(name: string, input: unknown): Promise<unknown> {
    this.saving = true;
    this.formError = '';
    this.status = '';
    const result = await getCommandClient().run(name, input);
    this.saving = false;
    if (!result.success) {
      this.formError = result.error?.message ?? 'Could not save.';
      return null;
    }
    this.close();
    this.status = result.reasoning ? `${result.reasoning}.` : 'Saved.';
    return result.data ?? {};
  }

  async saveDraft(event: Event): Promise<void> {
    event.preventDefault();
    const { draft } = this;
    if (!draft || !this.canSave) return;
    const text = draft.itemText.trim();
    const award = {
      itemId: draft.itemId,
      ...(/^\d+$/.test(text) ? {} : { itemName: text }),
      winner: draft.winner === DISENCHANTED ? null : draft.winner,
      rollType: draft.rollType,
      reason: draft.reason,
    };
    const saved = draft.ref
      ? await this.run('gargul-award-edit', { ref: draft.ref, ...award })
      : await this.run('gargul-award-add', { night: draft.night, ...award });
    if (!saved) return;
    // Added to another raid than the one showing: show that one.
    if (this.night) this.night = draft.night;
    if (!draft.ref) {
      this.filters = NO_FILTERS;
      this.collapsed = this.collapsed.filter((night) => night !== draft.night);
    }
    await this.load();
  }

  async removeAward(): Promise<void> {
    const { draft } = this;
    if (!draft?.ref) return;
    const input = { ref: draft.ref, reason: draft.reason };
    if (await this.run('gargul-award-remove', input)) await this.load();
  }

  async restore(award: GargulAwardView): Promise<void> {
    if (await this.run('gargul-award-restore', { ref: award.ref })) await this.load();
    else this.showRefusal();
  }

  /** A refusal with no form open to show it in. */
  private showRefusal(): void {
    this.error = this.formError;
    this.formError = '';
  }

  async importLoot(event: Event): Promise<void> {
    event.preventDefault();
    const text = new FormData(event.target as HTMLFormElement).get('export');
    const read = (await this.run('gargul-import', { exportString: String(text) })) as {
      nights: string[];
    } | null;
    const night = read?.nights.at(-1);
    if (!night) return;
    // The raid may belong to another tier than the one showing.
    const tier = this.tiers.find((t) => !t.startsOn || t.startsOn <= night);
    this.onlyIssues = false;
    this.filters = NO_FILTERS;
    this.collapsed = [];
    this.night = read?.nights.length === 1 ? night : '';
    await this.load(tier?.id);
  }

  openTier(form: 'new' | 'edit'): void {
    const open = this.tierForm === form;
    this.close();
    if (open) return;
    this.tierName =
      form === 'new' ? `Tier ${this.tiers.length + 1}` : (this.currentTier?.name ?? '');
    this.tierStartsOn = form === 'new' ? '' : (this.currentTier?.startsOn ?? '');
    this.tierForm = form;
  }

  async saveTier(event: Event): Promise<void> {
    event.preventDefault();
    const { tierName: name, tierStartsOn: startsOn, tierId } = this;
    const saved =
      this.tierForm === 'new'
        ? await this.run('loot-tier-start', { name, startsOn })
        : await this.run('loot-tier-update', { tierId, name, startsOn: startsOn || null });
    if (saved) await this.load((saved as LootTierView).id);
  }
}

if (!customElements.get('vintage-loot-desk')) {
  await AwardForm.define({
    name: 'vintage-award-form',
    template: formTemplate,
    styles: [deskStyles, styles],
  });
  await LootDesk.define({
    name: 'vintage-loot-desk',
    template,
    styles: [deskStyles, itemStyles, pillStyles, styles],
  });
}
