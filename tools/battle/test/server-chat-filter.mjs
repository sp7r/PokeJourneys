// The chat filter and message reports (ChatFilter.cs, Safety.cs) on a running PokeJourneys server started with
// --dev-signin: swearing, slurs and look-alikes are masked letter for letter in global chat, private chat and message
// requests, ordinary words that contain them aren't, words added in the admin console are masked too, and a player
// can report one message they saw, which the admin console's reports then show. It changes the server's added words
// for a moment (and puts them back) and leaves test reports open, so point it at a test server only.
// Usage: node test/server-chat-filter.mjs <server url> <admin-key.txt>
import {readFileSync} from 'node:fs';

const [base = 'http://127.0.0.1:5280', keyFile] = process.argv.slice(2);
if (!keyFile) { console.error('Usage: node test/server-chat-filter.mjs <server url> <admin-key.txt>'); process.exit(2); }
const adminKey = readFileSync(keyFile, 'utf8').trim();
const failures = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); };
const signIn = async name => (await (await fetch(base + '/api/auth/dev', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({name})})).json()).sessionToken;
const call = async (token, method, path, body) => {
  const headers = {'Content-Type': 'application/json', ...(token ? {Authorization: 'Bearer ' + token} : {'X-Admin-Key': adminKey})};
  const answer = await fetch(base + path, {method, headers, body: body && JSON.stringify(body)});
  const text = await answer.text();
  return {status: answer.status, body: text ? JSON.parse(text) : null};
};
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

/** A live connection that collects messages and can wait for one of a type that passes [test]. */
async function connect(token) {
  const socket = new WebSocket(base.replace(/^http/, 'ws') + '/api/live', {headers: {Authorization: 'Bearer ' + token}});
  const inbox = [];
  const waiting = [];
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    const at = waiting.findIndex(w => w.type === message.type && w.test(message));
    if (at >= 0) waiting.splice(at, 1)[0].resolve(message); else inbox.push(message);
  };
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  return {
    send: message => socket.send(JSON.stringify(message)),
    next: (type, test = () => true) => {
      const at = inbox.findIndex(message => message.type === type && test(message));
      if (at >= 0) return Promise.resolve(inbox.splice(at, 1)[0]);
      return new Promise(resolve => {
        const waiter = {type, test, resolve};
        waiting.push(waiter);
        setTimeout(() => { const i = waiting.indexOf(waiter); if (i >= 0) { waiting.splice(i, 1); resolve({type: 'timeout'}); } }, 5000);
      });
    },
    close: () => socket.close(),
  };
}

const tag = Date.now().toString(36).slice(-5);
const players = [];
for (const name of ['Ana', 'Ben', 'Cy', 'Dee']) {
  const token = await signIn(`Filter ${name} ${tag}`);
  const id = (await call(token, 'GET', '/api/me')).body.id;
  players.push({name: `Filter ${name} ${tag}`, token, id, live: await connect(token), sent: 0});
}
const [ana, ben, cy] = players;
for (const p of players) p.live.send({type: 'move', room: `filter-test-${tag}`, x: 1, y: 1, facing: 'down'});
await Promise.all(players.map(p => p.live.next('room')));

// Each message from the next player in turn, at most one a second each (the server's limit); answers what the
// listener heard.
let turn = 0;
async function say(text, to, from = players[turn++ % 3]) {
  const wait = from.sent + 1100 - Date.now();
  if (wait > 0) await pause(wait);
  from.live.send(to ? {type: 'chat', to: to.id, text} : {type: 'chat', channel: 'global', text});
  from.sent = Date.now();
  const listener = to ?? players[3];
  const heard = await listener.live.next('chat', m => m.from.id === from.id && m.id > (from.last ?? 0));
  from.last = heard.id;
  return {from, heard};
}

const masked = [
  ['fuck', '****'], ['what the fuck!', 'what the ****!'], ['FUUUCKING hell', '********* hell'], ['sh1t happens', '**** happens'],
  ['$hit', '****'], ['f.u.c.k off', '******* off'], ['f u c k you', '* * * * you'], ['you ass', 'you ***'], ['dumbass', '*******'],
  ['bullshit.', '********.'], ['kill yourself', '**** ********'], ['KYS', '***'], ['dicks', '*****'], ['аss', '***'],
  ['shít', '****'], ['b!tch', '*****'], ['nice b1tch3s', 'nice *******'], ['fu​ck', '*****'],
];
for (const [text, want] of masked) {
  const {heard} = await say(text);
  check(heard.text === want, `"${text}" is masked: "${heard.text}"`);
}
const ordinary = [
  'I need a class of grass types', 'Probopass and Cofagrigus are great', 'a raccoon at the therapist eating grapes',
  'spicy cocktail document', 'Hello! Want to trade?', 'I have 5 Pokemon at level 100', 'assist the Dickens', 'hell yeah damn',
  'Hitmonchan, Skuntank and Drapion', 'pass the assault vest',
];
for (const text of ordinary) {
  const {heard} = await say(text);
  check(heard.text === text, `"${text}" is left alone${heard.text === text ? '' : `: "${heard.text}"`}`);
}

// Private chat and message requests are filtered too.
{
  const {heard} = await say('shut up bitch', ben);
  check(heard.channel === 'direct' && heard.text === 'shut up *****', `private chat is masked: "${heard.text}"`);
  ana.live.send({type: 'request', to: ben.id, kind: 'message', text: 'fuck off'});
  const request = await ben.live.next('request', r => r.kind === 'message');
  check(request.text === '**** off', `a message request is masked: "${request.text}"`);
}

// Words added in the admin console: 4 letters or more inside other words too, shorter only on their own.
const before = (await call(null, 'GET', '/api/admin/chat/words')).body.words;
const saved = await call(null, 'PUT', '/api/admin/chat/words', {words: [...before, 'Phuk', 'zz', 'p h u k'], reason: 'chat filter test'});
check(saved.status === 200 && saved.body.words.includes('phuk') && saved.body.words.includes('zz') && saved.body.words.filter(w => w === 'phuk').length === 1,
  `added words are saved as the filter reads them (${JSON.stringify(saved.body?.words)})`);
check((await call(null, 'PUT', '/api/admin/chat/words', {words: ['x'], reason: 'too short'})).status === 400, 'a one-letter word is refused');
for (const [text, want] of [['phuuuking noob', '********* noob'], ['zz top', '** top'], ['pizza time', 'pizza time']]) {
  const {heard} = await say(text);
  check(heard.text === want, `added word: "${text}" is "${heard.text}"`);
}
const restored = await call(null, 'PUT', '/api/admin/chat/words', {words: before, reason: 'chat filter test done'});
check(restored.status === 200 && JSON.stringify(restored.body.words) === JSON.stringify([...before].sort()), 'the added words are put back');

// Reporting one message: the reporter must have seen it, and the admin console shows it with the report.
{
  const {from, heard} = await say('you are a f-u-k-k-i-n-g noob', null, ana);
  const reporter = ben;
  reporter.live.send({type: 'report', player: from.id, reason: 'Swearing or slurs', message: heard.id});
  const answer = await reporter.live.next('reported');
  check(answer.player === from.id, 'a touched message is reported');
  const reports = (await call(null, 'GET', '/api/admin/reports?state=open')).body;
  const report = reports.find(r => r.reporter.id === reporter.id && r.reported.id === from.id);
  check(report?.message?.id === heard.id && report.message.text === heard.text && report.message.channel === 'global' && report.reason === 'Swearing or slurs',
    `the admin console shows the reported message ("${report?.message?.text}")`);
  check(report?.chat.some(m => m.text === heard.text), 'with what they said recently');

  // A private message between two others isn't the reporter's to report; nor is someone else's message.
  const secret = await say('hello there', ben, ana);
  const outsider = cy;
  outsider.live.send({type: 'report', player: secret.from.id, reason: 'Spam', message: secret.heard.id});
  const refused = await outsider.live.next('error');
  check(refused.error === 'That message is gone.', `someone else's private message can't be reported (${refused.error})`);
  outsider.live.send({type: 'report', player: players[3].id, reason: 'Spam', message: heard.id});
  check((await outsider.live.next('error')).error === 'That message is gone.', "a message can't be pinned on another player");

  // Reporting a player without a message still works, and keeps no message.
  ben.live.send({type: 'report', player: cy.id, reason: 'Spam'});
  await ben.live.next('reported');
  const plain = (await call(null, 'GET', '/api/admin/reports?state=open')).body.find(r => r.reporter.id === ben.id && r.reported.id === cy.id);
  check(plain && plain.message === null, 'a player report without a message keeps none');
}

for (const p of players) p.live.close();
console.log(failures.length ? `${failures.length} checks failed` : 'all checks passed');
process.exit(failures.length ? 1 : 0);
