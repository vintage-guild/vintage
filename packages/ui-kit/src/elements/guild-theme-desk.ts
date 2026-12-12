import { attr, css, FASTElement, html, observable, repeat, when } from '@lushly-dev/fast-element';
import { command, failure } from '@lushly-dev/fast-element/command.js';
import {
  ACCENT_ROLE_LABELS,
  ACCENT_ROLES,
  type AccentCheck,
  type AccentColors,
  type AccentRole,
  accentChecks,
  accentOverrides,
  tokenValue,
  vintageAccent,
} from '@vintage/design-tokens';
import { getCommandClient } from '../client';
import { describeError, type ElementResult, toElementResult } from '../result';
import { deskStyles } from './desk-styles';

/** The themes a guild colors, as officers name them, and the `data-theme` each one is. */
const THEMES = [
  { key: 'dark', label: 'Dark theme', node: 'vintage-dark' },
  { key: 'light', label: 'Light theme', node: 'vintage-parchment' },
] as const;
type ThemeKey = (typeof THEMES)[number]['key'];
type ThemeDef = (typeof THEMES)[number];

/** The slice of `guild-theme-get` the desk reads (the site module's `GuildTheme`). */
export interface GuildThemeDeskTheme {
  dark: AccentColors;
  light: AccentColors;
  /** Null while the site shows the default colors. */
  updatedAt: number | null;
}

/** One color row in a theme's fieldset, with the desk it edits (rows sit two repeats deep). */
interface RoleRow {
  theme: ThemeDef;
  role: AccentRole;
  desk: VintageGuildThemeDesk;
}

const ratio = (c: AccentCheck) => `${c.ratio.toFixed(1)}:1`;

const roleTemplate = html<RoleRow>`
  <div class="color">
    <label for="${(r) => `${r.theme.key}-${r.role}`}">${(r) => ACCENT_ROLE_LABELS[r.role]}</label>
    <input
      id="${(r) => `${r.theme.key}-${r.role}`}"
      type="color"
      :value="${(r) => r.desk.shown(r.theme, r.role)}"
      @input="${(r, c) => r.desk.pick(r.theme.key, r.role, (c.event.target as HTMLInputElement).value)}"
    />
    <code>${(r) => r.desk.shown(r.theme, r.role)}</code>
    ${when(
      (r) => r.desk.colors[r.theme.key][r.role] !== undefined,
      html<RoleRow>`<button
        type="button"
        class="small"
        @click="${(r) => r.desk.clear(r.theme.key, r.role)}"
      >Use the default</button>`,
    )}
    ${when((r) => r.desk.colors[r.theme.key][r.role] === undefined, html`<small>Default</small>`)}
  </div>
`;

const themeTemplate = html<ThemeDef, VintageGuildThemeDesk>`
  <fieldset part="theme" ?disabled="${(_, c) => !c.parent.canEdit || c.parent.busy}">
    <legend>${(t) => t.label}</legend>
    <div class="colors">
      ${repeat((t, c) => ACCENT_ROLES.map((role) => ({ theme: t, role, desk: c.parent })), roleTemplate)}
    </div>
    <div class="preview" part="preview" style="${(t, c) => c.parent.previewStyle(t)}">
      <p class="preview-title">Raid <span class="hl">tonight</span> at 8</p>
      <p class="preview-actions">
        <span class="preview-button">Sign up</span>
        <span class="preview-badge">Kill</span>
      </p>
    </div>
    <ul class="checks" part="checks">
      ${repeat(
        (t, c) => c.parent.checks(t),
        html<AccentCheck>`<li class="${(c) => (c.pass ? 'pass' : 'fail')}">
          ${(c) => c.label}: <strong>${ratio}</strong>
          ${(c) => (c.pass ? '(reads well)' : `(needs ${c.min}:1)`)}
        </li>`,
      )}
      ${when(
        (t, c) => c.parent.checks(t).length === 0,
        html`<li>The default colors, which already read well.</li>`,
      )}
    </ul>
  </fieldset>
`;

const template = html<VintageGuildThemeDesk>`
  <form class="desk" part="desk" @submit="${(x, c) => x.submit(c.event)}">
    <p class="meta" part="meta">${(x) => x.metaLine()}</p>
    ${when(
      (x) => !x.theme && x.error,
      html<VintageGuildThemeDesk>`<p class="error" part="error" role="alert">${(x) => x.error}</p>`,
    )}
    ${when(
      (x) => x.theme,
      html<VintageGuildThemeDesk>`
        <p class="note">
          The guild's colors on every page: buttons, highlighted words, and the second accent.
          Text on a button is picked to read. Each color has to be easy to read on the theme's
          pages (WCAG AA) before it can be saved.
        </p>
        ${repeat(() => [...THEMES], themeTemplate)}
        ${when(
          (x) => x.canEdit,
          html<VintageGuildThemeDesk>`
            <p class="actions">
              <button type="submit" class="primary" ?disabled="${(x) => x.busy || !x.dirty || x.failing()}">Save the colors</button>
              <button type="button" ?disabled="${(x) => x.busy || !x.dirty}" @click="${(x) => x.reset()}">Undo changes</button>
              <button type="button" ?disabled="${(x) => x.busy || x.isDefault()}" @click="${(x) => x.useDefaults()}">Reset to default</button>
            </p>
          `,
        )}
        ${when(
          (x) => !x.canEdit,
          html`<p class="note">Officers set the guild's colors. You can see them here.</p>`,
        )}
      `,
    )}
    <p class="status ${(x) => x.statusKind}" part="status" role="status" aria-live="polite">${(x) => x.statusText}</p>
  </form>
`;

const styles = css`
  .colors {
    display: grid;
    gap: var(--space-xs);
  }

  .color {
    display: grid;
    grid-template-columns: minmax(12rem, 1fr) auto auto minmax(8rem, auto);
    align-items: center;
    gap: var(--space-xs);
  }

  .color input[type='color'] {
    inline-size: 3rem;
    block-size: var(--desk-control-height);
    padding: 0.1rem;
  }

  .color code {
    font-family: var(--font-family-mono);
    font-size: var(--font-size-xs);
  }

  .small {
    justify-self: start;
    padding: 0.25rem 0.6rem;
    font-size: var(--font-size-xs);
  }

  /* The theme's own page, painted from the colors being chosen (not the page's current theme). */
  .preview {
    padding: var(--space-sm) var(--space-md);
    border: var(--border-width-thin) solid var(--color-border-default);
    border-radius: 0.3rem;
    background: var(--pv-canvas);
    color: var(--pv-text);
  }

  .preview p {
    margin: 0;
  }

  .preview-title {
    font-family: var(--font-family-display);
    font-weight: var(--font-weight-heavy);
    font-size: var(--font-size-lg);
  }

  .hl {
    color: var(--pv-highlight);
  }

  .preview .preview-actions {
    display: flex;
    gap: var(--space-xs);
    align-items: center;
    margin-block-start: var(--space-xs);
  }

  .preview-button {
    padding: 0.45rem 0.9rem;
    border-radius: 0.2rem;
    border: var(--border-width-thin) solid color-mix(in srgb, var(--pv-accent) 55%, black);
    background: var(--pv-accent);
    color: var(--pv-on-accent);
    font-weight: var(--font-weight-bold);
    font-size: var(--font-size-sm);
  }

  .preview-badge {
    padding: 0.15rem 0.5rem;
    border-radius: 0.2rem;
    background: var(--pv-secondary);
    color: var(--pv-on-secondary);
    font-family: var(--font-family-mono);
    font-size: var(--font-size-xs);
    text-transform: uppercase;
  }

  .checks {
    margin: 0;
    padding-inline-start: var(--space-md);
    font-size: var(--font-size-sm);
  }

  .checks .fail {
    color: var(--color-feedback-danger);
  }
`;

/**
 * The officers' editor for the guild's colors over the site's two themes: per theme, the
 * accent (buttons and focus), the highlight (highlighted words and links), and the second
 * accent. Each theme shows a preview on its own page colors and the contrast of every pair the
 * colors make, from `accentChecks` in `@vintage/design-tokens`, the same checks
 * `guild-theme-set` runs, so Save is off while any pair fails. Feed it `guild-theme-get`; Save
 * sends the whole theme and emits `theme-changed` so the page re-reads and repaints.
 *
 * @tagname vintage-guild-theme-desk
 * @summary Set the guild's accent colors per theme, with a preview and contrast readout.
 * @fires theme-changed - After a save succeeds.
 * @csspart desk - The whole form.
 * @csspart meta - When the colors were last saved, or that they are the default.
 * @csspart error - Why the theme could not be read; shown instead of the form.
 * @csspart theme - One theme's colors, preview, and contrast.
 * @csspart preview - A button, a highlighted word, and a badge on the theme's page.
 * @csspart checks - The contrast of each pair the colors make.
 * @csspart status - What just happened.
 */
export class VintageGuildThemeDesk extends FASTElement {
  /** The theme as `guild-theme-get` answered it. */
  @observable theme: GuildThemeDeskTheme | null = null;
  /** Whether the viewer may save (officers). */
  @attr({ attribute: 'can-edit', mode: 'boolean' }) canEdit = false;
  /** Optional IANA zone for the saved time; the viewer's zone when empty. */
  @attr({ attribute: 'time-zone' }) timeZone = '';
  /** Why `guild-theme-get` failed, if it did. */
  @observable error = '';
  /** The colors as the form holds them; a role left out is the default. */
  @observable colors: Record<ThemeKey, AccentColors> = { dark: {}, light: {} };
  @observable dirty = false;
  @observable busy = false;
  @observable statusText = '';
  @observable statusKind: 'idle' | 'error' | 'success' = 'idle';

  themeChanged(): void {
    this.reset();
  }

  /** Put the form back to the saved colors. */
  reset(): void {
    this.colors = { dark: { ...this.theme?.dark }, light: { ...this.theme?.light } };
    this.dirty = false;
  }

  /** Every color back to the default; Save applies it. */
  useDefaults(): void {
    this.colors = { dark: {}, light: {} };
    this.dirty = true;
    this.say('idle', 'Every color is back to the default. Save to show it on the site.');
  }

  pick(theme: ThemeKey, role: AccentRole, value: string): void {
    this.colors = {
      ...this.colors,
      [theme]: { ...this.colors[theme], [role]: value.toLowerCase() },
    };
    this.dirty = true;
  }

  clear(theme: ThemeKey, role: AccentRole): void {
    const { [role]: _, ...rest } = this.colors[theme];
    this.colors = { ...this.colors, [theme]: rest };
    this.dirty = true;
  }

  /** The color a role shows: the guild's, or the default. */
  shown(theme: ThemeDef, role: AccentRole): string {
    return this.colors[theme.key][role] ?? vintageAccent(theme.node, role);
  }

  checks(theme: ThemeDef): AccentCheck[] {
    return accentChecks(theme.node, this.colors[theme.key]);
  }

  failing(): boolean {
    return THEMES.some((t) => this.checks(t).some((c) => !c.pass));
  }

  isDefault(): boolean {
    return THEMES.every((t) => Object.keys(this.colors[t.key]).length === 0);
  }

  /** The preview's colors: the theme's page, with the guild's colors where it has them. */
  previewStyle(theme: ThemeDef): string {
    const set = accentOverrides(theme.node, this.colors[theme.key]);
    const token = (id: string) => String(tokenValue(theme.node, id as never));
    const vars = {
      '--pv-canvas': token('color.surface.canvas'),
      '--pv-text': token('color.text.primary'),
      '--pv-accent': set['--color-accent-primary'] ?? token('color.accent.primary'),
      '--pv-on-accent': set['--color-accent-contrast'] ?? token('color.accent.contrast'),
      '--pv-highlight': set['--color-text-accent'] ?? token('color.text.accent'),
      '--pv-secondary': set['--color-accent-secondary'] ?? token('color.accent.secondary'),
      '--pv-on-secondary': set['--color-accent-on-secondary'] ?? token('color.accent.on-secondary'),
    };
    return Object.entries(vars)
      .map(([k, v]) => `${k}: ${v}`)
      .join('; ');
  }

  metaLine(): string {
    if (!this.theme) return this.error ? '' : 'Loading the colors…';
    const at = this.theme.updatedAt;
    if (at == null) return 'Showing the default colors. Nobody has saved the guild’s colors yet.';
    const options: Intl.DateTimeFormatOptions = {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    };
    try {
      return `Last saved ${new Date(at).toLocaleString(undefined, {
        ...options,
        ...(this.timeZone ? { timeZone: this.timeZone } : {}),
      })}.`;
    } catch {
      return `Last saved ${new Date(at).toLocaleString(undefined, options)}.`;
    }
  }

  submit(event: Event): void {
    event.preventDefault();
    void this.save();
  }

  /** What `guild-theme-set` gets: the whole theme as the form shows it. */
  input(): Record<ThemeKey, AccentColors> {
    return { dark: { ...this.colors.dark }, light: { ...this.colors.light } };
  }

  @command('vintage.guild-theme-save', {
    label: 'Save the guild colors',
    description: 'Save the accent, highlight, and second accent colors as the form shows them.',
    category: 'Officers',
  })
  async save(): Promise<ElementResult<unknown>> {
    if (!this.canEdit) {
      return failure({ code: 'COMMAND_DISABLED', message: 'Officers set the guild colors' });
    }
    if (!this.theme) {
      return failure({
        code: 'COMMAND_DISABLED',
        message: 'The colors haven’t loaded, so there is nothing to save',
      });
    }
    if (this.busy) return failure({ code: 'COMMAND_DISABLED', message: 'Busy' });
    if (this.failing()) {
      const message = 'Some colors are hard to read. Pick ones that pass, then save.';
      this.say('error', message);
      return failure({ code: 'LOW_CONTRAST', message });
    }
    this.busy = true;
    try {
      const result = toElementResult(await getCommandClient().run('guild-theme-set', this.input()));
      if (!result.success) {
        this.say('error', describeError(result));
        return result;
      }
      this.dirty = false;
      this.say('success', 'Saved. The site shows the colors now.');
      this.$emit('theme-changed');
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

if (!customElements.get('vintage-guild-theme-desk')) {
  await VintageGuildThemeDesk.define({
    name: 'vintage-guild-theme-desk',
    template,
    styles: [deskStyles, styles],
  });
}
