import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Protocol} from '@pkmn/protocol';
import {randomBattle} from '../engine.mjs';
import {Tracker} from '../tracker.mjs';
import {BattleText} from '../text.mjs';
import {Clock} from '../anim.mjs';
import {Playback} from '../playback.mjs';
import {Announcer, CUES, STALE_MS, clipsFor, cueOf, stateBefore} from '../announcer.mjs';

const entry = line => ({line, ...Protocol.parseBattleLine(line)});

/** Every cue cueOf() can give (announcer.mjs's list). */
const EVERY = ['start', 'move', 'move-first', 'move-strong', 'move-finish', 'move-explosion', 'switch', 'switch-drag', 'sendout',
  'crit', 'supereffective', 'resisted', 'immune', 'miss', 'fail', 'ohko', 'lowhp', 'endure', 'faint', 'selfhit', 'protect',
  ...['brn', 'par', 'slp', 'frz', 'psn', 'tox', 'confusion', 'attract'].map(status => `status-${status}`),
  ...['par', 'slp', 'frz', 'flinch', 'attract'].map(reason => `cant-${reason}`),
  ...['slp', 'frz', 'confusion', 'team'].map(cure => `cure-${cure}`),
  ...['atk', 'def', 'spa', 'spd', 'spe', 'accuracy', 'evasion'].flatMap(stat => [`boost-${stat}`, `unboost-${stat}`]),
  ...['raindance', 'sunnyday', 'sandstorm'].flatMap(weather => [`weather-${weather}`, `weather-${weather}-end`]),
  'heal', 'heal-rest', 'item-heal', 'item-cure', 'substitute', 'substitute-hit', 'substitute-end', 'transform', 'prepare-fly',
  'prepare-dig', 'win', 'lose', 'tie'];

/** The cues the tests below have seen. */
const seen = new Set();

/** A tracker that has seen the opening: Riley's Pikachu against the Dome Trainer's Onix, turn 1. */
function field() {
  const tracker = new Tracker();
  for (const line of ['|player|p1|Riley|', '|player|p2|Dome Trainer|', '|switch|p1a: Pikachu|Pikachu, L50, M|100/100',
    '|switch|p2a: Onix|Onix, L50, F|120/120', '|turn|1']) tracker.apply(entry(line).args);
  return tracker;
}

/** The cue for one line against the tracker, the way Playback.read asks for it. */
function cueFor(tracker, line) {
  const e = entry(line);
  const before = stateBefore(tracker, e.args);
  tracker.apply(e.args, e.kwArgs);
  const cue = cueOf(e, tracker, before);
  if (cue) seen.add(cue.cue);
  return cue?.cue ?? null;
}

test('protocol events map to the announcer cues', () => {
  const cases = [
    ['|-crit|p2a: Onix', 'crit'],
    ['|-supereffective|p2a: Onix', 'supereffective'],
    ['|-resisted|p1a: Pikachu', 'resisted'],
    ['|-immune|p2a: Onix', 'immune'],
    ['|-miss|p2a: Onix|p1a: Pikachu', 'miss'],
    ['|-fail|p1a: Pikachu', 'fail'],
    ['|-ohko|', 'ohko'],
    ['|-status|p1a: Pikachu|par', 'status-par'],
    ['|-status|p2a: Onix|tox', 'status-tox'],
    ['|-start|p2a: Onix|confusion', 'status-confusion'],
    ['|-boost|p1a: Pikachu|spa|2', 'boost-spa'],
    ['|-unboost|p2a: Onix|def|1', 'unboost-def'],
    ['|-weather|RainDance', 'weather-raindance'],
    ['|-weather|Sandstorm|[from] ability: Sand Stream|[of] p2a: Onix', 'weather-sandstorm'],
    ['|switch|p2a: Snorlax|Snorlax, L50, M|200/200', 'switch'],
    ['|drag|p2a: Snorlax|Snorlax, L50, M|200/200', 'switch-drag'],
    ['|cant|p1a: Pikachu|par', 'cant-par'],
    ['|cant|p2a: Onix|flinch', 'cant-flinch'],
    ['|-curestatus|p1a: Pikachu|slp|[msg]', 'cure-slp'],
    ['|-curestatus|p2a: Onix|frz|[msg]', 'cure-frz'],
    ['|-end|p2a: Onix|confusion', 'cure-confusion'],
    ['|-damage|p2a: Onix|100/120|[from] confusion', 'selfhit'],
    ['|-activate|p2a: Onix|move: Protect', 'protect'],
    ['|-activate|p2a: Onix|move: Substitute|[damage]', 'substitute-hit'],
    ['|-start|p2a: Onix|Substitute', 'substitute'],
    ['|-end|p2a: Onix|Substitute', 'substitute-end'],
    ['|-heal|p1a: Pikachu|100/100', 'heal'],
    ['|-status|p1a: Pikachu|slp|[from] move: Rest', 'heal-rest'],
    ['|-status|p1a: Pikachu|slp|[from] move: Spore', 'status-slp'],
    ['|-transform|p1a: Pikachu|p2a: Onix', 'transform'],
    ['|-prepare|p2a: Onix|Dig', 'prepare-dig'],
    ['|-start|p2a: Onix|Attract', 'status-attract'],
    ['|cant|p2a: Onix|Attract', 'cant-attract'],
    ['|-cureteam|p1a: Pikachu', 'cure-team'],
    ['|-activate|p2a: Onix|move: Endure', 'endure'],
    ['|-enditem|p2a: Onix|Focus Sash', 'endure'],
    ['|-ability|p2a: Onix|Sturdy', 'endure'],
    ['|-enditem|p1a: Pikachu|Sitrus Berry|[eat]', 'item-heal'],
    ['|-enditem|p1a: Pikachu|Lum Berry|[eat]', 'item-cure'],
    ['|move|p1a: Pikachu|Thunderbolt|p2a: Onix', 'move-first'],
    ['|faint|p2a: Onix', 'faint'],
    ['|tie', 'tie'],
  ];
  for (const [line, cue] of cases) assert.equal(cueFor(field(), line), cue, line);
  const tracker = field();
  const crit = cueOf(entry('|-crit|p2a: Onix'), tracker);
  assert.deepEqual(crit, {cue: 'crit', priority: CUES.crit, side: 'p2'});
  assert.equal(cueOf(entry('|-status|p1a: Pikachu|brn'), tracker).priority, CUES.status);
  // Lines the announcer has nothing to say about.
  for (const line of ['|-damage|p2a: Onix|100/120', '|turn|2', '|-heal|p1a: Pikachu|100/100|[from] item: Leftovers',
    '|-heal|p1a: Pikachu|100/100|[silent]', '|move|p1a: Pikachu|Thunderbolt|p2a: Onix|[from]lockedmove', '|cant|p1a: Pikachu|move: Taunt',
    '|-curestatus|p1a: Pikachu|slp|[from] item: Lum Berry', '|-end|p1a: Pikachu|confusion|[silent]', '|-activate|p1a: Pikachu|confusion',
    '|-prepare|p1a: Pikachu|Solar Beam', '|-enditem|p1a: Pikachu|Liechi Berry|[eat]',
    '|-enditem|p1a: Pikachu|Air Balloon', '|-weather|none', '|-damage|p1a: Pikachu|90/100|[from] Recoil', '|-weather|RainDance|[upkeep]', '|-weather|none', '|-boost|p1a: Pikachu|atk|0',
    '|-start|p1a: Pikachu|confusion|[fatigue]', '|-fail|p1a: Pikachu|[from] ability: Damp', '|-status|p1a: Pikachu|xyz']) {
    assert.equal(cueFor(field(), line), null, line);
  }
});

test('a move is called by what it is and where the battle stands', () => {
  const later = () => { const tracker = field(); tracker.apply(entry('|turn|2').args); return tracker; };
  assert.equal(cueFor(later(), '|move|p1a: Pikachu|Thunderbolt|p2a: Onix'), 'move');
  assert.equal(cueFor(later(), '|move|p1a: Pikachu|Thunder|p2a: Onix'), 'move-strong');
  assert.equal(cueFor(later(), '|move|p2a: Onix|Fissure|p1a: Pikachu'), 'move-strong', 'a one-hit KO move');
  assert.equal(cueFor(later(), '|move|p2a: Onix|Explosion|p1a: Pikachu'), 'move-explosion');
  assert.equal(cueFor(later(), '|move|p1a: Pikachu|Agility|p1a: Pikachu'), 'move');
  const low = later();
  low.apply(entry('|-damage|p2a: Onix|20/120').args);
  assert.equal(cueFor(low, '|move|p1a: Pikachu|Thunderbolt|p2a: Onix'), 'move-finish');
  assert.equal(cueFor(low, '|move|p2a: Onix|Rest|p2a: Onix'), 'move', 'its own HP is no finishing blow');
});

test('the opening send-outs are the start, and a send-out after a faint is a replacement', () => {
  const tracker = new Tracker();
  assert.equal(cueFor(tracker, '|player|p1|Riley|'), null);
  assert.equal(cueFor(tracker, '|start'), 'start');
  assert.equal(cueFor(tracker, '|switch|p1a: Pikachu|Pikachu, L50, M|100/100'), null);
  assert.equal(cueFor(tracker, '|turn|1'), null);
  assert.equal(cueFor(tracker, '|switch|p1a: Eevee|Eevee, L50, M|100/100'), 'switch');
  assert.equal(cueFor(tracker, '|faint|p1a: Eevee'), 'faint');
  assert.equal(cueFor(tracker, '|switch|p1a: Pikachu|Pikachu, L50, M|100/100'), 'sendout');
});

test('low HP is called once, when a hit takes a Pokémon below a quarter', () => {
  const tracker = field();
  assert.equal(cueFor(tracker, '|-damage|p1a: Pikachu|40/100'), null);
  assert.equal(cueFor(tracker, '|-damage|p1a: Pikachu|20/100'), 'lowhp');
  assert.equal(cueFor(tracker, '|-damage|p1a: Pikachu|10/100'), null, 'already low');
  assert.equal(cueFor(tracker, '|-damage|p1a: Pikachu|0 fnt'), null, 'a knockout is the faint\'s');
  assert.equal(cueFor(field(), '|-damage|p1a: Pikachu|20/100|[from] Recoil'), 'lowhp', 'any damage counts');
});

test('the end of the weather names the weather that ended', () => {
  const tracker = field();
  assert.equal(cueFor(tracker, '|-weather|SunnyDay'), 'weather-sunnyday');
  assert.equal(cueFor(tracker, '|-weather|SunnyDay|[upkeep]'), null);
  assert.equal(cueFor(tracker, '|-weather|none'), 'weather-sunnyday-end');
  assert.equal(cueFor(tracker, '|-weather|DesolateLand'), null);
  assert.equal(cueFor(tracker, '|-weather|none'), null);
});

test('the winner decides between win and lose', () => {
  assert.equal(cueFor(field(), '|win|Riley'), 'win');
  assert.equal(cueFor(field(), '|win|Dome Trainer'), 'lose');
});

test('the clips come from announcer.json, nothing without it', () => {
  const map = {cues: {crit: ['clip-0912.wav', 'clip-0913.wav'], 'status-par': ['clip-1210.wav']}};
  assert.deepEqual(clipsFor(map, {cue: 'crit'}), ['clip-0912.wav', 'clip-0913.wav']);
  assert.deepEqual(clipsFor(map, {cue: 'status-par'}), ['clip-1210.wav']);
  assert.deepEqual(clipsFor(map, {cue: 'faint'}), []);
  assert.deepEqual(clipsFor(null, {cue: 'crit'}), []);
  assert.deepEqual(clipsFor(map, null), []);
});

/** An announcer with a fake clock and fake clips: `said` lists what started, `stopped` what was cut short. */
function speaker(map = {cues: Object.fromEntries(Object.keys(CUES).map(cue => [cue, [`${cue}.wav`]]))}) {
  const log = {said: [], stopped: [], ends: [], time: 0};
  const announcer = new Announcer({map, now: () => log.time, pick: () => 0,
    play(file, done) {
      log.said.push(file);
      log.ends.push(done);
      return {stop: () => log.stopped.push(file)};
    }});
  const end = () => log.ends.at(-1)();
  const cue = name => announcer.cue({cue: name, priority: CUES[name]});
  return {announcer, log, end, cue};
}

test('one clip at a time: only the newest cue waits, and old news is dropped', () => {
  const {log, end, cue} = speaker();
  cue('crit');
  cue('supereffective');
  cue('resisted');  // doesn't replace the waiting cue: supereffective matters more
  assert.deepEqual(log.said, ['crit.wav']);
  end();
  assert.deepEqual(log.said, ['crit.wav', 'supereffective.wav']);
  cue('miss');
  log.time += STALE_MS + 1;
  end();
  assert.deepEqual(log.said, ['crit.wav', 'supereffective.wav'], 'the miss waited too long');
  cue('switch');
  assert.deepEqual(log.said.at(-1), 'switch.wav');
  cue('status');
  cue('boost');  // lower: the status stays the one waiting
  end();
  assert.deepEqual(log.said.at(-1), 'status.wav');
});

test('a much more important cue cuts a minor one short', () => {
  const {log, cue} = speaker();
  cue('start');
  cue('faint');
  assert.deepEqual(log.said, ['start.wav', 'faint.wav']);
  assert.deepEqual(log.stopped, ['start.wav']);
  cue('win');  // 100 vs 90: waits instead
  assert.deepEqual(log.said, ['start.wav', 'faint.wav']);
});

test('cues without clips are ignored and variants are not repeated back to back', () => {
  const {log, end, announcer} = speaker({cues: {crit: ['a.wav', 'b.wav']}});
  announcer.cue({cue: 'faint', priority: CUES.faint});
  assert.deepEqual(log.said, []);
  for (let i = 0; i < 4; i++) { announcer.cue({cue: 'crit', priority: CUES.crit}); end(); }
  assert.deepEqual(log.said, ['a.wav', 'b.wav', 'a.wav', 'b.wav']);
});

test('whole Dome battles give cues in screen order, ending on the result', async () => {
  for (const seed of [[1, 2, 3, 4], [5, 6, 7, 8], [9, 9, 9, 9]]) {
    const session = randomBattle('practice', 'gen7randombattle', 'Riley', seed);
    const tracker = new Tracker();
    const clock = new Clock();
    clock.instant = true;
    const visuals = {p1: [], p2: []};
    const done = async () => {};
    const scene = {message: {lines: [], chars: 0}, trainers: {p1: {shown: false}, p2: {shown: false}}, wrap: text => [text],
      visual(side, slot) { return visuals[side][slot] ||= {side, slot, mon: null, shown: false, hp: 0}; },
      introSlide: done, trainerLeaves: done, trainerReturns: done, sendOut: done, recall: done, faint: done, flicker: done};
    const order = [];
    const playback = new Playback({scene, clock, tracker, effects: new Proxy({}, {get: () => async () => {}}),
      text: new BattleText(tracker, {player: 'Riley', foe: 'Dome Trainer'}),
      onMessage: text => order.push({text}), onCue: cue => order.push(cue)});
    let cursor = 0;
    const playNew = async () => { const {lines, total} = session.lines(cursor); cursor = total; await playback.run(lines); };
    await playNew();
    for (let count = 0; !session.battle.ended && count < 1500; count++) {
      session.choose('default', session.sequence);
      await playNew();
    }
    const cues = order.filter(item => item.cue);
    assert.equal(cues[0].cue, 'start', String(seed));
    const last = cues.at(-1).cue;
    assert.ok(['win', 'lose', 'tie'].includes(last), `${seed}: ${last}`);
    if (last !== 'tie') assert.equal(last, session.state().won ? 'win' : 'lose', String(seed));
    assert.ok(cues.some(cue => cue.cue === 'faint'), String(seed));
    assert.ok(cues.every(cue => Number.isFinite(cue.priority)), String(seed));
    // A faint is followed by its replacement's send-out, not a switch.
    for (let i = 0; i < cues.length; i++) {
      if (cues[i].cue !== 'faint') continue;
      const next = cues.slice(i + 1).find(cue => cue.cue === 'switch' || cue.cue === 'sendout' || cue.cue === 'win' || cue.cue === 'lose');
      if (next && next.side === cues[i].side) assert.notEqual(next.cue, 'switch', `${seed}: after a faint`);
    }
    // "A critical hit!" and "It's super effective!" come after their cue, never before.
    for (const [text, cue] of [['A critical hit!', 'crit'], ["It's super effective!", 'supereffective']]) {
      const said = order.findIndex(item => item.text?.startsWith(text));
      if (said >= 0) assert.ok(order.slice(0, said).some(item => item.cue === cue), `${seed}: ${cue}`);
    }
  }
});

test('the Stadium 2 clip map has clips for every cue, and only for cues', () => {
  const map = JSON.parse(readFileSync(new URL('../../hub/announcer/stadium2-us.json', import.meta.url), 'utf8'));
  assert.deepEqual(Object.keys(map.cues).sort(), [...EVERY].sort());
  for (const cue of EVERY) assert.ok(Number.isFinite(CUES[cue.split('-')[0]]), `${cue} has no priority`);
  for (const cue of seen) assert.ok(EVERY.includes(cue), `${cue} is missing from the list`);
});
