import { type Tier, tierAllows } from '@vintage/guild-kit/tiers';
import { OFFICER_SECTIONS } from './officer-sections';
import type { Session } from './session';
import { viewFor } from './view';

export interface NavArea {
  /** Shown over the area's links. */
  label: string;
  links: readonly { label: string; path: string }[];
}

/** Whether the header has the raiders' area, which holds Loot and Gear. */
export const hasRaiderArea = (session: Session | null): boolean =>
  tierAllows((session?.tier ?? 'public') as Tier, 'raider');

/** The header's areas after the links everyone sees. The pages check the tier themselves too. */
export function navAreas(session: Session | null): NavArea[] {
  const areas: NavArea[] = [];
  if (hasRaiderArea(session)) {
    areas.push({
      label: 'Raiders',
      links: [
        { label: 'Loot', path: '/loot' },
        { label: 'Gear', path: '/gear' },
      ],
    });
  }
  if (viewFor(session) === 'officer') {
    areas.push({ label: 'Officers', links: OFFICER_SECTIONS });
  }
  return areas;
}

/** Put each area before `end` in the header: a thin rule with the area's label, then its links. */
export function addNavAreas(end: Element, areas: readonly NavArea[]): void {
  for (const area of areas) {
    const divider = document.createElement('span');
    divider.className = 'nav-divider';
    divider.dataset.label = area.label;
    end.before(divider);
    for (const { label, path } of area.links) {
      const link = document.createElement('a');
      link.href = path;
      link.textContent = label;
      end.before(link);
    }
  }
}

/**
 * Mark the header link for `path` with aria-current="page" and clear the rest. A page under a
 * link's own, such as one character's gear, marks that link.
 */
export function markCurrentLink(path: string, root: ParentNode = document): void {
  const current = normalize(path);
  for (const link of root.querySelectorAll<HTMLAnchorElement>(
    'vintage-logo-header > a:not([slot])',
  )) {
    const href = normalize(link.getAttribute('href') ?? '');
    if (href === current || (href !== '/' && current.startsWith(`${href}/`)))
      link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
}

const normalize = (path: string) => `/${path.replace(/^\/+|\/+$/g, '')}`;
