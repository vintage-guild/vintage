import { describe, expect, it } from 'vitest';
import {
  COMMANDS,
  classChoices,
  commandsFor,
  professionChoices,
  RANDOM_COMMAND,
  randomCommandFor,
} from './commands';

type Option = {
  name: string;
  required?: boolean;
  max_length?: number;
  options?: Option[];
  choices?: { name: string; value: string }[];
};

/** The options under a path of option names (`character`, `add`). */
function subOptions(command: { options: readonly unknown[] }, ...path: string[]): Option[] {
  let options = command.options as Option[];
  for (const name of path) options = options.find((o) => o.name === name)?.options ?? [];
  return options;
}

/** The `class` option's choices under a path of option names (`character`, `add`). */
function classOption(command: { options: readonly unknown[] }, ...path: string[]) {
  return subOptions(command, ...path).find((o) => o.name === 'class')?.choices ?? [];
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

describe('event options by game flavor', () => {
  it('keeps Forever’s four event kinds with no difficulty or keystone options', () => {
    const createOpts = subOptions(RANDOM_COMMAND, 'event', 'create');
    expect(createOpts.find((o) => o.name === 'kind')?.choices?.map((c) => c.value)).toEqual([
      'raid',
      'dungeon',
      'battleground',
      'other',
    ]);
    expect(createOpts.find((o) => o.name === 'difficulty')).toBeUndefined();
    expect(createOpts.find((o) => o.name === 'keystone')).toBeUndefined();
  });

  it('adds Mythic+, difficulty, and keystone options on retail', () => {
    const retail = randomCommandFor('retail');
    const createOpts = subOptions(retail, 'event', 'create');
    expect(createOpts.find((o) => o.name === 'kind')?.choices?.map((c) => c.value)).toEqual([
      'raid',
      'dungeon',
      'mythic-plus',
      'battleground',
      'other',
    ]);
    expect(createOpts.find((o) => o.name === 'difficulty')?.choices?.map((c) => c.value)).toEqual([
      'lfr',
      'normal',
      'heroic',
      'mythic',
    ]);
    expect(createOpts.find((o) => o.name === 'keystone')).toMatchObject({
      min_value: 2,
      max_value: 40,
    });
  });
});

describe('recipe-finder profession choices', () => {
  const recipeFinderOption = (command: { options: readonly unknown[] }, name: string) => {
    const sub = (command.options as Option[]).find((o) => o.name === 'recipe-finder');
    return sub?.options?.find((o) => o.name === name);
  };

  it('offer Forever’s twelve professions by default with an autocomplete recipes field', () => {
    const forever = professionChoices('forever');
    expect(forever).toHaveLength(12);
    expect(forever.length).toBeLessThanOrEqual(25);
    expect(forever).toContainEqual({ name: 'Leatherworking', value: 'Leatherworking' });
    expect(forever).toContainEqual({ name: 'First Aid', value: 'First Aid' });
    expect(recipeFinderOption(RANDOM_COMMAND, 'profession')?.choices).toEqual(forever);
    expect(recipeFinderOption(RANDOM_COMMAND, 'recipes')).toMatchObject({
      autocomplete: true,
      required: true,
    });
  });

  it('offer retail’s fourteen professions in a retail deployment within Discord’s 25-choice limit', () => {
    const retail = professionChoices('retail');
    expect(retail).toHaveLength(14);
    expect(retail.length).toBeLessThanOrEqual(25);
    expect(retail).toContainEqual({ name: 'Jewelcrafting', value: 'Jewelcrafting' });
    expect(retail).toContainEqual({ name: 'Inscription', value: 'Inscription' });
    expect(recipeFinderOption(randomCommandFor('retail'), 'profession')?.choices).toEqual(retail);
  });
});

describe('apply options', () => {
  it('takes a first and last character name', () => {
    expect(subOptions(RANDOM_COMMAND, 'apply').find((o) => o.name === 'character')).toMatchObject({
      max_length: 25,
    });
  });
});

describe('retail realm options (#513)', () => {
  it('leaves realm off WoW: Forever character commands', () => {
    for (const sub of ['add', 'main', 'remove'] as const) {
      expect(subOptions(RANDOM_COMMAND, 'character', sub).map((o) => o.name)).not.toContain(
        'realm',
      );
    }
    expect(
      subOptions(RANDOM_COMMAND, 'character', 'main').find((o) => o.name === 'name'),
    ).toMatchObject({
      max_length: 25,
    });
  });

  it('adds an optional realm option to retail character add, main, and remove', () => {
    const retail = randomCommandFor('retail');
    for (const sub of ['add', 'main', 'remove'] as const) {
      const opts = subOptions(retail, 'character', sub);
      const realm = opts.find((o) => o.name === 'realm');
      expect(realm, `character ${sub} realm`).toMatchObject({
        name: 'realm',
        max_length: 48,
      });
      expect(realm?.required).toBeFalsy();
      // Required options must precede optional ones for Discord registration.
      const firstOptional = opts.findIndex((o) => !o.required);
      const lastRequired = opts.map((o) => Boolean(o.required)).lastIndexOf(true);
      if (firstOptional !== -1 && lastRequired !== -1) {
        expect(lastRequired).toBeLessThan(firstOptional);
      }
    }
    expect(subOptions(retail, 'character', 'main').find((o) => o.name === 'name')).toMatchObject({
      max_length: 64,
    });
    expect(subOptions(retail, 'character', 'remove').find((o) => o.name === 'name')).toMatchObject({
      max_length: 64,
    });
  });
});
