// Plays raid battles the server runs (Raids.cs with ServerBattles.cs) through a running PokeJourneys server started
// with --dev-signin: a win's reward, the ball it earns until the boss is caught, the boss in the Vault, Raid Crystals
// after that and what a crystal does, and the daily limit. It adds a test raid (a weak boss, so wins come quickly)
// straight into the server's database and changes its catch chance there, so point it at a test server only.
// Usage: node test/server-raid.mjs <server url> <its journeys.db>; exits 1 if any check fails.
import {DatabaseSync} from 'node:sqlite';

const [base = 'http://127.0.0.1:5280', file] = process.argv.slice(2);
if (!file) { console.error('Usage: node test/server-raid.mjs <server url> <journeys.db>'); process.exit(2); }
const failures = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); };
const signIn = async name => (await (await fetch(base + '/api/auth/dev', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({name})})).json()).sessionToken;
const call = async (token, method, path, body) => {
  const answer = await fetch(base + path, {method, headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'}, body: body && JSON.stringify(body)});
  const text = await answer.text();
  return {status: answer.status, body: text ? JSON.parse(text) : null};
};
const pick = state => {
  const slot = state.slots[0];
  if (slot.forceSwitch) return `switch ${state.player.team.find(mon => !mon.fainted && !mon.active).slot}`;
  return slot.moves.find(move => !move.modifier && !move.disabled)?.choice || 'default';
};
let n = 0;
const request = () => `raid-test-${Date.now()}-${n++}`;

const db = new DatabaseSync(file);
const now = Date.now();
const details = chance => JSON.stringify({level: 5, hpMultiplier: 1, battlesPerDay: 8, reward: {money: 100, items: {}}, catch: true, catchChance: chance});
const raidId = db.prepare(`INSERT INTO events (kind, name, species, starts, ends, enabled, details) VALUES ('raid', 'Raid test', 'Pikachu', ?, ?, 1, ?)`).run(
  new Date(now - 3600e3).toISOString(), new Date(now + 3 * 86400e3).toISOString(), details(100)).lastInsertRowid;
const setChance = chance => db.prepare('UPDATE events SET details = ? WHERE id = ?').run(details(chance), raidId);

const tag = Date.now().toString(36).slice(-5);
const red = await signIn(`Raid Tester ${tag}`);
const outsider = await signIn(`Raid Watcher ${tag}`);
const me = async token => (await call(token, 'GET', '/api/me')).body;
const status = async token => (await call(token, 'GET', '/api/raids')).body.raid;
const path = `/api/raids/${raidId}`;

/** One raid battle played to its end: the last answer. */
async function battle(token) {
  const answer = await call(token, 'POST', `${path}/battle`);
  if (answer.status !== 200) return answer;
  let reply = answer.body;
  while (!reply.result) {
    const next = await call(token, 'POST', `/api/dome/${reply.battle ?? answer.body.battle}/choice`, {choice: pick(reply.state), sequence: reply.state.sequence});
    if (next.status !== 200) return next;
    reply = {...next.body, battle: answer.body.battle};
  }
  return {status: 200, body: reply};
}
/** Battles until one is won (the boss is weak, so the first almost always is). */
async function win(token) {
  for (let i = 0; i < 3; i++) {
    const answer = await battle(token);
    if (answer.status !== 200 || answer.body.result?.outcome === 'won') return answer;
  }
  return {status: 0, body: null};
}

let raid = await status(red);
check(raid?.species === 'Pikachu' && raid.catch === true && raid.catchChance === 100, `the test raid is running (${raid?.name})`);
check(!raid.me.canCatch && !raid.me.caught && raid.me.crystals === 0 && raid.reward.battlePoints >= 3, 'nothing to catch before a win, and a win pays 3 BP or more');
let answer = await call(red, 'POST', `${path}/catch`, {requestId: request()});
check(answer.status === 409, `no ball before a win (${answer.body?.error})`);

// A battle the server runs, and its win.
answer = await call(red, 'POST', `${path}/battle`);
check(answer.status === 200 && !JSON.stringify(answer.body).includes('"seed"') && answer.body.damage === 0, 'a raid battle starts, untouched and without its seed');
check((await call(outsider, 'POST', `/api/dome/${answer.body.battle}/choice`, {choice: 'move 1', sequence: answer.body.state.sequence})).status === 403,
  "another player can't play it");
await call(red, 'POST', `/api/dome/${answer.body.battle}/forfeit`);
const pointsBefore = (await me(red)).battlePoints;
const moneyBefore = (await me(red)).money;
answer = await win(red);
let result = answer.body?.result;
check(result?.outcome === 'won' && result.details?.dealt === 100, `a win (${result?.outcome}, ${result?.details?.dealt}% dealt)`);
check(result?.details?.rewarded?.battlePoints >= 3 && (await me(red)).battlePoints - pointsBefore === result.details.rewarded.battlePoints
  && (await me(red)).money - moneyBefore === 100, `pays its reward (${result?.details?.rewarded?.battlePoints} BP, ¥100)`);
check(result?.details?.canCatch === true && result.details.raid.me.canCatch === true, 'and earns a ball');
answer = await call(red, 'POST', `${path}/result`, {won: true});
check(answer.status === 404 || answer.status === 405, `the phone can't report its own result (${answer.status})`);

// The catch: into the Vault, once.
const vaultBefore = (await me(red)).vault.length;
const catchId = request();
answer = await call(red, 'POST', `${path}/catch`, {requestId: catchId});
const vault = (await me(red)).vault;
check(answer.status === 200 && answer.body.caught === true && vault.length === vaultBefore + 1 && vault.some(p => p.species.toLowerCase() === 'pikachu' && p.state === 'stored'),
  `a caught boss goes into the Vault (${answer.status} ${answer.body?.error ?? ''})`);
answer = await call(red, 'POST', `${path}/catch`, {requestId: catchId});
check(answer.status === 200 && answer.body.caught === true && (await me(red)).vault.length === vaultBefore + 1, 'sending the same throw again changes nothing');
answer = await call(red, 'POST', `${path}/catch`, {requestId: request()});
check(answer.status === 409, `it can't be caught twice (${answer.body?.error})`);
raid = await status(red);
check(raid.me.caught && !raid.me.canCatch && raid.me.boss?.ivs?.length === 6, `the captain shows the caught boss's IVs (${raid.me.boss?.ivs})`);

// Raid Crystals: one a win now; each raises an IV.
answer = await call(red, 'POST', `${path}/boost`, {stat: 0, requestId: request()});
check(answer.status === 409, `no crystal yet (${answer.body?.error})`);
answer = await win(red);
check(answer.body?.result?.details?.rewarded?.crystal === true && answer.body.result.details.canCatch === false, 'a win after the catch earns a Raid Crystal instead of a ball');
raid = await status(red);
check(raid.me.crystals === 1, `one crystal (${raid.me.crystals})`);
const ivs = raid.me.boss.ivs;
const stat = ivs.indexOf(Math.min(...ivs));
const oldVault = raid.me.boss.vaultId;
answer = await call(red, 'POST', `${path}/boost`, {stat, requestId: request()});
check(answer.status === 200 && answer.body.value > ivs[stat] && answer.body.ivs.every((v, i) => v >= ivs[i]),
  `a crystal raises the lowest IV and lowers none (${ivs} -> ${answer.body?.ivs ?? answer.body?.error})`);
const rows = db.prepare('SELECT id, state FROM vault WHERE id = ? OR id = ?').all(oldVault, answer.body?.raid?.me?.boss?.vaultId ?? -1);
check(answer.body?.raid?.me?.crystals === 0 && rows.find(r => r.id === oldVault)?.state === 'withdrawn' && rows.some(r => r.id !== oldVault && r.state === 'stored'),
  'the raised boss replaces the old one in the Vault');
answer = await call(red, 'POST', `${path}/boost`, {stat, requestId: request()});
check(answer.status === 409, `the crystal is spent (${answer.body?.error})`);

// A forfeit pays nothing.
answer = await call(red, 'POST', `${path}/battle`);
answer = await call(red, 'POST', `/api/dome/${answer.body.battle}/forfeit`);
check(answer.body.result?.outcome === 'forfeit' && !answer.body.result.details?.rewarded && (await status(red)).me.crystals === 0, 'a forfeit pays nothing');

// A ball that misses: another win for another try.
const blue = await signIn(`Raid Misser ${tag}`);
setChance(0);
answer = await win(blue);
check(answer.body?.result?.details?.canCatch === true, 'another trainer wins a ball');
answer = await call(blue, 'POST', `${path}/catch`, {requestId: request()});
raid = await status(blue);
check(answer.status === 200 && answer.body.caught === false && !raid.me.caught && !raid.me.canCatch, `a miss uses the ball (${JSON.stringify({caught: answer.body?.caught})})`);
answer = await call(blue, 'POST', `${path}/catch`, {requestId: request()});
check(answer.status === 409, 'and the next try needs another win');
setChance(100);

// Today's limit.
let left = (await status(red)).me.battlesLeftToday;
for (; left > 0; left--) {
  answer = await call(red, 'POST', `${path}/battle`);
  if (answer.status !== 200) break;
  await call(red, 'POST', `/api/dome/${answer.body.battle}/forfeit`);
}
answer = await call(red, 'POST', `${path}/battle`);
check(left === 0 && answer.status === 429, `the daily limit holds (${answer.status})`);

db.close();
console.log(failures.length ? `${failures.length} checks failed` : 'all checks passed');
process.exitCode = failures.length ? 1 : 0;
