import test from 'node:test';
import assert from 'node:assert/strict';
import {Battle} from '@pkmn/sim';
import {randomBattle} from '../engine.mjs';
import {opponentChoice, skillOf, SKILLS} from '../ai.mjs';
import {duel} from './ai-duel.mjs';

function set(species, moves, extra = {}) {
  return {species, name: species, moves, ability: extra.ability || '', item: extra.item || '', level: extra.level || 80,
    nature: 'Serious', evs: {hp: 84, atk: 84, def: 84, spa: 84, spd: 84, spe: 84}, ivs: {hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31}, ...extra};
}

/** A one-on-one battle with chosen teams; the computer plays p2. */
function standoff(mine, theirs) {
  return new Battle({formatid: 'gen7customgame@@@!Team Preview', seed: [1, 2, 3, 4],
    p1: {name: 'Red', team: mine}, p2: {name: 'Dome Trainer', team: theirs}});
}

test('the same seed and choices give the same battle at every skill', () => {
  for (const ai of Object.keys(SKILLS)) {
    const hashes = [0, 1].map(() => {
      const session = randomBattle('practice', 'gen7randombattle', 'Riley', [9, 8, 7, 6], {ai});
      while (!session.battle.ended && session.battle.turn < 300) session.choose('default', session.sequence);
      return session.checkHash();
    });
    assert.equal(hashes[0], hashes[1], ai);
  }
});

test('stronger skills win more often', () => {
  const hardEasy = duel(['hard', 'easy'], 30);
  assert.ok(hardEasy.wins[0] > hardEasy.wins[1] * 2, JSON.stringify(hardEasy));
  const normalEasy = duel(['normal', 'easy'], 30);
  assert.ok(normalEasy.wins[0] > normalEasy.wins[1], JSON.stringify(normalEasy));
});

test('a hard trainer uses the attack that does the most, not one the target is immune to', () => {
  const battle = standoff([set('Garchomp', ['Earthquake', 'Dragon Claw', 'Stone Edge', 'Swords Dance'])],
    [set('Jolteon', ['Thunderbolt', 'Thunder Wave', 'Shadow Ball', 'Hidden Power Ice'], {hpType: 'Ice'})]);
  assert.equal(opponentChoice(battle, 'hard'), 'move 4');
});

test('it does not repeat a status move on a Pokémon that already has a status', () => {
  const battle = standoff([set('Snorlax', ['Body Slam', 'Rest', 'Curse', 'Earthquake'])],
    [set('Gengar', ['Will-O-Wisp', 'Hypnosis', 'Focus Blast', 'Sludge Bomb'], {ability: 'Cursed Body'})]);
  battle.sides[0].active[0].setStatus('brn');
  const choice = opponentChoice(battle, 'hard');
  assert.notEqual(choice, 'move 1');
  assert.notEqual(choice, 'move 2');
});

test('tuned knobs start from the normal trainer', () => {
  assert.deepEqual(skillOf({mistakes: 0.5}), {...SKILLS.normal, mistakes: 0.5});
  assert.throws(() => skillOf('genius'), /Unknown battle skill/);
});
