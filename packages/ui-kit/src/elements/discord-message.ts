import { css, FASTElement, html, observable, repeat, when } from '@lushly-dev/fast-element';

/** A Discord layout component, as far as the bot's posts use them (discord-kit's `layout.ts`). */
export interface DiscordComponent {
  type: number;
  content?: string;
  components?: DiscordComponent[];
  accessory?: DiscordComponent;
  accent_color?: number | null;
  media?: { url: string };
  description?: string;
  items?: { media: { url: string }; description?: string }[];
  label?: string;
  url?: string;
}

const Kind = {
  ACTION_ROW: 1,
  BUTTON: 2,
  SECTION: 9,
  TEXT: 10,
  THUMBNAIL: 11,
  GALLERY: 12,
  SEPARATOR: 14,
  CONTAINER: 17,
} as const;

export interface DiscordPiece {
  kind: 'text' | 'bold' | 'tag' | 'emoji' | 'link';
  text: string;
  /** The emoji's image, or where the link goes. */
  url?: string;
}

const INLINE = /\*\*(.+?)\*\*|<@(\d+)>|<:(\w+):(\d+)>|\[([^[\]]+)\]\(((?:https?:|\/)[^()\s]+)\)/g;

/** One line's bold, tags, emoji, and links. */
export function discordPieces(
  line: string,
  names: Readonly<Record<string, string>>,
): DiscordPiece[] {
  const out: DiscordPiece[] = [];
  let from = 0;
  const text = (to: number) => {
    if (to > from) out.push({ kind: 'text', text: line.slice(from, to) });
  };
  for (const m of line.matchAll(INLINE)) {
    text(m.index);
    from = m.index + m[0].length;
    const [, bold, member, emoji, emojiId, label, url] = m;
    if (bold) out.push({ kind: 'bold', text: bold });
    else if (member) out.push({ kind: 'tag', text: `@${names[member] ?? 'member'}` });
    else if (emoji) {
      const src = `https://cdn.discordapp.com/emojis/${emojiId}.webp?size=48`;
      out.push({ kind: 'emoji', text: emoji, url: src });
    } else if (label && url) out.push({ kind: 'link', text: label, url });
  }
  text(line.length);
  return out;
}

const LINE = /^(#{1,3}|-#) (.*)$/;
const LINE_CLASS: Record<string, string> = { '#': 'h1', '##': 'h2', '###': 'h3', '-#': 'small' };

const piece = html<DiscordPiece>`${when((p) => p.kind === 'emoji', html<DiscordPiece>`<img class="emoji" src="${(p) => p.url}" alt="" />`)}${when((p) => p.kind === 'link', html<DiscordPiece>`<a href="${(p) => p.url}" target="_blank" rel="noopener">${(p) => p.text}</a>`)}${when((p) => p.kind !== 'emoji' && p.kind !== 'link', html<DiscordPiece>`<span class="${(p) => p.kind}">${(p) => p.text}</span>`)}`;

interface Line {
  className: string;
  pieces: DiscordPiece[];
}

interface Block {
  component: DiscordComponent;
  className: string;
  style: string;
  lines: Line[];
  children: Block[];
}

const CLASS: Record<number, string> = {
  [Kind.ACTION_ROW]: 'row',
  [Kind.BUTTON]: 'button',
  [Kind.SECTION]: 'section',
  [Kind.TEXT]: 'words',
  [Kind.THUMBNAIL]: 'thumb',
  [Kind.GALLERY]: 'gallery',
  [Kind.SEPARATOR]: 'separator',
  [Kind.CONTAINER]: 'container',
};

function blockOf(component: DiscordComponent, names: Readonly<Record<string, string>>): Block {
  const children = [
    ...(component.components ?? []),
    ...(component.accessory ? [component.accessory] : []),
  ];
  const accent = component.accent_color;
  return {
    component,
    className: CLASS[component.type] ?? '',
    style: typeof accent === 'number' ? `--accent: #${accent.toString(16).padStart(6, '0')}` : '',
    lines: (component.content ?? '')
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [, mark = '', rest = line] = LINE.exec(line) ?? [];
        return { className: LINE_CLASS[mark] ?? 'line', pieces: discordPieces(rest, names) };
      }),
    children: children.map((c) => blockOf(c, names)),
  };
}

// The block template holds itself, for containers and sections.
const block: ReturnType<typeof html<Block>> = html<Block>`
  <div class="${(b) => b.className}" style="${(b) => b.style}">
    ${repeat(
      (b) => b.lines,
      html<Line>`<p class="${(l) => l.className}">${repeat((l) => l.pieces, piece)}</p>`,
    )}
    ${repeat(
      (b) => b.component.items ?? [],
      html<{
        media: { url: string };
        description?: string;
      }>`<img src="${(i) => i.media.url}" alt="${(i) => i.description ?? ''}" />`,
    )}
    ${when(
      (b) => b.component.media,
      html<Block>`<img src="${(b) => b.component.media?.url}" alt="${(b) => b.component.description ?? ''}" />`,
    )}
    ${when(
      (b) => b.component.type === Kind.BUTTON,
      html<Block>`<a href="${(b) => b.component.url ?? null}">${(b) => b.component.label}</a>`,
    )}
    ${repeat(
      (b) => b.children,
      () => block,
    )}
  </div>
`;

const template = html<VintageDiscordMessage>`${repeat(
  (x) => x.blocks,
  () => block,
)}`;

const styles = css`
  :host {
    display: grid;
    gap: var(--space-sm);
    max-inline-size: 37rem;
    line-height: 1.375;
    overflow-wrap: anywhere;
  }

  p {
    margin: 0;
  }

  .container {
    display: grid;
    gap: var(--space-sm);
    padding: var(--space-md);
    border: var(--border-width-thin) solid var(--color-border-default);
    border-inline-start: 0.25rem solid var(--accent, var(--color-border-strong));
    border-radius: 0.5rem;
    background: var(--color-surface-raised);
  }

  .h1 {
    font-size: 1.5rem;
    font-weight: var(--font-weight-bold);
  }

  .h2 {
    font-size: 1.25rem;
    font-weight: var(--font-weight-bold);
  }

  .h3 {
    font-size: 1rem;
    font-weight: var(--font-weight-bold);
  }

  .small {
    color: var(--color-text-secondary);
    font-size: 0.8125rem;
  }

  .bold {
    font-weight: var(--font-weight-bold);
  }

  .tag {
    padding: 0 0.2em;
    border-radius: 0.2rem;
    background: color-mix(in srgb, var(--color-accent-secondary) 28%, transparent);
    font-weight: var(--font-weight-medium, 500);
  }

  .emoji {
    inline-size: 1.375em;
    block-size: 1.375em;
    vertical-align: -0.3em;
  }

  .section {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: var(--space-md);
  }

  .section > .words {
    min-inline-size: 0;
  }

  .thumb img {
    display: block;
    inline-size: 5.3rem;
    block-size: 5.3rem;
    border-radius: 0.5rem;
    object-fit: cover;
  }

  .gallery img {
    display: block;
    inline-size: 100%;
    border-radius: 0.5rem;
  }

  .separator {
    border-block-start: var(--border-width-thin) solid var(--color-border-default);
  }

  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-sm);
  }

  .button a {
    display: inline-block;
    padding: 0.4rem 1rem;
    border-radius: 0.5rem;
    background: var(--color-surface-sunken);
    color: var(--color-text-primary);
    text-decoration: none;
  }
`;

/**
 * A bot post made of Discord layout components, drawn close to how Discord shows it: cards, art,
 * sections with a thumbnail, tags, custom emoji, and link buttons.
 *
 * @tagname vintage-discord-message
 * @summary A preview of a Discord post.
 */
export class VintageDiscordMessage extends FASTElement {
  /** The message's `components`. */
  @observable components: DiscordComponent[] = [];
  /** Who each tagged Discord id is. */
  @observable names: Record<string, string> = {};
  @observable blocks: Block[] = [];

  componentsChanged(): void {
    this.build();
  }

  namesChanged(): void {
    this.build();
  }

  private build(): void {
    this.blocks = (this.components ?? []).map((c) => blockOf(c, this.names ?? {}));
  }
}

if (!customElements.get('vintage-discord-message')) {
  await VintageDiscordMessage.define({ name: 'vintage-discord-message', template, styles });
}
