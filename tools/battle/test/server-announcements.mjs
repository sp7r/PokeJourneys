// Global chat announcements of a mystery Poké Ball's rare Pokémon (Mystery.cs) on a running PokeJourneys server started
// with --dev-signin: a listener on the live connection, and enough test players opening balls (each its daily gift and
// five bought) that legendaries turn up (one in 100). Every shiny or legendary must be announced, in tone shiny or
// legendary, naming the trainer and the Pokémon, and nothing else. It sets test players' money in the server's
// database, so point it at a test server only. Usage: node test/server-announcements.mjs <server url> <its journeys.db>
import {DatabaseSync} from 'node:sqlite';

const [base = 'http://127.0.0.1:5280', file, players = '100'] = process.argv.slice(2);
if (!file) { console.error('Usage: node test/server-announcements.mjs <server url> <journeys.db> [players]'); process.exit(2); }
const failures = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); };
const signIn = async name => (await (await fetch(base + '/api/auth/dev', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({name})})).json()).sessionToken;
const call = async (token, method, path, body) => {
  const answer = await fetch(base + path, {method, headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'}, body: body && JSON.stringify(body)});
  const text = await answer.text();
  return {status: answer.status, body: text ? JSON.parse(text) : null};
};
let n = 0;
const request = () => `announce-${Date.now()}-${n++}`;
const tag = Date.now().toString(36).slice(-5);
const db = new DatabaseSync(file);

// Everyone hears global chat; the listener keeps every announcement.
const listener = await signIn(`Announcement Listener ${tag}`);
const heard = [];
const socket = new WebSocket(base.replace(/^http/, 'ws') + '/api/live', {headers: {Authorization: 'Bearer ' + listener}});
socket.onmessage = event => { const message = JSON.parse(event.data); if (message.type === 'chat' && message.notice) heard.push(message); };
await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
socket.send(JSON.stringify({type: 'move', room: 'mystery-test', x: 1, y: 1, facing: 'down'}));
await new Promise(resolve => setTimeout(resolve, 300));

const opened = [];
for (let p = 0; p < Number(players); p++) {
  const name = `Ball Opener ${tag} ${p}`;
  const token = await signIn(name);
  db.prepare('UPDATE players SET money = 100000 WHERE id = ?').run((await call(token, 'GET', '/api/me')).body.id);
  const gift = await call(token, 'POST', '/api/mystery/gift', {requestId: request()});
  if (gift.status === 200) opened.push({...gift.body, trainer: name, how: 'their daily mystery gift'});
  for (let i = 0; i < 5; i++) {
    const ball = await call(token, 'POST', '/api/mystery/buy', {requestId: request()});
    if (ball.status === 200) opened.push({...ball.body, trainer: name, how: 'a mystery Poké Ball'});
  }
}
await new Promise(resolve => setTimeout(resolve, 1000));
socket.close();

const rare = opened.filter(o => o.shiny || o.legendary);
const legendaries = opened.filter(o => o.legendary);
console.log(`  ${opened.length} balls opened: ${legendaries.length} legendary (${legendaries.map(o => o.name).join(', ')}), ${opened.filter(o => o.shiny).length} shiny`);
check(opened.length === Number(players) * 6, 'every player opened a gift and five bought');
check(legendaries.length > 0, 'legendaries turn up now and then');
const said = text => heard.find(m => m.text === text);
const expected = rare.map(o => ({o, text: `${o.trainer} got ${o.shiny && o.legendary ? `a shiny legendary ${o.name}` : o.legendary ? `the legendary ${o.name}` : `a shiny ${o.name}`} from ${o.how}!`}));
check(expected.every(({o, text}) => said(text)?.tone === (o.legendary ? 'legendary' : 'shiny') && said(text)?.from?.name === 'Server' && said(text)?.channel === 'global'),
  `each rare one is announced in global chat, in its tone (${expected.slice(0, 3).map(e => `"${e.text}"`).join('; ')})`);
const ours = heard.filter(m => m.text.includes(tag));
check(ours.length === rare.length, `and nothing else is (${ours.length} announcements for ${rare.length} rare Pokémon)`);
const history = (await call(listener, 'GET', '/api/me')).body;
const stored = db.prepare("SELECT tone, notice FROM chat WHERE text LIKE ? AND tone IS NOT NULL").all(`%${tag}%`);
check(stored.length === rare.length && stored.every(r => r.notice === 1), `they're kept in chat with their tone (${stored.length})`);

db.close();
console.log(failures.length ? `${failures.length} checks failed` : 'all checks passed');
process.exit(failures.length ? 1 : 0);
