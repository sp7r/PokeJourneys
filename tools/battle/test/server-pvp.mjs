// Plays battles between two players through a running PokeJourneys server started with --dev-signin, with the
// server refereeing (Battles.cs, ServerBattles.cs): each player draws the server's own view of their side (/view, as
// the hub's battle screen does). Checks that both see the server's result, and what a modified app might try.
// Usage: node test/server-pvp.mjs <server url> [battles]; exits 1 if any check fails.
const base = process.argv[2] || 'http://127.0.0.1:5280';
const count = Number(process.argv[3] || 3);
const failures = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); };
const signIn = async name => (await (await fetch(base + '/api/auth/dev', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({name})})).json()).sessionToken;
const call = async (token, method, path, body) => {
  const answer = await fetch(base + path, {method, headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'}, body: body && JSON.stringify(body)});
  const text = await answer.text();
  return {status: answer.status, body: text ? JSON.parse(text) : null};
};

/** A live connection that collects messages and can wait for one of a type. */
async function connect(token) {
  const socket = new WebSocket(base.replace(/^http/, 'ws') + '/api/live', {headers: {Authorization: 'Bearer ' + token}});
  const inbox = [];
  const waiting = [];
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    const at = waiting.findIndex(w => w.type === message.type);
    if (at >= 0) waiting.splice(at, 1)[0].resolve(message); else inbox.push(message);
  };
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  return {
    send: message => socket.send(JSON.stringify(message)),
    next: type => {
      const at = inbox.findIndex(message => message.type === type);
      if (at >= 0) return Promise.resolve(inbox.splice(at, 1)[0]);
      return new Promise(resolve => waiting.push({type, resolve}));
    },
    close: () => socket.close(),
  };
}

function pick(state) {
  const slot = state.slots[0];
  if (slot.forceSwitch) return `switch ${state.player.team.find(mon => !mon.fainted && !mon.active).slot}`;
  const moves = slot.moves.filter(move => !move.modifier && !move.disabled);
  return moves[Math.floor(Math.random() * moves.length)]?.choice || 'default';
}

const red = await signIn('Arena Red');
const blue = await signIn('Arena Blue');
const outsider = await signIn('Arena Watcher');
const me = async token => (await call(token, 'GET', '/api/me')).body;
const [redId, blueId] = [(await me(red)).id, (await me(blue)).id];
const live = [await connect(red), await connect(blue)];
for (const socket of live) socket.send({type: 'move', room: 'arena-test', x: 1, y: 1, facing: 'down'});
await Promise.all(live.map(socket => socket.next('room')));

async function start() {
  live[0].send({type: 'request', to: blueId, kind: 'battle'});
  const request = await live[1].next('request');
  live[1].send({type: 'answer', id: request.id, accept: true});
  return Promise.all(live.map(socket => socket.next('battle_start')));
}

// A player's view from the server, choosing whenever its state asks.
async function playView(token, id) {
  let after = 0, turn = 0, chosen = -1, last = null, sawHidden = false;
  while (true) {
    const answer = await call(token, 'GET', `/api/battles/${id}/view?after=${after}`);
    if (answer.status !== 200) throw new Error(`view: ${answer.status} ${JSON.stringify(answer.body)}`);
    after = answer.body.next;
    for (const view of answer.body.views) {
      last = view.state;
      if (view.lines.some(line => line.startsWith('|request|'))) sawHidden = true;
    }
    if (answer.body.end) return {state: last, end: answer.body.end, sawHidden};
    if (last && !last.ended && !last.wait && last.slots.length && last.sequence !== chosen) {
      chosen = last.sequence;
      const reply = await call(token, 'POST', `/api/battles/${id}/choice`, {turn: ++turn, choice: pick(last), check: ''});
      if (reply.status !== 200) throw new Error(`choice: ${reply.status} ${JSON.stringify(reply.body)}`);
    }
  }
}

for (let n = 0; n < count; n++) {
  const [redStart, blueStart] = await start();
  check(redStart.refereed === true && blueStart.refereed === true, 'the server referees the battle');
  check(redStart.seed == null && blueStart.seed == null, 'battle_start has no seed');
  const id = redStart.battle;
  const [view, other] = await Promise.all([playView(red, id), playView(blue, id)]);
  console.log(`battle ${n + 1}: winner ${view.end.winner} (${view.end.reason}) after ${view.state.turn} turns`);
  check(view.state.ended && (view.end.winner === 0) === view.state.won, "Red's view shows the server's result");
  check(other.state.ended && (other.end.winner === 1) === other.state.won, "Blue's view shows the server's result");
  check(!view.sawHidden && !other.sawHidden, "neither view has the other side's private lines");
}

// What a modified app might try.
const [redStart] = await start();
const id = redStart.battle;
let answer = await call(red, 'GET', `/api/battles/${id}/view?after=0`);
const opening = answer.body.views[0];
check(!JSON.stringify(answer.body).includes('"seed"'), 'the view has no seed');
check(opening.state.opponent.active.every(mon => !('moves' in mon) && !('item' in mon)), "the view has none of Blue's moves or items");
answer = await call(red, 'POST', `/api/battles/${id}/choice`, {turn: 1, choice: 'move 9'});
check(answer.status === 400, `an illegal move is refused (${answer.status} ${answer.body?.error})`);
answer = await call(blue, 'GET', `/api/battles/${id}/events?after=0`);
check(!answer.body.events.some(event => event.type === 'choice'), 'a refused choice is never passed on');
answer = await call(red, 'POST', `/api/battles/${id}/choice`, {turn: 1, choice: 'move 1; drop'});
check(answer.status === 400, `an unreadable choice is refused (${answer.status})`);
answer = await call(red, 'POST', `/api/battles/${id}/choice`, {turn: 1, choice: pick(opening.state)});
check(answer.status === 200, `the turn number still works after refused choices (${answer.status} ${answer.body?.error})`);
answer = await call(outsider, 'GET', `/api/battles/${id}/view?after=0`);
check(answer.status === 403, `another player can't watch the battle (${answer.status})`);
answer = await call(red, 'POST', `/api/battles/${id}/result`, {winner: 0, check: 'x'});
await call(blue, 'POST', `/api/battles/${id}/result`, {winner: 0, check: 'x'});
answer = await call(red, 'GET', `/api/battles/${id}/view?after=0`);
check(!answer.body.end, 'both phones claiming a win changes nothing');
await call(red, 'POST', `/api/battles/${id}/forfeit`);
answer = await call(blue, 'GET', `/api/battles/${id}/view?after=0`);
check(answer.body.end?.winner === 1, `a forfeit gives the other side the win (${JSON.stringify(answer.body.end)})`);
const last = answer.body.views.at(-1)?.state;
check(last?.ended && last.won, "the forfeit is played, so the winner's screen shows it");
check(answer.body.end?.battlePoints === 0, `a battle request between friends gives no Battle Points (${answer.body.end?.battlePoints})`);

// Battle Points for a Stadium win through matchmaking, once a day against the same trainer: two new trainers, so
// an earlier run today doesn't count.
const tag = Date.now().toString(36).slice(-5);
const pair = [await signIn(`Stadium Red ${tag}`), await signIn(`Stadium Blue ${tag}`)];
const queued = [await connect(pair[0]), await connect(pair[1])];
async function matchmade() {
  queued[0].send({type: 'queue', playlist: 'casual'});
  // Earlier rounds leave matchmaking news behind: wait for the one saying Red is searching.
  while (!(await queued[0].next('matchmaking')).searching);
  queued[1].send({type: 'queue', playlist: 'casual'});
  return Promise.all(queued.map(socket => socket.next('battle_start')));
}
for (const round of [1, 2]) {
  const before = (await me(pair[1])).battlePoints;
  const [, start] = await matchmade();
  // Red gives up, so Blue wins on whichever side Blue was given.
  await call(pair[0], 'POST', `/api/battles/${start.battle}/forfeit`);
  answer = await call(pair[1], 'GET', `/api/battles/${start.battle}/view?after=0`);
  const after = (await me(pair[1])).battlePoints;
  const {winner, battlePoints: earned} = answer.body.end ?? {};
  if (round === 1) check(winner === start.side && earned >= 3 && after - before === earned, `a Stadium win through matchmaking gives Battle Points (${earned}, ${before} -> ${after})`);
  else check(winner === start.side && earned === 0 && after === before, `but only once a day against the same trainer (${earned})`);
}
for (const socket of queued) socket.close();

for (const socket of live) socket.close();
console.log(failures.length ? `${failures.length} checks failed` : 'all checks passed');
process.exitCode = failures.length ? 1 : 0;
setTimeout(() => process.exit(), 100);
