// The guiding principles are the GM's words. Wherever the site lists them they read exactly as
// written (TJ, 2026-11-27), so this pins every character, punctuation included.
import { describe, expect, it } from 'vitest';
import {
  GUIDING_PRINCIPLES,
  GUIDING_PRINCIPLES_MARKDOWN,
  PROFILE_LIMITS,
  RECRUITING_LIMITS,
  STARTER_PROFILE,
  STARTER_RECRUITING,
} from '../src/contract';

const AS_WRITTEN = [
  "Show up. If you're on the raid roster, we built the night around you being there. Can't make it? Say so ahead of time.",
  'Know your shit. Rotation, cooldowns, your own buttons — sort that out before raid. The group is counting on your contributions, not carrying you.',
  "Don't be an asshole. Wipes happen, loot's going to piss someone off eventually, nobody needs to be a dick about either one.",
  "Say something. Have a bad pull, bad rotation, you're burnt out, whatever — tell an officer. We'd rather hear it than watch you quietly check out.",
  "Time is precious. We've got jobs. Some of us have kids. Plan and play in a way that's conscious of others' time.",
  "Have fun. Don't let this game become another job. Laugh, share victories, kick some ass.",
];

describe('the guiding principles', () => {
  it('read word for word as the GM wrote them', () => {
    expect(GUIDING_PRINCIPLES.map((p) => `${p.name} ${p.text}`)).toEqual(AS_WRITTEN);
  });

  it('are listed in full, unchanged, in the recruiting pitch', () => {
    const plain = (md: string) => md.replace(/\*\*/g, '');
    expect(STARTER_RECRUITING.pitch).toContain(GUIDING_PRINCIPLES_MARKDOWN);
    for (const line of AS_WRITTEN) expect(plain(STARTER_RECRUITING.pitch)).toContain(line);
  });

  it('are only on the Recruitment page, not the About page (no text on two pages)', () => {
    const about = STARTER_PROFILE.aboutSections.map((s) => `${s.heading}\n${s.body}`).join('\n');
    expect(about).not.toMatch(/guiding principles/i);
    for (const p of GUIDING_PRINCIPLES) expect(about).not.toContain(p.text);
  });

  it('leave each starter About section short enough to save again', () => {
    for (const s of STARTER_PROFILE.aboutSections) {
      expect(s.body.length).toBeLessThanOrEqual(PROFILE_LIMITS.body);
    }
  });

  it('fit in the pitch with the text around them', () => {
    expect(STARTER_RECRUITING.pitch.length).toBeLessThanOrEqual(RECRUITING_LIMITS.pitch);
  });
});
