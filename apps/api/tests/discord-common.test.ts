// Class names in Discord lines (#518): the signup picker, /vintage characters, and confirmations
// describe a character with `playing`, which names the class as the game writes it.
import { describe, expect, it } from 'vitest';
import { playing, titleCase } from '../src/discord-common';

describe('playing', () => {
  it("writes retail's two-word classes as two words", () => {
    expect(playing({ spec: 'blood', class: 'deathknight', role: 'tank' })).toBe(
      'Blood Death Knight, tank',
    );
    expect(playing({ spec: 'havoc', class: 'demonhunter', role: 'melee' })).toBe(
      'Havoc Demon Hunter, melee DPS',
    );
  });

  it('reads as before for Forever classes', () => {
    expect(playing({ spec: 'feral-tank', class: 'druid', role: 'tank' })).toBe('Feral Druid, tank');
    expect(playing({ spec: 'beast-mastery', class: 'hunter', role: 'ranged' })).toBe(
      'Beast Mastery Hunter, ranged DPS',
    );
    expect(titleCase('flex-raider')).toBe('Flex Raider');
  });
});
