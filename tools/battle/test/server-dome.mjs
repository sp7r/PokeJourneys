// Plays Dome battles the server referees (/api/dome) through a running PokeJourneys server started with --dev-signin,
// as the hub would, and checks what a modified app might try. Usage: node test/server-dome.mjs <server url> [battles]
// Plays up to [battles] (default 20) until one is won, printing each result, Experience and Battle Points, then the
// cheat checks;
// exits 1 if any check fails.
import {Dex} from '@pkmn/sim';

const base = process.argv[2] || 'http://127.0.0.1:5280';
const count = Number(process.argv[3] || 20);
const signIn = async name => (await (await fetch(base + '/api/auth/dev', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({name})})).json()).sessionToken;
const call = async (token, method, path, body) => {
  const answer = await fetch(base + path, {method, headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'}, body: body && JSON.stringify(body)});
  const text = await answer.text();
  return {status: answer.status, body: text ? JSON.parse(text) : null};
};
const failures = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); };

const red = await signIn('Dome Tester');
const blue = await signIn('Dome Watcher');
const experience = async () => (await call(red, 'GET', '/api/me')).body.experience;
const points = async () => (await call(red, 'GET', '/api/me')).body.battlePoints;

function pick(state) {
  const slot = state.slots[0];
  if (slot.forceSwitch) return `switch ${state.player.team.find(mon => !mon.fainted && !mon.active).slot}`;
  // A plain player: the attack that looks strongest against the foe's types, from what the phone may see.
  const foe = Dex.species.get(state.opponent.active[0]?.species || '');
  const power = option => {
    const move = Dex.moves.get(option.name.replace(/ d+$/, ''));
    if (move.category === 'Status' || !foe.exists) return 1;
    return (move.basePower || 60) * (Dex.getImmunity(move.type, foe.types) ? 2 ** Dex.getEffectiveness(move.type, foe.types) : 0);
  };
  const moves = slot.moves.filter(move => !move.modifier).sort((a, b) => power(b) - power(a));
  return moves[0]?.choice || 'default';
}

let before = await experience();
let pointsBefore = await points();
for (let n = 0; n < count; n++) {
  let answer = await call(red, 'POST', '/api/dome/start', {format: 'gen7randombattle'});
  if (answer.status !== 200) { check(false, `start: ${answer.status} ${JSON.stringify(answer.body)}`); break; }
  const id = answer.body.battle;
  let reply = answer.body;
  const times = [];
  while (!reply.result) {
    const started = performance.now();
    answer = await call(red, 'POST', `/api/dome/${id}/choice`, {choice: pick(reply.state), sequence: reply.state.sequence});
    times.push(performance.now() - started);
    if (answer.status !== 200) { check(false, `choice: ${answer.status} ${JSON.stringify(answer.body)}`); break; }
    reply = answer.body;
  }
  const after = await experience();
  const mean = times.reduce((a, b) => a + b, 0) / Math.max(1, times.length);
  console.log(`battle ${n + 1}: ${reply.result?.outcome} after ${reply.state.turn} turns, Experience ${before} -> ${after}, ${mean.toFixed(1)} ms a turn over HTTP`);
  // A win gives 1, times a running bonus event's multiplier.
  const won = reply.result?.outcome === 'won';
  check(won ? after - before >= 1 && after - before === reply.result.experience : after === before, 'Experience only for a win, granted by the server');
  // And 1 Battle Point (2 with a chosen team), times the same multiplier.
  const pointsAfter = await points();
  check(won ? pointsAfter - pointsBefore === reply.result.battlePoints && reply.result.battlePoints === reply.result.experience : pointsAfter === pointsBefore,
    `Battle Points only for a win (${pointsBefore} -> ${pointsAfter})`);
  before = after;
  pointsBefore = pointsAfter;
  if (reply.result?.outcome === 'won') break;
}

// What a modified app might try.
let answer = await call(red, 'POST', '/api/dome/start', {});
const id = answer.body.battle;
const text = JSON.stringify(answer.body);
check(!/"seed"/.test(text), 'the seed is not sent to the phone');
check(answer.body.state.opponent.active.every(mon => !('moves' in mon) && !('item' in mon) && !('evs' in mon)), "the computer's moves, item and EVs are not sent");
answer = await call(blue, 'POST', `/api/dome/${id}/choice`, {choice: 'move 1', sequence: 1});
check(answer.status === 403, `another player can't play this battle (${answer.status})`);
answer = await call(red, 'POST', `/api/dome/${id}/choice`, {choice: 'move 9', sequence: 1});
check(answer.status === 400, `an illegal move is refused (${answer.status} ${answer.body?.error})`);
answer = await call(red, 'POST', `/api/dome/${id}/choice`, {choice: 'move 1; drop table', sequence: 1});
check(answer.status === 400, `an unreadable choice is refused (${answer.status})`);
answer = await call(red, 'POST', `/api/dome/${id}/choice`, {choice: 'move 1', sequence: 99});
check(answer.status === 400, `an old or made-up turn number is refused (${answer.status})`);
answer = await call(red, 'POST', `/api/dome/start`, {format: 'gen7ou'});
check(answer.status === 400, `formats needing a team of the phone's are refused (${answer.status})`);
answer = await call(red, 'POST', `/api/dome/start`, {ai: 'easy'});
check(answer.status === 400, `the phone can't choose the computer's skill (${answer.status})`);
const exp = await experience();
answer = await call(red, 'POST', `/api/dome/start`, {});
const second = answer.body.battle;
answer = await call(red, 'POST', `/api/dome/${id}/choice`, {choice: 'move 1', sequence: 1});
check(answer.status === 404 || answer.status === 409, `starting again ends the unfinished battle (${answer.status})`);
check(await experience() === exp, 'an abandoned battle gives nothing');
answer = await call(red, 'POST', `/api/dome/${second}/forfeit`);
check(answer.status === 200 && answer.body.result?.outcome === 'forfeit', `forfeit ends it as a loss (${answer.body?.result?.outcome})`);
answer = await call(red, 'GET', `/api/dome/${second}`);
check(answer.status === 200 && answer.body.ended && answer.body.result.outcome === 'forfeit', `a finished battle shows its recorded result (${answer.status} ${answer.body?.result?.outcome})`);
console.log(failures.length ? `${failures.length} checks failed` : 'all checks passed');
process.exitCode = failures.length ? 1 : 0;
