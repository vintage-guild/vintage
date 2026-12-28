import '@vintage/ui-kit/elements/markdown-text';
import { FASTElement, html, observable, repeat } from '@lushly-dev/fast-element';
import type { AboutSection, GuildProfile } from '@vintage/site/contract';
import { readGuildProfile } from '../guild-profile';
import { pageStyles } from './page-styles';

const template = html<Page>`
  <article class="page" aria-busy="${(x) => !x.profile}">
    <header>
      <h1>About</h1>
    </header>
    ${repeat(
      (x) => x.profile?.aboutSections ?? [],
      html<AboutSection>`
        <section>
          <h2>${(s) => s.heading}</h2>
          <vintage-markdown :text="${(s) => s.body}"></vintage-markdown>
        </section>
      `,
    )}
  </article>
`;

/**
 * The public About page, in the guild's own words: `guild-profile-get`'s sections, which
 * officers edit in the quarters' Guild tab.
 */
export class Page extends FASTElement {
  @observable profile: GuildProfile | null = null;

  connectedCallback(): void {
    super.connectedCallback();
    void readGuildProfile().then((profile) => {
      this.profile = profile;
    });
  }
}

await Page.define({ name: 'vintage-about-page', template, styles: pageStyles });
