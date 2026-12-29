// Who the bot reminds before an officer saves the settings.
import { expect, it } from 'vitest';
import { defaultConfig } from '../src/contract';

it('reminds officers, leaders, raiders, and flex raiders by default, not OnO raiders', () => {
  expect(defaultConfig('g').expectedRanks).toEqual([
    'officer',
    'raid-leader',
    'raider',
    'flex-raider',
  ]);
});
