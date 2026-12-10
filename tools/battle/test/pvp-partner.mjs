// The other trainer for trying the hub's battle screen in a battle between players on a test server (--dev-signin):
// node test/pvp-partner.mjs <server url> [player name, default "Battle tester"] [--queue]
// It starts a battle between that player and "Battle Partner", prints the battle's id, then plays the partner's
// side (a random usable move each turn) until the battle ends. Open the screen meanwhile with
// --server=<url> --server-name=<player name> --pvp=<battle id>.
// With --queue, Battle Partner instead searches for a Casual battle through matchmaking (Matchmaking.cs) and plays
// whoever it's matched with: search at the Stadium's matchmaking attendant in the hub (--live=<url>) to meet it.
const queue = process.argv.includes('--queue');
const [base = 'http://127.0.0.1:5280', name = 'Battle tester'] = process.argv.slice(2).filter(arg => !arg.startsWith('--'));
const signIn = async who => (await (await fetch(base + '/api/auth/dev', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({name: who})})).json()).sessionToken;
const call = async (token, method, path, body) => {
  const answer = await fetch(base + path, {method, headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'}, body: body && JSON.stringify(body)});
  const text = await answer.text();
  return {status: answer.status, body: text ? JSON.parse(text) : null};
};
async function connect(token) {
  const socket = new WebSocket(base.replace(/^http/, 'ws') + '/api/live', {headers: {Authorization: 'Bearer ' + token}});
  const inbox = [];
  socket.onmessage = event => inbox.push(JSON.parse(event.data));
  const next = async type => {
    for (;;) {
      const at = inbox.findIndex(message => message.type === type);
      if (at >= 0) return inbox.splice(at, 1)[0];
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  };
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  const live = {send: message => socket.send(JSON.stringify(message)), next, close: () => socket.close()};
  live.send({type: 'move', room: 'battle-partner', x: 1, y: 1, facing: 'down'});
  await live.next('room');
  return live;
}

const partner = await signIn('Battle Partner');
const partnerLive = await connect(partner);
let playerLive = null;
if (queue) {
  partnerLive.send({type: 'queue', playlist: 'casual'});
  const state = await partnerLive.next('matchmaking');
  if (!state.searching) { console.error(`can't search: ${state.reason}`); process.exit(1); }
  console.log('Battle Partner is searching for a Casual battle');
} else {
  playerLive = await connect(await signIn(name));
  const partnerId = (await call(partner, 'GET', '/api/me')).body.id;
  playerLive.send({type: 'request', to: partnerId, kind: 'battle'});
  const request = await partnerLive.next('request');
  partnerLive.send({type: 'answer', id: request.id, accept: true});
}
const start = await partnerLive.next('battle_start');
console.log(`battle ${start.battle}${start.refereed ? '' : ' (not refereed: the server has no battle service)'}`);
playerLive?.close();

let after = 0, turn = 0, chosen = -1;
for (;;) {
  const answer = await call(partner, 'GET', `/api/battles/${start.battle}/view?after=${after}`);
  if (answer.status !== 200) { console.error(`view: ${answer.status} ${JSON.stringify(answer.body)}`); process.exit(1); }
  after = answer.body.next;
  const state = answer.body.views.at(-1)?.state;
  if (answer.body.end) { console.log(`ended: ${answer.body.end.reason}`); break; }
  if (state && !state.ended && !state.wait && state.slots.length && state.sequence !== chosen) {
    chosen = state.sequence;
    const slot = state.slots[0];
    const moves = slot.moves.filter(move => !move.modifier && !move.disabled);
    const choice = slot.forceSwitch ? `switch ${state.player.team.find(mon => !mon.fainted && !mon.active).slot}`
      : moves[Math.floor(Math.random() * moves.length)]?.choice || 'default';
    await call(partner, 'POST', `/api/battles/${start.battle}/choice`, {turn: ++turn, choice});
  }
}
partnerLive.close();
setTimeout(() => process.exit(), 100);
