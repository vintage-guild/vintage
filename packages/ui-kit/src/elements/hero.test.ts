import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, mount, settle, shadowText } from '../test-helpers';
import type { VintageFigure } from './figure';
import './figure';
import type { VintageHero } from './hero';
import './hero';
import type { VintageLogoHeader } from './logo-header';
import './logo-header';

afterEach(cleanup);

describe('vintage-hero', () => {
  it('renders the art as decorative and exposes the content slots', async () => {
    const el = await mount<VintageHero>(
      '<vintage-hero art-src="/art/x.webp"><h1>Forming</h1><p slot="standfirst">Soon.</p></vintage-hero>',
    );
    const img = el.shadowRoot!.querySelector('img')!;
    expect(img.getAttribute('src')).toBe('/art/x.webp');
    expect(img.getAttribute('alt')).toBe('');
    expect(el.shadowRoot!.querySelector('.art')?.getAttribute('aria-hidden')).toBe('true');
    const slots = [...el.shadowRoot!.querySelectorAll('slot')].map((s) => s.getAttribute('name'));
    expect(slots).toEqual(['eyebrow', null, 'standfirst', 'actions', 'figures', 'after']);
  });

  it('keeps the art at its own shape at the top once something is in the after slot', async () => {
    const el = await mount<VintageHero>(
      '<vintage-hero art-src="/art/x.webp"><h1>Welcome back</h1></vintage-hero>',
    );
    const hero = () => el.shadowRoot!.querySelector('section.hero');
    expect(hero()?.classList.contains('long')).toBe(false);
    const raids = document.createElement('section');
    raids.slot = 'after';
    el.append(raids);
    await settle();
    expect(hero()?.classList.contains('long')).toBe(true);
    raids.remove();
    await settle();
    expect(hero()?.classList.contains('long')).toBe(false);
  });

  it('renders no art without a source', async () => {
    const el = await mount<VintageHero>('<vintage-hero><h1>Plain</h1></vintage-hero>');
    expect(el.shadowRoot!.querySelector('img')).toBeNull();
  });

  it('compact keeps the heading and figures and hides the standfirst and actions', async () => {
    const el = await mount<VintageHero>(
      '<vintage-hero compact><h1>Welcome back</h1><p slot="standfirst">Pitch.</p><a slot="actions" href="#">Apply</a></vintage-hero>',
    );
    expect(el.compact).toBe(true);
    const shown = (part: string) =>
      getComputedStyle(el.shadowRoot!.querySelector(`[part="${part}"]`)!).display !== 'none';
    expect([shown('heading'), shown('standfirst'), shown('actions')]).toEqual([true, false, false]);

    // Without it, the full hero. (A fresh mount: happy-dom keeps computed styles after a toggle.)
    const full = await mount<VintageHero>(
      '<vintage-hero><h1>Forming</h1><p slot="standfirst">Pitch.</p><a slot="actions" href="#">Apply</a></vintage-hero>',
    );
    expect(full.hasAttribute('compact')).toBe(false);
    const fullShown = (part: string) =>
      getComputedStyle(full.shadowRoot!.querySelector(`[part="${part}"]`)!).display !== 'none';
    expect([fullShown('standfirst'), fullShown('actions')]).toEqual([true, true]);
  });

  it('offers the phone art as a source for narrow screens only when given', async () => {
    const plain = await mount<VintageHero>('<vintage-hero art-src="/art/x.webp"></vintage-hero>');
    expect(plain.shadowRoot!.querySelector('source')).toBeNull();
    // The phone fade keys off a class, since the reflected attribute is present even when empty.
    expect(plain.shadowRoot!.querySelector('.art.phone')).toBeNull();

    const el = await mount<VintageHero>(
      '<vintage-hero art-src="/art/x.webp" art-phone-src="/art/x-phone.webp"><h1>Forming</h1></vintage-hero>',
    );
    const source = el.shadowRoot!.querySelector('picture > source')!;
    expect(source.getAttribute('srcset')).toBe('/art/x-phone.webp');
    expect(source.getAttribute('media')).toBe('(max-width: 40rem)');
    expect(el.shadowRoot!.querySelector('.art.phone')).not.toBeNull();
    expect(el.shadowRoot!.querySelector('picture > img')?.getAttribute('src')).toBe('/art/x.webp');
  });
});

describe('vintage-figure', () => {
  it('shows the value, unit, and caption', async () => {
    const el = await mount<VintageFigure>(
      '<vintage-figure value="10" unit="days" caption="to launch" tone="good"></vintage-figure>',
    );
    expect(shadowText(el)).toBe('10days to launch');
    expect(el.getAttribute('tone')).toBe('good');
    expect(el.shadowRoot?.querySelector('a')).toBeNull();
  });

  it('is a link to what it counts when given an href', async () => {
    const el = await mount<VintageFigure>(
      '<vintage-figure value="3" unit="roles" caption="we need most" href="/recruitment"></vintage-figure>',
    );
    const link = el.shadowRoot?.querySelector('a.figure');
    expect(link?.getAttribute('href')).toBe('/recruitment');
    expect(link?.textContent?.replace(/\s+/g, '')).toBe('3roleswe' + 'needmost');
  });
});

describe('vintage-logo-header context', () => {
  it('shows the section context and action only when set', async () => {
    const el = await mount<VintageLogoHeader>(
      '<vintage-logo-header heading=""></vintage-logo-header>',
    );
    expect(el.shadowRoot!.querySelector('.context')).toBeNull();
    expect(el.shadowRoot!.querySelector('.action')).toBeNull();
    expect(shadowText(el)).toBe('');

    el.contextEyebrow = 'Raids';
    el.contextTitle = 'Next on the calendar';
    el.actionLabel = 'Sign up';
    el.actionHref = '#raids';
    el.progress = 42;
    await settle();
    expect(shadowText(el)).toBe('Raids Next on the calendar Sign up');
    expect(el.shadowRoot!.querySelector('.action')?.getAttribute('href')).toBe('#raids');
    expect(el.shadowRoot!.querySelector('.action')?.hasAttribute('data-section-link')).toBe(false);
    el.actionSection = 'raids';
    await settle();
    expect(el.shadowRoot!.querySelector('.action')?.getAttribute('data-section-link')).toBe(
      'raids',
    );
    expect(el.shadowRoot!.querySelector('.progress')?.getAttribute('style')).toBe(
      'inline-size: 42%',
    );
  });

  it('clamps progress', async () => {
    const el = await mount<VintageLogoHeader>(
      '<vintage-logo-header progress="140"></vintage-logo-header>',
    );
    expect(el.progressWidth).toBe('100%');
  });
});
