import { describe, expect, it } from 'vitest';
import { COMMANDS, classChoices, commandsFor, RANDOM_COMMAND, randomCommandFor } from './commands';

type Option = { name: string; options?: Option[]; choices?: { name: string; value: string }[] };

/** The `class` option's choices under a path of option names (`character`, `add`). */
function classOption(command: { options: readonly unknown[] }, ...path: string[]) {
  let options = command.options as Option[];
  for (const name of path) options = options.find((o) => o.name === name)?.options ?? [];
  return options.find((o) => o.name === 'class')?.choices ?? [];
}

describe('class choices', () => {
  it('offer WoW: Forever’s nine classes by default, as registered today', () => {
    expect(classChoices('forever').map((c) => c.value)).toEqual([
      'warrior',
      'paladin',
      'hunter',
      'rogue',
      'priest',
      'shaman',
      'mage',
      'warlock',
      'druid',
    ]);
    expect(COMMANDS).toEqual([RANDOM_COMMAND]);
    expect(commandsFor('forever')).toEqual([RANDOM_COMMAND]);
    expect(classOption(RANDOM_COMMAND, 'character', 'add')).toEqual(classChoices('forever'));
    expect(classOption(RANDOM_COMMAND, 'apply')).toEqual(classChoices('forever'));
  });

  it('offer retail’s thirteen in a retail deployment, within Discord’s 25-choice limit', () => {
    const retail = classChoices('retail');
    expect(retail).toHaveLength(13);
    expect(retail.length).toBeLessThanOrEqual(25);
    expect(retail).toContainEqual({ name: 'Death Knight', value: 'deathknight' });
    expect(retail).toContainEqual({ name: 'Demon Hunter', value: 'demonhunter' });
    const command = randomCommandFor('retail');
    expect(classOption(command, 'character', 'add')).toEqual(retail);
    expect(classOption(command, 'apply')).toEqual(retail);
    // Everything else is the same command.
    expect(command.options.map((o) => o.name)).toEqual(RANDOM_COMMAND.options.map((o) => o.name));
    expect(command.name).toBe(RANDOM_COMMAND.name);
  });
});
