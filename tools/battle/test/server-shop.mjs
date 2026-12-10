// The hub's shops on a running PokeJourneys server started with --dev-signin (GameApi.cs, Wallet.cs, the catalog and
// weekly rotation in TrainerEconomy.cs): this week's stock, a rotating item out of its week, Premier Balls with ten
// balls, what the Poké Mart buys back, and the admin view. It writes a test wallet straight into the database, so point
// it at a test server only. Usage: node test/server-shop.mjs <server url> <its journeys.db> <its admin-key.txt>
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';

const [base = 'http://127.0.0.1:5280', file, keyFile] = process.argv.slice(2);
if (!file || !keyFile) { console.error('Usage: node test/server-shop.mjs <server url> <journeys.db> <admin-key.txt>'); process.exit(2); }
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
const request = () => `shop-test-${Date.now()}-${n++}`;
const wallet = async token => (await call(token, 'GET', '/api/wallet')).body;

const shopper = await signIn('Shop Tester');
const id = (await call(shopper, 'GET', '/api/me')).body.id;
const db = new DatabaseSync(file);
db.prepare('UPDATE players SET money = ?, wallet_imported = 1 WHERE id = ?').run(500000, id);
db.prepare('DELETE FROM bag WHERE player_id = ?').run(id);
db.prepare('INSERT INTO bag (player_id, item, count) VALUES (?, ?, ?)').run(id, 'mart:leftovers', 1);
db.prepare('INSERT INTO bag (player_id, item, count) VALUES (?, ?, ?)').run(id, 'mart:potion', 4);
// A sale running on this server would change the prices checked below.
const sale = db.prepare("SELECT COUNT(*) AS n FROM events WHERE enabled = 1 AND starts <= ? AND ends > ? AND details LIKE '%sale%'").get(new Date().toISOString(), new Date().toISOString()).n;
if (sale) console.log('note: an event is running; prices may include its sale');

const admin = (await call(null, 'GET', '/api/admin/shop', null, true)).body;
const row = key => admin.find(r => r.item === key);
check(admin.length > 400, `the shop has the whole catalog (${admin.length} rows)`);
check(row('mart:poke ball')?.counter === 'mart' && row('mart:poke ball')?.rotation == null && row('mart:poke ball')?.thisWeek === true, 'a Poké Ball is a Poké Mart staple');
check(row('mart:hp up')?.counter === 'chamber' && row('mart:hp up')?.price === 9800, 'HP Up is ¥9,800 at the Hyperbolic Time Chamber');
check(row('mart:everstone')?.counter === 'daycare', 'the Daycare sells the Everstone');
check(row('mart:max revive')?.counter === 'tent' && row('mart:max revive')?.rotation == null, 'Max Revive is a Mystery Gift Tent staple');
check(row('mart:pp up')?.counter === 'prizes' && row('mart:choice band')?.counter === 'prizes', 'PP Up and Choice Band are Battle Dome prizes instead');
check(row('mart:leftovers')?.counter === 'tent' && row('mart:leftovers')?.rotation === 'Held items', 'Leftovers rotate at the Tent');
check(row('tm:58')?.price === 28000 && row('tm:58')?.rotation === 'TMs, strong', `TM Ice Beam rotates in the strong tier at ¥28,000 (${row('tm:58')?.price})`);
check(row('tm:89')?.counter === 'prizes', 'TM Earthquake is a Battle Dome prize');
check(row('tm:182')?.price === 3000 && row('tm:182')?.rotation == null, 'TM Protect stays a ¥3,000 staple');

// Each rotation shows 3 of a group of 12 or more, else 2: the Tent's 12 groups and the TM Shop's 2 tiers.
const groups = {};
for (const r of admin.filter(r => r.rotation)) (groups[r.rotation] ??= []).push(r);
const sizes = Object.entries(groups).map(([name, rows]) => [name, rows.length, rows.filter(r => r.thisWeek).length]);
check(sizes.length === 14 && sizes.every(([, size, now]) => now === (size >= 12 ? 3 : 2)), `each of the 14 rotations has 2 or 3 in stock (${sizes.map(([g, s, w]) => `${g} ${w}/${s}`).join(', ')})`);

const onSale = (await call(shopper, 'GET', '/api/shop')).body;
const sold = new Set(onSale.map(r => r.item));
check(sold.has('mart:poke ball') && sold.has('mart:hp up') && sold.has('mart:max revive'), 'the game shop lists the staples');
check(!sold.has('mart:pp up') && !sold.has('tm:89'), 'but no Battle Dome prizes');
const inWeek = admin.filter(r => r.rotation && r.thisWeek).map(r => r.item);
const outWeek = admin.filter(r => r.rotation && !r.thisWeek).map(r => r.item);
check(inWeek.every(k => sold.has(k)) && outWeek.every(k => !sold.has(k)), `and only this week's rotating items (${inWeek.length} in, ${outWeek.length} out)`);

let answer = await call(shopper, 'POST', '/api/shop/buy', {item: outWeek[0], count: 1, requestId: request()});
check(answer.status === 409, `an item out of its week can't be bought (${outWeek[0]}: ${answer.body?.error})`);
const cheap = admin.filter(r => r.rotation && r.thisWeek && r.price < 50000)[0];
answer = await call(shopper, 'POST', '/api/shop/buy', {item: cheap.item, count: 1, requestId: request()});
check(answer.status === 200 && answer.body.wallet.items[cheap.item] >= 1, `one in its week can (${cheap.item}, ¥${cheap.price})`);

answer = await call(shopper, 'POST', '/api/shop/buy', {item: 'mart:poke ball', count: 25, requestId: request()});
let mine = await wallet(shopper);
check(answer.status === 200 && mine.items['mart:poke ball'] === 25 && mine.items['mart:premier ball'] === 2, `25 Poké Balls come with 2 Premier Balls (${mine.items['mart:premier ball']})`);
answer = await call(shopper, 'POST', '/api/shop/buy', {item: 'mart:great ball', count: 9, requestId: request()});
mine = await wallet(shopper);
check(answer.status === 200 && mine.items['mart:premier ball'] === 2, 'nine balls come with none');
answer = await call(shopper, 'POST', '/api/shop/buy', {item: 'mart:hp up', count: 10, requestId: request()});
mine = await wallet(shopper);
check(answer.status === 200 && mine.items['mart:premier ball'] === 2, 'ten of anything else come with none');

answer = await call(shopper, 'POST', '/api/shop/sell', {item: 'mart:potion', count: 2, requestId: request()});
check(answer.status === 200 && answer.body.wallet.items['mart:potion'] === 2, 'the Poké Mart buys Potions back');
answer = await call(shopper, 'POST', '/api/shop/sell', {item: 'mart:leftovers', count: 1, requestId: request()});
check(answer.status === 400, `but not Leftovers, which another counter sells (${answer.body?.error})`);
answer = await call(shopper, 'POST', '/api/shop/sell', {item: 'mart:hp up', count: 1, requestId: request()});
check(answer.status === 400, 'nor HP Up');

db.close();
console.log(failures.length ? `${failures.length} checks failed` : 'all checks passed');
process.exit(failures.length ? 1 : 0);
