import test from 'node:test';
import assert from 'node:assert/strict';
import {RaidBattle} from '../engine.mjs';

function play(battle) {
  for (let turn = 0; !battle.battle.ended && turn < 300; turn++) {
    const state = battle.state();
    const slot = state.slots[0];
    const move = slot && !slot.forceSwitch ? slot.moves.find(option => !option.disabled) : null;
    try { battle.choose(move ? `move ${move.slot ?? 1}` : 'default', state.sequence); }
    catch { battle.choose('default', battle.state().sequence); }
  }
}

test('a raid boss is one Pokémon of the raid species and level, with its HP multiplied', () => {
  const battle = new RaidBattle({seed: [1, 2, 3, 4], boss: {species: 'Zapdos', level: 70, hpMultiplier: 4}, trainer: 'Tester'});
  const boss = battle.battle.sides[1].pokemon;
  assert.equal(boss.length, 1);
  assert.equal(boss[0].species.name, 'Zapdos');
  assert.equal(boss[0].level, 70);
  const plain = new RaidBattle({seed: [1, 2, 3, 4], boss: {species: 'Zapdos', level: 70, hpMultiplier: 1}, trainer: 'Tester'});
  assert.equal(boss[0].maxhp, plain.battle.sides[1].pokemon[0].maxhp * 4);
  assert.equal(battle.battle.sides[0].pokemon.length, 6);
  assert.equal(battle.damage(), 0);
});

test('the same seed makes the same raid battle', () => {
  const make = () => new RaidBattle({seed: [9, 8, 7, 6], boss: {species: 'Lapras', level: 60, hpMultiplier: 3}, trainer: 'Tester'});
  const a = make(), b = make();
  assert.deepEqual(a.battle.sides[0].pokemon.map(mon => mon.species.name), b.battle.sides[0].pokemon.map(mon => mon.species.name));
  assert.deepEqual(a.battle.sides[1].pokemon[0].moves, b.battle.sides[1].pokemon[0].moves);
});

test('damage runs from 0 to 100 and a win takes all of it', () => {
  const battle = new RaidBattle({seed: [1, 2, 3, 4], boss: {species: 'Zapdos', level: 70, hpMultiplier: 4}, trainer: 'Tester'});
  play(battle);
  assert.ok(battle.battle.ended);
  assert.ok(battle.damage() >= 0 && battle.damage() <= 100);
  if (battle.state().won) assert.equal(battle.damage(), 100);
});

test('a boss outside the Gen 1-7 Pokédex or a bad seed is refused', () => {
  assert.throws(() => new RaidBattle({seed: [1, 2, 3, 4], boss: {species: 'Not A Pokemon', level: 50, hpMultiplier: 2}, trainer: 'T'}));
  assert.throws(() => new RaidBattle({seed: [1, 2, 3], boss: {species: 'Pikachu', level: 50, hpMultiplier: 2}, trainer: 'T'}));
});
