// Pits two computer skills (ai.mjs) against each other in Random Singles and prints how often each wins:
//   node test/ai-duel.mjs <skill> <skill> [battles]      e.g. node test/ai-duel.mjs hard easy 200
// Each seed is played twice with the sides swapped, so neither skill gets the better team.
import {PvpBattle} from '../engine.mjs';
import {opponentChoice} from '../ai.mjs';

export function duel(skills, battles, first = 1) {
  const wins = [0, 0];
  let turns = 0;
  let draws = 0;
  for (let n = 0; n < battles; n++) {
    const swap = n % 2;
    const seed = [first + (n >> 1), 0x2d5 + (n >> 1) * 7, 0x1f3, 0xa11];
    const session = new PvpBattle({format: 'random_singles', seed, side: 0, players: [{name: 'One'}, {name: 'Two'}]});
    const battle = session.battle;
    for (let steps = 0; !battle.ended && steps < 2000; steps++) {
      let moved = false;
      for (const side of [0, 1]) {
        const request = battle.sides[side].activeRequest;
        if (!request || request.wait || battle.sides[side].isChoiceDone()) continue;
        const skill = skills[side ^ swap];
        session.choose(side, opponentChoice(battle, skill, side) || 'default');
        moved = true;
      }
      if (!moved) break;
    }
    turns += battle.turn;
    const winner = session.winner;
    if (winner === null || winner === undefined || winner < 0) draws++;
    else wins[winner ^ swap]++;
  }
  return {wins, draws, turns: turns / battles};
}

if (/ai-duel\.mjs$/.test(process.argv[1] || '')) {
  const [a = 'hard', b = 'easy', count = '100'] = process.argv.slice(2);
  const {wins, draws, turns} = duel([a, b], Number(count));
  const total = wins[0] + wins[1] + draws;
  console.log(`${a} ${wins[0]} – ${wins[1]} ${b}${draws ? `, ${draws} draws` : ''} (${(wins[0] / total * 100).toFixed(0)}% for ${a}, ${turns.toFixed(1)} turns a battle)`);
}
