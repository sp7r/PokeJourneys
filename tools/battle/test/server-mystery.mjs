// The Mystery Gift Tent's mystery Poké Ball (Mystery.cs) on a running PokeJourneys server started with --dev-signin: a
// random non-legendary Pokémon into the Vault, one free a day and more for ¥10,000, at most five a day. It sets test players' money in the
// server's database, so point it at a test server only.
// Usage: node test/server-mystery.mjs <server url> <its journeys.db>
import {DatabaseSync} from 'node:sqlite';

const [base = 'http://127.0.0.1:5280', file] = process.argv.slice(2);
if (!file) { console.error('Usage: node test/server-mystery.mjs <server url> <journeys.db>'); process.exit(2); }
const failures = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); };
const signIn = async name => (await (await fetch(base + '/api/auth/dev', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({name})})).json()).sessionToken;
const call = async (token, method, path, body) => {
  const answer = await fetch(base + path, {method, headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'}, body: body && JSON.stringify(body)});
  const text = await answer.text();
  return {status: answer.status, body: text ? JSON.parse(text) : null};
};
let n = 0;
const request = () => `mystery-${Date.now()}-${n++}`;
const tag = Date.now().toString(36).slice(-5);
const db = new DatabaseSync(file);
const player = async (name, money) => {
  const token = await signIn(`${name} ${tag}`);
  const id = (await call(token, 'GET', '/api/me')).body.id;
  db.prepare('UPDATE players SET money = ? WHERE id = ?').run(money, id);
  return {token, id};
};

const buyer = await player('Mystery Buyer', 60000);
let answer = await call(buyer.token, 'GET', '/api/mystery');
check(answer.status === 200 && answer.body.price === 10000 && answer.body.perDay === 5 && answer.body.today === 0, `the Tent sells them at ¥10,000, five a day (${JSON.stringify(answer.body)})`);

// Today's free one.
check(answer.body.gift === true, "today's free ball is waiting");
const giftId = request();
answer = await call(buyer.token, 'POST', '/api/mystery/gift', {requestId: giftId});
const gift = answer.body;
console.log(`  today's gift: a level ${gift?.level} ${gift?.name}${gift?.shiny ? ' (shiny!)' : ''}`);
check(answer.status === 200 && gift.money === 60000 && gift.gift === false && gift.today === 0
  && (await call(buyer.token, 'GET', '/api/me')).body.vault.some(p => p.id === gift.vaultId && p.state === 'stored'),
  `it goes into the Vault free, and isn't one of the five bought (${answer.status} ${answer.body?.error ?? ''})`);
answer = await call(buyer.token, 'POST', '/api/mystery/gift', {requestId: giftId});
check(answer.status === 200 && answer.body.vaultId === gift.vaultId, 'sending the same collection again changes nothing');
answer = await call(buyer.token, 'POST', '/api/mystery/gift', {requestId: request()});
check(answer.status === 409 && (await call(buyer.token, 'GET', '/api/mystery')).body.gift === false, `one gift a day (${answer.body?.error})`);
const giftRow = db.prepare("SELECT * FROM ledger WHERE player_id = ? AND source LIKE 'mystery gift:%'").all(buyer.id);
check(giftRow.length === 1 && giftRow[0].money_change === 0 && giftRow[0].source === `mystery gift: ${gift.name}`, `the ledger has it, free (${giftRow[0]?.source})`);

const first = request();
answer = await call(buyer.token, 'POST', '/api/mystery/buy', {requestId: first});
const got = answer.body;
console.log(`  out came: a level ${got?.level} ${got?.name}${got?.shiny ? ' (shiny!)' : ''}`);
let vault = (await call(buyer.token, 'GET', '/api/me')).body.vault;
check(answer.status === 200 && got.money === 50000 && got.today === 1 && vault.some(p => p.id === got.vaultId && p.state === 'stored'),
  `a ball puts a Pokémon in the Vault for ¥10,000 (${answer.status} ${answer.body?.error ?? ''})`);
const ledger = db.prepare("SELECT * FROM ledger WHERE player_id = ? AND source LIKE 'mystery poke ball:%'").all(buyer.id);
check(ledger.length === 1 && ledger[0].money_change === -10000 && ledger[0].source === `mystery poke ball: ${got.name}`, `the ledger names it (${ledger[0]?.source})`);
answer = await call(buyer.token, 'POST', '/api/mystery/buy', {requestId: first});
check(answer.status === 200 && answer.body.vaultId === got.vaultId && (await call(buyer.token, 'GET', '/api/me')).body.money === 50000, 'sending the same purchase again changes nothing');
const names = [got.name];
for (let i = 0; i < 4; i++) names.push((await call(buyer.token, 'POST', '/api/mystery/buy', {requestId: request()})).body?.name);
answer = await call(buyer.token, 'POST', '/api/mystery/buy', {requestId: request()});
check(answer.status === 409 && (await call(buyer.token, 'GET', '/api/mystery')).body.today === 5, `five a day (${answer.body?.error}); today: ${names.join(', ')}`);
const poor = await player('Mystery Window Shopper', 9000);
answer = await call(poor.token, 'POST', '/api/mystery/buy', {requestId: request()});
check(answer.status === 400 && (await call(poor.token, 'GET', '/api/me')).body.vault.length === 0, `not without ¥10,000 (${answer.body?.error})`);

db.close();
console.log(failures.length ? `${failures.length} checks failed` : 'all checks passed');
process.exit(failures.length ? 1 : 0);
