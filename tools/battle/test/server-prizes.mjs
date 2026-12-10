// The Battle Dome's prize counter on a running PokeJourneys server started with --dev-signin (BattlePoints.cs): prizes
// for Battle Points only, never for money, the ledger, the most a player holds, and prizes at the Auction House. It
// sets a test player's Battle Points through the admin API and reads the ledger from the database, so point it at a
// test server only. Usage: node test/server-prizes.mjs <server url> <its journeys.db> <its admin-key.txt>
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';

const [base = 'http://127.0.0.1:5280', file, keyFile] = process.argv.slice(2);
if (!file || !keyFile) { console.error('Usage: node test/server-prizes.mjs <server url> <journeys.db> <admin-key.txt>'); process.exit(2); }
const adminKey = readFileSync(keyFile, 'utf8').trim();
const failures = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); };
const signIn = async name => (await (await fetch(base + '/api/auth/dev', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({name})})).json()).sessionToken;
const call = async (token, method, path, body, admin = false) => {
  const headers = {'Content-Type': 'application/json', ...(admin ? {'X-Admin-Key': adminKey} : {Authorization: 'Bearer ' + token})};
  const answer = await fetch(base + path, {method, headers, body: body && JSON.stringify(body)});
  const text = await answer.text();
  return {status: answer.status, body: text ? JSON.parse(text) : null};
};
let n = 0;
const request = () => `prize-test-${Date.now()}-${n++}`;

const trainer = await signIn('Prize Tester');
const id = (await call(trainer, 'GET', '/api/me')).body.id;
const db = new DatabaseSync(file);
db.prepare('UPDATE players SET money = ?, wallet_imported = 1 WHERE id = ?').run(500000, id);
db.prepare('DELETE FROM bag WHERE player_id = ?').run(id);
db.prepare("DELETE FROM auction WHERE seller_id = ? AND state = 'open'").run(id);
const points = async () => (await call(trainer, 'GET', '/api/me')).body.battlePoints;
const setPoints = value => call(null, 'PATCH', `/api/admin/players/${id}`, {battlePoints: value, reason: 'prize counter test'}, true);

// The catalog: the strongest items and TMs are prizes, priced in Battle Points.
const admin = (await call(null, 'GET', '/api/admin/shop', null, true)).body;
const row = key => admin.find(r => r.item === key);
check(row('mart:choice band')?.counter === 'prizes' && row('mart:choice band')?.currency === 'bp' && row('mart:choice band')?.price === 48,
  `Choice Band is a 48 BP prize (${row('mart:choice band')?.counter}, ${row('mart:choice band')?.price})`);
check(row('mart:pp up')?.counter === 'prizes' && row('mart:focus sash')?.counter === 'prizes' && row('tm:89')?.counter === 'prizes' && row('tm:89')?.price === 16,
  'PP Up, Focus Sash and TM Earthquake are prizes too');
check(row('mart:leftovers')?.currency === 'yen' && row('tm:182')?.counter === 'tm', 'Leftovers and TM Protect stay in the money shops');

// The money shop doesn't list or sell them.
const onSale = (await call(trainer, 'GET', '/api/shop')).body;
check(!onSale.some(r => ['mart:choice band', 'mart:pp up', 'tm:89'].includes(r.item)), 'the money shop lists no prizes');
let answer = await call(trainer, 'POST', '/api/shop/buy', {item: 'mart:choice band', count: 1, requestId: request()});
check(answer.status === 400, `money can't buy a prize (${answer.body?.error})`);

// Battle Points from the admin console, with a ledger row; never past 9,999.
answer = await setPoints(60);
check(answer.status === 200 && await points() === 60, `an admin can set Battle Points (${answer.status} ${answer.body?.error ?? ''})`);
const adminRow = db.prepare("SELECT * FROM ledger WHERE player_id = ? AND kind = 'admin' ORDER BY id DESC LIMIT 1").get(id);
check(adminRow?.bp_after === 60, `the ledger records it (${adminRow?.bp_change}, after ${adminRow?.bp_after})`);
answer = await setPoints(10000);
check(answer.status === 400 && await points() === 60, `but not past 9,999 (${answer.status})`);

// The counter.
let counter = (await call(trainer, 'GET', '/api/prizes')).body;
const prize = key => counter.prizes.find(p => p.item === key);
check(counter.battlePoints === 60 && prize('mart:choice band')?.price === 48 && prize('mart:choice band')?.name === 'Choice Band' && prize('tm:89')?.price === 16,
  `the counter lists the prizes and this player's BP (${counter.prizes.length} prizes, ${counter.battlePoints} BP)`);
check(!counter.prizes.some(p => p.item === 'mart:leftovers'), 'and nothing from the money shops');
answer = await call(trainer, 'POST', '/api/prizes/buy', {item: 'mart:choice band', count: 2, requestId: request()});
check(answer.status === 400 && await points() === 60, `two Choice Bands need 96 BP (${answer.body?.error})`);
const requestId = request();
answer = await call(trainer, 'POST', '/api/prizes/buy', {item: 'mart:choice band', count: 1, requestId});
check(answer.status === 200 && answer.body.battlePoints === 12 && answer.body.wallet.items['mart:choice band'] === 1 && answer.body.wallet.battlePoints === 12,
  `one costs 48 BP and goes into the shared bag (${answer.status} ${answer.body?.battlePoints ?? answer.body?.error})`);
answer = await call(trainer, 'POST', '/api/prizes/buy', {item: 'mart:choice band', count: 1, requestId});
check(answer.status === 200 && await points() === 12 && (await call(trainer, 'GET', '/api/wallet')).body.items['mart:choice band'] === 1,
  'sending the same trade again changes nothing');
check((await call(trainer, 'GET', '/api/wallet')).body.money === 500000, 'and no money was spent');
answer = await call(trainer, 'POST', '/api/prizes/buy', {item: 'mart:pp up', count: 3, requestId: request()});
check(answer.status === 200 && answer.body.battlePoints === 0 && answer.body.count === 3, `three PP Ups for the last 12 BP (${answer.body?.battlePoints})`);
answer = await call(trainer, 'POST', '/api/prizes/buy', {item: 'mart:leftovers', count: 1, requestId: request()});
check(answer.status === 404, `Leftovers aren't a prize (${answer.status})`);
const bought = db.prepare("SELECT * FROM ledger WHERE player_id = ? AND kind = 'buy' AND item = 'mart:choice band' AND request_id = ?").all(id, requestId);
check(bought.length === 1 && bought[0].bp_change === -48 && bought[0].money_change === 0 && bought[0].source === 'prize counter',
  `the ledger has one trade of 48 BP (${bought.map(r => r.bp_change).join(', ')})`);

// A prize can't go back to the Poké Mart, but it can be sold at the Auction House, priced against the market.
answer = await call(trainer, 'POST', '/api/shop/sell', {item: 'mart:choice band', count: 1, requestId: request()});
check(answer.status === 400, `the Poké Mart doesn't buy prizes (${answer.body?.error})`);
const mine = (await call(trainer, 'POST', '/api/auction/mine', {})).body;
const listed = mine.bag?.find(b => b.item === 'mart:choice band');
check(listed && listed.basis !== 'shop' && listed.guide > 1000, `the Auction House can sell one, priced against the market (${listed?.basis} ¥${listed?.guide})`);
check(mine.rules?.shopPrices?.['mart:choice band'] === 0, 'the auction has no yen shop price for a prize');

// Admin edits the price: the counter follows. Disabled, it's gone.
await call(null, 'PUT', '/api/admin/shop/mart:pp%20up', {price: 5, stock: null, enabled: true, reason: 'prize counter test'}, true);
counter = (await call(trainer, 'GET', '/api/prizes')).body;
check(prize('mart:pp up')?.price === 5, `the counter uses the admin's price (${prize('mart:pp up')?.price})`);
await call(null, 'PUT', '/api/admin/shop/mart:pp%20up', {price: 4, stock: null, enabled: false, reason: 'prize counter test'}, true);
counter = (await call(trainer, 'GET', '/api/prizes')).body;
check(!prize('mart:pp up'), 'a disabled prize is off the counter');
await call(null, 'PUT', '/api/admin/shop/mart:pp%20up', {price: 4, stock: null, enabled: true, reason: 'prize counter test'}, true);

db.close();
console.log(failures.length ? `${failures.length} checks failed` : 'all checks passed');
process.exit(failures.length ? 1 : 0);
