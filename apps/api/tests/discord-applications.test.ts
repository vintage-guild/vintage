import { applicationsCommands } from '@vintage/applications/commands';
import type { Application } from '@vintage/applications/contract';
import { createMemoryApplicationsDeps } from '@vintage/applications/testing';
import { raiseNeedCustomId } from '@vintage/coordinator/commands';
import { type Interaction, InteractionType } from '@vintage/discord-kit';
import type { Caller, Tier } from '@vintage/guild-kit';
import type { Member } from '@vintage/identity/contract';
import { siteCommands } from '@vintage/site/commands';
import { createMemorySiteDeps } from '@vintage/site/testing';
import { fixedClock, testRegistry } from '@vintage/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  type ApplicationDiscordPorts,
  handleApplicationInteraction,
} from '../src/discord-applications';

const GUILD = 'guild-test';
const SERVER = '600000000000000001';

const member = (id: string, tier: Tier): Member => ({
  id,
  guildId: GUILD,
  discordId: `d-${id}`,
  displayName: id,
  roleIds: [],
  inServer: true,
  rank: null,
  tier,
  prefs: { dmOptOut: false },
  syncedAt: 0,
  rankSince: null,
});
const MEMBERS = [member('vex', 'officer'), member('rook', 'leader'), member('pip', 'member')];

type Deps = ReturnType<typeof createMemoryApplicationsDeps>['deps'] &
  ReturnType<typeof createMemorySiteDeps>;

let deps: Deps;
let effects: ReturnType<typeof createMemoryApplicationsDeps>['effects'];
let ports: ApplicationDiscordPorts;

const RECRUIT_ROLE = '300000000000000005';

beforeEach(() => {
  const apps = createMemoryApplicationsDeps(RECRUIT_ROLE);
  effects = apps.effects;
  deps = { ...apps.deps, ...createMemorySiteDeps() };
  const registry = testRegistry<Deps>(
    [...applicationsCommands, ...siteCommands],
    fixedClock(Date.UTC(2026, 9, 27, 19)),
  );
  ports = {
    discordGuildId: SERVER,
    guildId: GUILD,
    siteUrl: 'https://vintageguild.gg',
    memberByDiscordId: async (id) => MEMBERS.find((m) => m.discordId === id) ?? null,
    run: (caller: Caller, name, input, confirmToken) =>
      registry.execute({ name, input, caller, ...(confirmToken ? { confirmToken } : {}) }, deps),
  };
});

const base = (userId: string) => ({
  id: 'i',
  application_id: 'app',
  token: 'tok',
  version: 1,
  guild_id: SERVER,
  channel_id: '400000000000000009',
  member: { user: { id: userId, username: userId, global_name: `${userId}-name` } },
});

const slash = (userId: string, sub: string, options: Record<string, string> = {}) =>
  ({
    ...base(userId),
    type: InteractionType.APPLICATION_COMMAND,
    data: {
      name: 'vintage',
      options: [
        {
          name: sub,
          type: 1,
          options: Object.entries(options).map(([name, value]) => ({ name, type: 3, value })),
        },
      ],
    },
  }) as unknown as Interaction;

const component = (userId: string, customId: string, extra: object = {}) =>
  ({
    ...base(userId),
    type: InteractionType.MESSAGE_COMPONENT,
    data: { custom_id: customId, component_type: 2 },
    ...extra,
  }) as unknown as Interaction;

const modalSubmit = (userId: string, customId: string, values: Record<string, string>) =>
  ({
    ...base(userId),
    type: InteractionType.MODAL_SUBMIT,
    data: {
      custom_id: customId,
      components: Object.entries(values).map(([id, value]) => ({
        type: 1,
        components: [{ type: 4, custom_id: id, value }],
      })),
    },
  }) as unknown as Interaction;

const content = (r: unknown) => JSON.stringify(r);

async function apply(userId = 'd-guest') {
  const opened = (await handleApplicationInteraction(
    slash(userId, 'apply', {
      character: 'Kol',
      class: 'shaman',
      spec: 'restoration',
      role: 'raider',
    }),
    ports,
  )) as { type: number; data: { custom_id: string } };
  expect(opened.type).toBe(9);
  return handleApplicationInteraction(
    modalSubmit(userId, opened.data.custom_id, {
      about: 'Healer since vanilla.',
      experience: 'MC and BWL.',
      availability: 'Tue and Thu',
    }),
    ports,
  );
}

const only = () => [...deps.applications.rows.values()][0] as Application;

describe('/vintage apply', () => {
  it('opens the modal, then submits as the Discord user, even before they are a member', async () => {
    const response = await apply();
    expect(content(response)).toMatch(/Thanks! Your application is with the officers/);
    expect(only()).toMatchObject({
      discordId: 'd-guest',
      applicantName: 'd-guest-name',
      characterName: 'Kol',
      wowClass: 'shaman',
      role: 'raider',
      answers: [
        { questionId: 'about', values: ['Healer since vanilla.'] },
        { questionId: 'experience', values: ['MC and BWL.'] },
        { questionId: 'availability', values: ['Tue and Thu'] },
      ],
    });
    expect(effects).toEqual([{ effect: 'submitted', applicationId: only().id }]);
  });

  it.each([
    ['a first and last name', 'Aeryn Sunblade'],
    ['25 letters, one outside the basic plane', `A${'a'.repeat(11)} B${'b'.repeat(9)}\u{10428}c`],
  ])('carries %s through the form whole', async (_, character) => {
    const opened = (await handleApplicationInteraction(
      slash('d-guest', 'apply', {
        character,
        class: 'shaman',
        spec: 'restoration',
      }),
      ports,
    )) as { type: number; data: { custom_id: string } };
    expect(opened.type).toBe(9);
    await handleApplicationInteraction(
      modalSubmit('d-guest', opened.data.custom_id, {
        about: 'Healer since vanilla.',
        experience: 'MC and BWL.',
        availability: 'Tue and Thu',
      }),
      ports,
    );
    expect(only()).toMatchObject({ characterName: character, spec: 'restoration' });
  });

  it('refuses a name or spec it could not submit before the form', async () => {
    const start = async (character: string, spec: string) =>
      content(
        await handleApplicationInteraction(
          slash('d-guest', 'apply', { character, class: 'shaman', spec }),
          ports,
        ),
      );
    for (const name of ['Kol:foo', ':::', 'K0l']) {
      const refused = await start(name, 'restoration');
      expect(refused).toMatch(/^\{"type":4/);
      expect(refused).toMatch(/a first name of 2–12 letters, then an optional last name/);
    }
    // Valid, but over Discord's 100 characters for the id once each letter counts twice.
    const wide = await start(`${'\u{10428}'.repeat(12)} ${'\u{10428}'.repeat(12)}`, 's'.repeat(40));
    expect(wide).toMatch(/^\{"type":4/);
    const noSpec = await start('Kol', ':::');
    expect(noSpec).toMatch(/^\{"type":4/);
    expect(noSpec).toMatch(/Give your character, class, and spec/);
  });

  it('refuses a second open application before the form', async () => {
    await apply();
    const again = await handleApplicationInteraction(
      slash('d-guest', 'apply', { character: 'Kol', class: 'shaman', spec: 'restoration' }),
      ports,
    );
    expect(content(again)).toMatch(/"type":4/);
    expect(content(again)).toMatch(/Your application is still with the officers/);
  });

  it('refuses a raider before the form', async () => {
    const response = await handleApplicationInteraction(
      slash('d-vex', 'apply', { character: 'Vex', class: 'warrior', spec: 'arms' }),
      ports,
    );
    expect(content(response)).toMatch(/"type":4/);
    expect(content(response)).toMatch(/You already raid with Vintage/);
  });

  it('holds the form while the guild limit is reached, saying when to try again (#145)', async () => {
    await ports.run(
      { surface: 'system', guildId: GUILD, tier: 'officer' } as Caller,
      'application-config-set',
      { limitCount: 1, limitWindowMinutes: 30 },
    );
    await apply('d-first');
    const held = await handleApplicationInteraction(
      slash('d-guest', 'apply', { character: 'Kol', class: 'shaman', spec: 'restoration' }),
      ports,
    );
    expect(content(held)).toMatch(/"type":4/);
    expect(content(held)).toMatch(
      /The application limit has been reached. Try again in 30 minutes./,
    );
  });

  it('only answers in the guild server', async () => {
    const elsewhere = { ...slash('d-guest', 'apply', {}), guild_id: '999' } as Interaction;
    expect(content(await handleApplicationInteraction(elsewhere, ports))).toMatch(
      /Vintage guild server/,
    );
  });
});

describe('Apply buttons on the recruiting post', () => {
  const fields = {
    character: 'Kol',
    'class-spec': 'Restoration Shaman',
    about: 'Healer since vanilla.',
    experience: 'MC and BWL.',
    availability: 'Tue and Thu',
  };

  it('a button opens the whole form, and its submit applies with that role', async () => {
    const opened = (await handleApplicationInteraction(
      component('d-guest', 'app:start:1'),
      ports,
    )) as { type: number; data: { custom_id: string; components: unknown[] } };
    expect(opened.type).toBe(9);
    expect(opened.data.custom_id).toMatch(/^app:open:1:[A-Za-z0-9_-]{16}$/);
    expect(opened.data.components).toHaveLength(5);
    const sent = await handleApplicationInteraction(
      modalSubmit('d-guest', opened.data.custom_id, fields),
      ports,
    );
    expect(content(sent)).toMatch(/Thanks! Your application is with the officers/);
    expect(only()).toMatchObject({
      characterName: 'Kol',
      wowClass: 'shaman',
      spec: 'Restoration',
      role: 'flex-raider',
    });
  });

  it('asks again for the class when "spec and class" names none', async () => {
    const sent = await handleApplicationInteraction(
      modalSubmit('d-guest', 'app:open:0', { ...fields, 'class-spec': 'Resto' }),
      ports,
    );
    expect(content(sent)).toMatch(/Name your class/);
    expect(deps.applications.rows.size).toBe(0);
  });

  it('refuses raiders and open applications before the form', async () => {
    expect(
      content(await handleApplicationInteraction(component('d-vex', 'app:start:0'), ports)),
    ).toMatch(/You already raid with Vintage/);
    await apply();
    expect(
      content(await handleApplicationInteraction(component('d-guest', 'app:start:0'), ports)),
    ).toMatch(/still with the officers/);
  });
});

describe('the officers’ own questions', () => {
  const setForm = (questions: unknown[]) =>
    ports.run(
      { surface: 'system', guildId: GUILD, tier: 'officer' } as Caller,
      'application-form-set',
      {
        questions,
      },
    );
  const choice = (prompt: string, kind: string, required = true) => ({
    prompt,
    kind,
    required,
    options: ['Yes', 'No'],
  });

  it.each(['slash', 'button'])('asks the applicant to reopen a stale %s modal', async (entry) => {
    await setForm([{ id: 'about', prompt: 'Tuesday?', kind: 'short' }]);
    const open =
      entry === 'slash'
        ? slash('d-guest', 'apply', {
            character: 'Kol',
            class: 'shaman',
            spec: 'restoration',
            role: 'raider',
          })
        : component('d-guest', 'app:start:0');
    const opened = (await handleApplicationInteraction(open, ports)) as {
      data: { custom_id: string };
    };
    expect(opened.data.custom_id.length).toBeLessThanOrEqual(100);
    await setForm([{ id: 'about', prompt: 'Sunday?', kind: 'short' }]);
    const sent = await handleApplicationInteraction(
      modalSubmit('d-guest', opened.data.custom_id, {
        about: 'Yes',
        ...(entry === 'button' ? { character: 'Kol', 'class-spec': 'Restoration Shaman' } : {}),
      }),
      ports,
    );
    expect(content(sent)).toMatch(/open the form again/i);
    expect(deps.applications.rows.size).toBe(0);
    expect(effects).toEqual([]);
  });

  it('asks each by its type and saves what was picked', async () => {
    await setForm([
      { id: 'about', prompt: 'Who are you?', hint: 'A line or two', kind: 'long' },
      choice('Loot council OK?', 'single'),
      choice('Alts?', 'multi', false),
    ]);
    const opened = (await handleApplicationInteraction(
      component('d-guest', 'app:start:0'),
      ports,
    )) as unknown as {
      data: {
        components: { label: string; description?: string; component: Record<string, unknown> }[];
      };
    };
    const [, , about, loot, alts] = opened.data.components;
    expect(about).toMatchObject({ label: 'Who are you?', description: 'A line or two' });
    expect(loot!.component).toMatchObject({ type: 21, required: true });
    expect(alts!.component).toMatchObject({
      type: 3,
      required: false,
      min_values: 0,
      max_values: 2,
    });
    const field = (component: object) => ({ type: 18, component });
    const sent = await handleApplicationInteraction(
      {
        ...base('d-guest'),
        type: InteractionType.MODAL_SUBMIT,
        data: {
          custom_id: 'app:open:0',
          components: [
            field({ type: 4, custom_id: 'character', value: 'Kol' }),
            field({ type: 4, custom_id: 'class-spec', value: 'Resto Shaman' }),
            field({ type: 4, custom_id: 'about', value: 'Healer' }),
            field({ type: 21, custom_id: loot!.component.custom_id, value: 'Yes' }),
            field({ type: 3, custom_id: alts!.component.custom_id, values: [] }),
          ],
        },
      } as unknown as Interaction,
      ports,
    );
    expect(content(sent)).toMatch(/Your application is with the officers/);
    expect(only().answers.map((a) => [a.prompt, a.values])).toEqual([
      ['Who are you?', ['Healer']],
      ['Loot council OK?', ['Yes']],
    ]);
  });

  it('sends applicants to the website when there are more than Discord fits', async () => {
    await setForm(['a', 'b', 'c', 'd'].map((prompt) => ({ prompt, kind: 'short' })));
    const link = /https:\/\/vintageguild\.gg\/apply/;
    const pressed = await handleApplicationInteraction(component('d-guest', 'app:start:0'), ports);
    expect(content(pressed)).toMatch(link);
    expect(content(await typed())).toMatch(link);
  });
  const typed = () =>
    handleApplicationInteraction(
      slash('d-guest', 'apply', { character: 'Kol', class: 'shaman', spec: 'restoration' }),
      ports,
    );
});

describe('officer buttons', () => {
  it('Accept reviews as the officer and tells them privately which role to give', async () => {
    await apply();
    const response = await handleApplicationInteraction(
      component('d-vex', `app:ok:${only().id}`),
      ports,
    );
    expect(only()).toMatchObject({ status: 'accepted', reviewedBy: 'vex' });
    expect(content(response)).toMatch(/"type":4/);
    expect(content(response)).toMatch(/"flags":64/);
    expect(content(response)).toContain(`Give them <@&${RECRUIT_ROLE}> in Discord`);
    // The post redraws through the changed effect; onboarding waits for role sync.
    expect(effects.map((e) => e.effect)).toEqual(['submitted', 'changed', 'accepted']);
  });

  it('Ask more opens a modal; its submit records the reply and moves it to review', async () => {
    await apply();
    const opened = await handleApplicationInteraction(
      component('d-vex', `app:re:${only().id}`),
      ports,
    );
    expect(content(opened)).toMatch(/"type":9/);
    await handleApplicationInteraction(
      modalSubmit('d-vex', `app:rs:${only().id}`, { reply: 'Can you do Sundays?' }),
      ports,
    );
    expect(only()).toMatchObject({ status: 'in-review', reply: 'Can you do Sundays?' });
    expect(effects.map((e) => e.effect)).toContain('replied');
  });

  it('Decline previews, then declines on the confirm click', async () => {
    await apply();
    const preview = await handleApplicationInteraction(
      component('d-vex', `app:no:${only().id}`),
      ports,
    );
    expect(content(preview)).toMatch(/Confirm decline/);
    expect(only().status).toBe('new');
    await handleApplicationInteraction(component('d-vex', `app:nn:${only().id}`), ports);
    expect(only().status).toBe('declined');
  });

  it('refuses everyone below officer', async () => {
    await apply();
    const byLeader = await handleApplicationInteraction(
      component('d-rook', `app:ok:${only().id}`),
      ports,
    );
    expect(content(byLeader)).toMatch(/Only officers answer applications/);
    expect(only().status).toBe('new');
  });
});

describe('recruiting', () => {
  it('/vintage recruiting: leaders post it for the channel, others see it privately', async () => {
    const byLeader = await handleApplicationInteraction(slash('d-rook', 'recruiting'), ports);
    expect(content(byLeader)).toMatch(/Vintage is recruiting/);
    expect(content(byLeader)).not.toMatch(/"flags":64/);
    const byMember = await handleApplicationInteraction(slash('d-pip', 'recruiting'), ports);
    expect(content(byMember)).toMatch(/"flags":64/);
    // The open needs from recruiting-get, and the Apply buttons.
    expect(content(byLeader)).toMatch(/app:start:0/);
  });

  it('the assessment button raises one class and role to high, officers only', async () => {
    const byLeader = await handleApplicationInteraction(
      component('d-rook', raiseNeedCustomId('priest', 'healer')),
      ports,
    );
    expect(content(byLeader)).toMatch(/Only officers change recruiting needs/);
    const done = await handleApplicationInteraction(
      component('d-vex', raiseNeedCustomId('priest', 'healer')),
      ports,
    );
    expect(content(done)).toMatch(/Priest healer is now a high need on the site/);
    const band = await deps.site.getRecruiting(GUILD);
    expect(band?.needs.find((n) => n.wowClass === 'priest' && n.role === 'healer')?.need).toBe(
      'high',
    );
  });

  it('names a retail class as the game writes it (#518)', async () => {
    deps.gameFlavor = 'retail';
    const done = await handleApplicationInteraction(
      component('d-vex', raiseNeedCustomId('deathknight', 'tank')),
      ports,
    );
    expect(content(done)).toMatch(/Death Knight tank is now a high need on the site/);
  });

  it('an assessment button posted before roles existed raises the class’s any-role line', async () => {
    const done = await handleApplicationInteraction(component('d-vex', 'recruit:hi:mage'), ports);
    expect(content(done)).toMatch(/Mage is now a high need on the site/);
    const band = await deps.site.getRecruiting(GUILD);
    expect(band?.needs.find((n) => n.wowClass === 'mage' && n.role === 'any')?.need).toBe('high');
  });
});
