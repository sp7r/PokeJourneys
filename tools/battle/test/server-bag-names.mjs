// Items an older game spells differently (TwistedSpoon, Parlyz Heal, Gen 2's Berry) through a running PokeJourneys
// server started with --dev-signin: every way a phone sends an item key takes the newest spelling (Wallet.Canonical), so
// an older app can't bring a renamed item back as a second bag entry. It marks a test player's wallet as brought to the
// server straight in the database, so point it at a test server only.
// Usage: node test/server-bag-names.mjs <server url> <its journeys.db>
import {DatabaseSync} from 'node:sqlite';

const [base = 'http://127.0.0.1:5280', file] = process.argv.slice(2);
if (!file) { console.error('Usage: node test/server-bag-names.mjs <server url> <journeys.db>'); process.exit(2); }
const failures = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); };
const signIn = async name => (await (await fetch(base + '/api/auth/dev', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({name})})).json()).sessionToken;
const call = async (token, method, path, body) => {
  const answer = await fetch(base + path, {method, headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'}, body: body && JSON.stringify(body)});
  const text = await answer.text();
  return {status: answer.status, body: text ? JSON.parse(text) : null};
};
let n = 0;
const request = () => `bag-names-${Date.now()}-${n++}`;
const old = items => Object.keys(items).filter(key => ['mart:twistedspoon', 'mart:berry', 'mart:parlyz heal', 'mart:up-grade'].includes(key));

const trainer = await signIn('Bag Names Tester');
const id = (await call(trainer, 'GET', '/api/me')).body.id;
const db = new DatabaseSync(file);
db.prepare('UPDATE players SET money = ?, wallet_imported = 1 WHERE id = ?').run(100000, id);
db.prepare('DELETE FROM bag WHERE player_id = ?').run(id);
db.prepare("DELETE FROM auction WHERE seller_id = ? AND state = 'open'").run(id);
db.close();

let answer = await call(trainer, 'POST', '/api/wallet/report', {source: 'fr-test', money: 0,
  items: {'mart:twistedspoon': 2, 'mart:twisted spoon': 1, 'mart:berry': 3, 'mart:up-grade': 1}, requestId: request()});
let items = answer.body?.items ?? {};
check(answer.status === 200 && items['mart:twisted spoon'] === 3 && items['mart:oran berry'] === 3 && items['mart:upgrade'] === 1 && old(items).length === 0,
  `a report's old spellings join the newest (${JSON.stringify(items)})`);

answer = await call(trainer, 'POST', '/api/shop/buy', {item: 'mart:parlyz heal', count: 2, requestId: request()});
check(answer.status === 200 && answer.body.wallet.items['mart:paralyze heal'] === 2 && !answer.body.wallet.items['mart:parlyz heal'], `buying "Parlyz Heal" buys Paralyze Heal (${answer.status} ${answer.body?.error ?? ''})`);
answer = await call(trainer, 'POST', '/api/shop/sell', {item: 'mart:parlyz heal', count: 1, requestId: request()});
check(answer.status === 200 && answer.body.wallet.items['mart:paralyze heal'] === 1, `and selling it sells the same item (${answer.status} ${answer.body?.error ?? ''})`);
answer = await call(trainer, 'POST', '/api/bag/take', {item: 'mart:berry', count: 1, journey: 'c-test', requestId: request()});
check(answer.status === 200 && (await call(trainer, 'GET', '/api/wallet')).body.items['mart:oran berry'] === 2, `taking a "Berry" for Crystal takes an Oran Berry (${answer.status} ${answer.body?.error ?? ''})`);

answer = await call(trainer, 'POST', '/api/auction/list', {item: 'mart:twistedspoon', count: 1, price: 5000, requestId: request()});
check(answer.status === 200 && answer.body.listing?.item === 'mart:twisted spoon', `a listing under the old spelling is the newest one (${answer.body?.listing?.item ?? answer.body?.error})`);
const listing = answer.body?.listing?.id;
answer = await call(trainer, 'GET', '/api/auction?item=' + encodeURIComponent('mart:twistedspoon'));
check(answer.status === 200 && answer.body.listings.some(l => l.id === listing), 'and searching the old spelling finds it');
if (listing) await call(trainer, 'POST', `/api/auction/${listing}/cancel`, {requestId: request()});
items = (await call(trainer, 'GET', '/api/wallet')).body.items;
check(old(items).length === 0 && items['mart:twisted spoon'] === 3, `the bag holds one entry per item (${JSON.stringify(items)})`);

console.log(failures.length ? `${failures.length} checks failed` : 'all checks passed');
process.exit(failures.length ? 1 : 0);
