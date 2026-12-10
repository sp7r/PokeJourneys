// The Auction House (server Auction.cs) through a running PokeJourneys server started with --dev-signin: listing with
// its fee, the price cap and listing limit, buying, cancelling, news for the seller, running out of time, an admin's
// removal and retries. It writes test wallets and an expired listing straight into the database, so point it at a
// test server only. Usage: node test/server-auction.mjs <server url> <its journeys.db> <its admin-key.txt>
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';

const [base = 'http://127.0.0.1:5280', file, keyFile] = process.argv.slice(2);
if (!file || !keyFile) { console.error('Usage: node test/server-auction.mjs <server url> <journeys.db> <admin-key.txt>'); process.exit(2); }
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
const request = () => `auction-test-${Date.now()}-${n++}`;
const wallet = async token => (await call(token, 'GET', '/api/wallet')).body;
const ball = 'mart:ultra ball';

const [seller, buyer, poor] = [await signIn('Auction Seller'), await signIn('Auction Buyer'), await signIn('Auction Poor')];
const ids = {};
for (const [name, token] of [['seller', seller], ['buyer', buyer], ['poor', poor]]) ids[name] = (await call(token, 'GET', '/api/me')).body.id;
// Test wallets, straight into the database: the seller has 20 Ultra Balls.
const db = new DatabaseSync(file);
const fund = (id, money, items = {}) => {
  db.prepare('UPDATE players SET money = ?, wallet_imported = 1 WHERE id = ?').run(money, id);
  db.prepare('DELETE FROM bag WHERE player_id = ?').run(id);
  for (const [item, count] of Object.entries(items)) db.prepare('INSERT INTO bag (player_id, item, count) VALUES (?, ?, ?)').run(id, item, count);
};
db.prepare("UPDATE auction SET state = 'cancelled' WHERE state = 'open' AND seller_id IN (?, ?, ?)").run(ids.seller, ids.buyer, ids.poor);
// Earlier runs' news (a bot may have bought a test listing since) would count as new here.
db.prepare('UPDATE auction SET seller_seen = 1 WHERE seller_id IN (?, ?, ?)').run(ids.seller, ids.buyer, ids.poor);
fund(ids.seller, 10000, {[ball]: 20, 'costume:red-cap': 1});
fund(ids.buyer, 20000);
fund(ids.poor, 10, {[ball]: 1});

let answer = await call(seller, 'GET', '/api/auction/items');
check(answer.status === 200 && answer.body.rules.maxPrice === 999999 && answer.body.rules.feePercent === 5 && answer.body.rules.minFee === 50,
  `the rules come with the item list (${JSON.stringify(answer.body.rules && {...answer.body.rules, shopPrices: undefined})})`);
check(answer.body.rules.shopPrices[ball] > 0, 'with the shop price to suggest prices from');

answer = await call(seller, 'POST', '/api/auction/list', {item: ball, count: 5, price: 1000000, requestId: request()});
check(answer.status === 400, `a price over ¥999,999 is refused (${answer.body?.error})`);
answer = await call(seller, 'POST', '/api/auction/list', {item: ball, count: 5, price: 0, requestId: request()});
check(answer.status === 400, 'a price of nothing is refused');
answer = await call(seller, 'POST', '/api/auction/list', {item: ball, count: 21, price: 5000, requestId: request()});
check(answer.status === 400, `more than the bag holds is refused (${answer.body?.error})`);
answer = await call(seller, 'POST', '/api/auction/list', {item: 'costume:red-cap', count: 1, price: 5000, requestId: request()});
check(answer.status === 400, `a costume can't be listed (${answer.body?.error})`);
answer = await call(poor, 'POST', '/api/auction/list', {item: ball, count: 1, price: 500, requestId: request()});
check(answer.status === 400 && /fee/.test(answer.body?.error || ''), `a fee the seller can't pay is refused (${answer.body?.error})`);

const listId = request();
answer = await call(seller, 'POST', '/api/auction/list', {item: ball, count: 5, price: 5000, requestId: listId});
check(answer.status === 200 && answer.body.fee === 250, `listing 5 for ¥5,000 costs a ¥250 fee (${answer.body?.fee})`);
const big = answer.body.listing;
let mine = await wallet(seller);
check(mine.money === 9750 && mine.items[ball] === 15, `the fee is paid and the items leave the bag (¥${mine.money}, ${mine.items[ball]} left)`);
answer = await call(seller, 'POST', '/api/auction/list', {item: ball, count: 5, price: 5000, requestId: listId});
check(answer.status === 200 && answer.body.listing.id === big.id && (await wallet(seller)).money === 9750, 'a retry with the same requestId lists nothing new');

// Up to 10 open listings: nine more of one ball each at ¥100 (fee ¥50 each), then the eleventh is refused.
for (let i = 0; i < 9; i++) await call(seller, 'POST', '/api/auction/list', {item: ball, count: 1, price: 100, requestId: request()});
answer = await call(seller, 'POST', '/api/auction/list', {item: ball, count: 1, price: 100, requestId: request()});
check(answer.status === 400 && /10 listings/.test(answer.body?.error || ''), `the 11th listing is refused (${answer.body?.error})`);
mine = await wallet(seller);
check(mine.money === 9750 - 9 * 50 && mine.items[ball] === 6, `each listing paid the ¥50 minimum fee (¥${mine.money})`);

answer = await call(buyer, 'GET', `/api/auction?item=${encodeURIComponent(ball)}`);
check(answer.status === 200 && answer.body.total === 10 && answer.body.listings[0].each === 100 && answer.body.listings.at(-1).id === big.id,
  `the listings come cheapest for one first (${answer.body?.listings?.map(l => l.each).join(', ')})`);
answer = await call(buyer, 'GET', '/api/auction/items');
const row = answer.body.items.find(item => item.item === ball);
check(row && row.listings === 10 && row.count === 14 && row.lowest === 100 && row.name === 'Ultra Ball', `the item list sums them up (${JSON.stringify(row)})`);

answer = await call(seller, 'POST', `/api/auction/${big.id}/buy`, {requestId: request()});
check(answer.status === 400, `a seller can't buy their own listing (${answer.body?.error})`);
answer = await call(poor, 'POST', `/api/auction/${big.id}/buy`, {requestId: request()});
check(answer.status === 400 && /enough/.test(answer.body?.error || ''), `a buyer without the money is refused (${answer.body?.error})`);
const buyId = request();
answer = await call(buyer, 'POST', `/api/auction/${big.id}/buy`, {requestId: buyId});
check(answer.status === 200 && answer.body.listing.state === 'sold', 'buying works');
const bought = await wallet(buyer);
check(bought.money === 15000 && bought.items[ball] === 5, `the buyer paid ¥5,000 and has the balls (¥${bought.money}, ${bought.items[ball]})`);
check((await wallet(seller)).money === 9300 + 5000, 'the seller got the whole price');
answer = await call(buyer, 'POST', `/api/auction/${big.id}/buy`, {requestId: buyId});
check(answer.status === 200 && (await wallet(buyer)).money === 15000, 'a retry of the purchase charges nothing more');
answer = await call(buyer, 'POST', `/api/auction/${big.id}/buy`, {requestId: request()});
check(answer.status === 409, 'a sold listing can\'t be bought again');

answer = await call(seller, 'POST', '/api/auction/mine', {});
check(answer.status === 200 && answer.body.news.length === 1 && answer.body.news[0].buyer?.name === 'Auction Buyer',
  `the seller hears about the sale (${answer.body?.news?.map(l => l.state)})`);
answer = await call(seller, 'POST', '/api/auction/mine', {});
check(answer.body.news.length === 0 && answer.body.listings.filter(l => l.state === 'open').length === 9, 'only once; 9 listings are still open');

const [first, second, third] = answer.body.listings.filter(l => l.state === 'open');
answer = await call(buyer, 'POST', `/api/auction/${first.id}/cancel`, {requestId: request()});
check(answer.status === 403, 'only the seller can cancel');
answer = await call(seller, 'POST', `/api/auction/${first.id}/cancel`, {requestId: request()});
mine = await wallet(seller);
check(answer.status === 200 && mine.items[ball] === 7 && mine.money === 14300, `cancelling returns the item and keeps the fee (${mine.items[ball]}, ¥${mine.money})`);

// Seven days pass for one listing.
db.prepare('UPDATE auction SET expires = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), second.id);
answer = await call(buyer, 'GET', `/api/auction?item=${encodeURIComponent(ball)}`);
check(!answer.body.listings.some(l => l.id === second.id), 'an expired listing is gone from the list');
mine = await wallet(seller);
check(mine.items[ball] === 8, 'and its item is back with the seller');
answer = await call(seller, 'POST', '/api/auction/mine', {});
check(answer.body.news.some(l => l.id === second.id && l.state === 'expired'), 'who hears that it ran out of time');

answer = await call(null, 'GET', '/api/admin/auction', null, true);
check(answer.status === 200 && answer.body.some(l => l.id === third.id), 'the admin console lists open listings');
answer = await call(null, 'POST', `/api/admin/auction/${third.id}/remove`, {reason: 'Test removal'}, true);
check(answer.status === 200 && answer.body.after.state === 'removed' && answer.body.auditId > 0, 'an admin can remove one, with an audit row');
check((await wallet(seller)).items[ball] === 9, 'its item goes back to the seller');

// Anything else a bag holds can be listed too, named as the games name it, with a starting price to suggest around
// (a Nugget: no counter sells one, whatever the week's rotation).
fund(ids.seller, 50000, {[ball]: 9, 'mart:nugget': 2, 'costume:red-cap': 1});
answer = await call(seller, 'POST', '/api/auction/mine', {});
const inBag = key => (answer.body?.bag || []).find(row => row.item === key);
check(inBag(ball)?.basis === 'shop' && inBag(ball)?.guide > 0, `a shop item suggests prices around the shop's (${JSON.stringify(inBag(ball))})`);
check(inBag('mart:nugget')?.name === 'Nugget' && ['guide', 'market'].includes(inBag('mart:nugget')?.basis) && inBag('mart:nugget')?.guide > 0,
  `an item the shop doesn't sell is offered, named, with a price to start from (${JSON.stringify(inBag('mart:nugget'))})`);
check(!inBag('costume:red-cap'), "a costume isn't offered");
answer = await call(seller, 'POST', '/api/auction/list', {item: 'mart:nugget', count: 1, price: 6000, requestId: request()});
check(answer.status === 200 && answer.body.listing?.name === 'Nugget' && answer.body.listing?.guide === 5000 && answer.body.fee === 300,
  `and it lists like any other (${answer.body?.error ?? JSON.stringify(answer.body?.listing)})`);
answer = await call(seller, 'POST', '/api/auction/list', {item: 'mart:not a real item', count: 1, price: 500, requestId: request()});
check(answer.status === 400, `but not what the bag doesn't hold (${answer.body?.error})`);

const ledger = db.prepare("SELECT COUNT(*) AS n FROM ledger WHERE kind = 'auction' AND player_id = ?").get(ids.seller).n;
check(ledger > 20, `every change is in the ledger (${ledger} rows)`);
db.close();
console.log(failures.length ? `${failures.length} checks failed` : 'all checks passed');
process.exit(failures.length ? 1 : 0);
