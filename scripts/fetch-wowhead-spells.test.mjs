import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseTooltip } from './fetch-wowhead-spells.mjs';

// Trimmed from Wowhead's Forever tooltip API: the layouts it uses for a spell's head.
const tip = (name, head, body) => ({
  name,
  icon: 'icon',
  tooltip: `<table><tr><td>${head}</td></tr></table><table><tr><td>${body}</td></tr></table>`,
});
const NAME = (n) =>
  `<a class="whtt-name" href="/forever/spell=1"><b class="whtt-name">${n}</b></a>`;
const PAIR = (l, r) => `<table width="100%"><tr><td>${l}</td><th>${r}</th></tr></table>`;
const REQ =
  '<div class="wowhead-tooltip-requirements">Requires Mage</div><span class="wowhead-tooltip-requirements">Requires level 56</span><br />';

test('a cost and range pair, then reagents', () => {
  const brilliance = tip(
    'Arcane Brilliance',
    `${NAME('Arcane Brilliance')}${PAIR('3400 Mana', '40 yd range')}Instant${REQ}`,
    'Reagents:<br /><div class="indent q1"><a href="/forever/item=17020">Arcane Powder</a></div><div class="q">Infuses the target&#39;s party and raid.</div>',
  );
  assert.deepEqual(parseTooltip(23028, null, brilliance), {
    id: 23028,
    name: 'Arcane Brilliance',
    rank: null,
    icon: 'icon',
    rows: [['3400 Mana', '40 yd range'], ['Instant'], ['Requires Mage'], ['Requires level 56']],
    needs: ['Reagents: Arcane Powder'],
    description: "Infuses the target's party and raid.",
  });
});

test('a name beside "Level 60", a rank line, and single cells', () => {
  const shout = tip(
    'Battle Shout',
    `<table width="100%"><tr><td>${NAME('Battle Shout')}</td><th><b class="q0"><br>Level <!--lvl-->60</b></th></tr></table><div class="whtt-rank">Rank 7</div>10 Rage<br />Instant${REQ}`,
    '<div class="q">Shouts.</div>',
  );
  assert.deepEqual(parseTooltip(25289, 7, shout).rows, [
    ['10 Rage'],
    ['Instant'],
    ['Requires Mage'],
    ['Requires level 56'],
  ]);
});

test('two pairs (cost and range, cast and cooldown), and tools', () => {
  const embrace = tip(
    'Vampiric Embrace',
    `${NAME('Vampiric Embrace')}<div class="q0">Talent</div>${PAIR('40 Mana', '30 yd range')}${PAIR('Instant', '<!--cooldownText-->30 sec cooldown<!--cooldownText-->')}${REQ}`,
    'Tools:<br /><div class="indent q1"><a href="/x">Earth Totem</a></div><div class="q">Heals. &nbsp;Lasts 1 min.</div>',
  );
  const parsed = parseTooltip(15286, null, embrace);
  assert.deepEqual(parsed.rows, [
    ['Talent'],
    ['40 Mana', '30 yd range'],
    ['Instant', '30 sec cooldown'],
    ['Requires Mage'],
    ['Requires level 56'],
  ]);
  assert.deepEqual(parsed.needs, ['Tools: Earth Totem']);
  assert.equal(parsed.description, 'Heals. Lasts 1 min.');
});

test('never leaves a tag or an angle bracket in the text, however tags nest or are encoded', () => {
  const sneaky = tip(
    'Sneaky',
    `${NAME('Sneaky')}<scr<b>ipt>alert(1)</scr<b>ipt>Instant${REQ}`,
    '<div class="q">Fine &lt;script&gt;alert(1)&lt;/script&gt; text.</div>',
  );
  const parsed = parseTooltip(1, null, sneaky);
  const all = [...parsed.rows.flat(), ...parsed.needs, parsed.description].join(' ');
  assert.equal(/[<>]/.test(all), false, all);
  assert.equal(parsed.description, 'Fine &lt;script&gt;alert(1)&lt;/script&gt; text.');
});

test('a line break inside the description keeps a space between sentences', () => {
  const fortitude = tip(
    'Power Word: Fortitude',
    `${NAME('Power Word: Fortitude')}Instant${REQ}`,
    '<div class="q">Stamina by 5% for 1 hour.<br />If the target is in your party, all are affected.</div>',
  );
  assert.equal(
    parseTooltip(21562, null, fortitude).description,
    'Stamina by 5% for 1 hour. If the target is in your party, all are affected.',
  );
});
