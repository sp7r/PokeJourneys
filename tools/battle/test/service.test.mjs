import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.BATTLE_SERVICE_LIBRARY = true;
const {handle} = await import('../qjs/service.mjs');

function pick(state) {
  const slot = state.slots[0];
  if (slot.forceSwitch) return `switch ${state.player.team.find(mon => !mon.fainted && !mon.active).slot}`;
  return slot.moves.find(move => !move.modifier)?.choice || 'default';
}

test('a Dome battle plays to the end through the service, with screen steps for every turn', async () => {
  let answer = await handle({cmd: 'dome', name: 'Red', seed: [1, 2, 3, 4]});
  assert.equal(answer.ok, true);
  assert.deepEqual(answer.steps.filter(step => step.do === 'enter').map(step => step.side), ['p2', 'p1']);
  assert.equal(answer.steps.find(step => step.do === 'message').text, 'DOME TRAINER would like to battle!');
  let turns = 0;
  while (!answer.state.ended && turns++ < 300) {
    answer = await handle({cmd: 'choose', choice: pick(answer.state), sequence: answer.state.sequence});
    assert.equal(answer.ok, true, answer.error);
    assert.ok(answer.steps.length > 0);
  }
  assert.equal(answer.state.ended, true);
  const last = answer.steps.filter(step => step.do === 'message').pop().text;
  assert.match(last, answer.state.won ? /defeated DOME TRAINER/ : /lost against DOME TRAINER/);
  // Every HP step settles on a value the bar can show.
  for (const step of answer.steps.filter(step => step.do === 'hp')) assert.ok(step.hp >= 0 && step.hp <= step.maxhp);
});

test('a PvP battle the server referees gives each side only its own view, with its Pokémon as p1', async () => {
  const players = [{name: 'Red'}, {name: 'Blue'}];
  let answer = await handle({cmd: 'pvp', id: 'pvp', seed: [7, 8, 9, 10], players});
  assert.equal(answer.views.length, 2);
  const own = view => view.steps.find(step => step.do === 'enter' && step.side === 'p1').mon;
  assert.equal(own(answer.views[0]).name, answer.views[1].state.opponent.active[0].name);
  assert.equal(own(answer.views[1]).name, answer.views[0].state.opponent.active[0].name);
  assert.equal(answer.views[0].state.player.name, 'Red');
  assert.equal(answer.views[1].state.player.name, 'Blue');
  let turns = 0;
  while (!answer.views[0].state.ended && turns++ < 400) {
    for (const side of [0, 1]) {
      const state = answer.views[side].state;
      if (state.ended || state.wait || !state.slots.length) continue;
      answer = await handle({cmd: 'choose', id: 'pvp', side, choice: pick(state)});
      assert.equal(answer.ok, true, answer.error);
    }
  }
  const [red, blue] = answer.views.map(view => view.state);
  assert.ok(red.ended && blue.ended);
  assert.equal(red.won || red.drawn, !blue.won || blue.drawn);
  // Neither side's view has the other's private request lines.
  for (const view of answer.views) assert.ok(!view.lines.some(line => line.startsWith('|request|')));
});

test('a PvP side that is waiting cannot choose, and a forfeit ends it for the other side', async () => {
  const answer = await handle({cmd: 'pvp', id: 'pvp2', seed: [3, 3, 3, 3], players: [{name: 'Red'}, {name: 'Blue'}]});
  await handle({cmd: 'choose', id: 'pvp2', side: 0, choice: pick(answer.views[0].state)});
  await assert.rejects(handle({cmd: 'choose', id: 'pvp2', side: 0, choice: 'move 1'}), /waiting/);
  const end = await handle({cmd: 'forfeit', id: 'pvp2', side: 0});
  assert.equal(end.views[1].state.won, true);
  assert.equal(end.views[0].state.won, false);
});

test('a raid answer carries the damage dealt to the boss', async () => {
  let answer = await handle({cmd: 'raid', id: 'raid', seed: [1, 2, 3, 4], boss: {species: 'Zapdos', level: 70, hpMultiplier: 4}, trainer: 'Red'});
  assert.equal(answer.damage, 0);
  assert.equal(answer.state.opponent.name, 'Raid Boss');
  for (let turns = 0; !answer.state.ended && turns < 300; turns++) {
    answer = await handle({cmd: 'choose', id: 'raid', choice: pick(answer.state), sequence: answer.state.sequence});
  }
  assert.ok(answer.state.ended);
  assert.ok(answer.damage >= 0 && answer.damage <= 100);
  if (answer.state.won) assert.equal(answer.damage, 100);
});

test('mistakes come back as errors, not crashes', async () => {
  await handle({cmd: 'dome', name: 'Red', seed: [1, 1, 1, 1]});
  await assert.rejects(handle({cmd: 'choose', choice: 'move 9', sequence: 1}));
  await assert.rejects(handle({cmd: 'warp'}), /Unknown command/);
});
