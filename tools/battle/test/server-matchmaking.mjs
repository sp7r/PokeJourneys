// Matchmaking for battles between players (server Matchmaking.cs) through a running PokeJourneys server started with
// --dev-signin: the counts, joining and leaving the queue, a match starting the battle for both, refusals, blocks and
// a dropped connection. Usage: node test/server-matchmaking.mjs <server url>; exits 1 if any check fails.
const base = process.argv[2] || 'http://127.0.0.1:5280';
const failures = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); };
const signIn = async name => (await (await fetch(base + '/api/auth/dev', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({name})})).json()).sessionToken;
const call = async (token, method, path, body) => {
  const answer = await fetch(base + path, {method, headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'}, body: body && JSON.stringify(body)});
  const text = await answer.text();
  return {status: answer.status, body: text ? JSON.parse(text) : null};
};

/** A live connection in [room] that collects messages and can wait for one of a type. */
async function connect(token, room) {
  const socket = new WebSocket(base.replace(/^http/, 'ws') + '/api/live', {headers: {Authorization: 'Bearer ' + token}});
  const inbox = [];
  socket.onmessage = event => inbox.push(JSON.parse(event.data));
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  const live = {
    send: message => socket.send(JSON.stringify(message)),
    close: () => socket.close(),
    /** The next message of this type, or null after [ms]. */
    async next(type, ms = 5000) {
      const until = Date.now() + ms;
      while (Date.now() < until) {
        const at = inbox.findIndex(message => message.type === type);
        if (at >= 0) return inbox.splice(at, 1)[0];
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      return null;
    },
    drop: type => { for (let i = inbox.length - 1; i >= 0; i--) if (inbox[i].type === type) inbox.splice(i, 1); },
  };
  live.send({type: 'move', room, x: 1, y: 1, facing: 'down'});
  await live.next('room');
  return live;
}
const ask = async live => { live.drop('matchmaking'); live.send({type: 'matchmaking'}); return live.next('matchmaking'); };
const id = async token => (await call(token, 'GET', '/api/me')).body.id;

const [redToken, blueToken, greenToken] = [await signIn('Queue Red'), await signIn('Queue Blue'), await signIn('Queue Green')];
// Different rooms: matchmaking doesn't need the players near each other.
const red = await connect(redToken, 'mm-red'), blue = await connect(blueToken, 'mm-blue'), green = await connect(greenToken, 'mm-green');

let state = await ask(red);
check(state && state.searching === false && typeof state.players?.searching === 'number' && typeof state.players?.battling === 'number',
  `the counts come without searching (${JSON.stringify(state?.players)})`);
const before = state.players;

red.send({type: 'queue', playlist: 'ranked_open_doubles'});
state = await red.next('matchmaking');
check(state && !state.searching && /isn't open/.test(state.reason || ''), `a closed playlist is refused (${state?.reason})`);

red.send({type: 'queue', playlist: 'casual'});
state = await red.next('matchmaking');
check(state?.searching === true && state.playlist === 'casual', 'Red is searching');
check(state.players.searching === before.searching + 1, `the searching count went up (${state.players.searching})`);
state = await ask(green);
check(state.players.searching === before.searching + 1 && !state.searching, "others see Red searching, and aren't searching themselves");

red.send({type: 'unqueue'});
state = await red.next('matchmaking');
check(state?.searching === false && state.players.searching === before.searching, 'Red stopped searching');

// A block keeps two players apart: Green blocks Blue, both search, and no match comes.
green.send({type: 'block', player: await id(blueToken)});
await green.next('blocks');
green.send({type: 'queue', playlist: 'casual'});
await green.next('matchmaking');
blue.send({type: 'queue', playlist: 'casual'});
state = await blue.next('matchmaking');
check(state?.searching === true && !(await blue.next('battle_start', 500)), "players with a block between them aren't matched");
green.send({type: 'unqueue'});
await green.next('matchmaking');
green.send({type: 'unblock', player: await id(blueToken)});
await green.next('blocks');

// Blue is still searching: Red joins and they're matched.
red.drop('matchmaking'); blue.drop('matchmaking');
red.send({type: 'queue', playlist: 'casual'});
const [redStart, blueStart] = [await red.next('battle_start'), await blue.next('battle_start')];
check(redStart && blueStart && redStart.battle === blueStart.battle, 'a match starts the same battle for both');
check(blueStart?.side === 0 && redStart?.side === 1, 'the player who waited longer is side 0');
check(redStart?.refereed === true && redStart?.seed == null, 'the server referees it, with no seed sent');
state = await red.next('matchmaking');
check(state?.searching === false, 'neither is searching once matched');
state = await ask(green);
check(state.players.battling === before.battling + 2 && state.players.searching === before.searching, `both count as battling (${JSON.stringify(state.players)})`);

red.send({type: 'queue', playlist: 'casual'});
state = await red.next('matchmaking');
check(!state?.searching && /Finish your battle/.test(state?.reason || ''), "a player in a battle can't search");

const forfeit = await call(redToken, 'POST', `/api/battles/${redStart.battle}/forfeit`, {});
check(forfeit.status === 200, `forfeiting ends the battle (${forfeit.status})`);
await new Promise(resolve => setTimeout(resolve, 300));
state = await ask(green);
check(state.players.battling === before.battling, 'the battling count drops when the battle ends');

// A dropped connection leaves the queue.
green.send({type: 'queue', playlist: 'casual'});
await green.next('matchmaking');
green.close();
await new Promise(resolve => setTimeout(resolve, 500));
state = await ask(red);
check(state.players.searching === before.searching, 'a player who disconnects stops searching');

for (const live of [red, blue]) live.close();
console.log(failures.length ? `${failures.length} checks failed` : 'all checks passed');
setTimeout(() => process.exit(failures.length ? 1 : 0), 100);
