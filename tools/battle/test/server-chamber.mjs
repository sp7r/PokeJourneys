// The Hyperbolic Time Chamber (Chamber.cs) on a running PokeJourneys server started with --dev-signin: training a
// Vault Pokémon's stat over time, the limits and legality, picking it up, and that a Pokémon in training can't leave the
// Vault. It makes legal Pokémon with the save bridge (journeys raid-pokemon, in a temporary data folder), deposits them,
// and moves training start times back in the server's database to stand in for hours passing, so point it at a test
// server only. Usage: node test/server-chamber.mjs <server url> <its journeys.db> <journeys.dll of the save bridge>
import {DatabaseSync} from 'node:sqlite';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const [base = 'http://127.0.0.1:5280', file, bridge] = process.argv.slice(2);
if (!file || !bridge) { console.error('Usage: node test/server-chamber.mjs <server url> <journeys.db> <journeys.dll>'); process.exit(2); }
const failures = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); };
const signIn = async name => (await (await fetch(base + '/api/auth/dev', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({name})})).json()).sessionToken;
const call = async (token, method, path, body) => {
  const answer = await fetch(base + path, {method, headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'}, body: body && JSON.stringify(body)});
  const text = await answer.text();
  return {status: answer.status, body: text ? JSON.parse(text) : null};
};
let n = 0;
const request = () => `chamber-${Date.now()}-${n++}`;

// Legal Pokémon from the save bridge, deposited into the test player's Vault.
const data = mkdtempSync(join(tmpdir(), 'chamber-test-'));
const run = (...args) => execFileSync('dotnet', [bridge, ...args], {env: {...process.env, JOURNEYS_DATA: data}, encoding: 'utf8'}).trim();
const trainer = await signIn(`Chamber Tester ${Date.now().toString(36).slice(-5)}`);
async function deposit(species, level) {
  const entry = JSON.parse(run('raid-pokemon', species, String(level)));
  const answer = await call(trainer, 'POST', '/api/vault/deposit', {data: run('vault', 'data', entry.id), journey: 'test', requestId: request()});
  if (answer.status !== 200) throw new Error(`deposit ${species}: ${answer.status} ${answer.body?.error}`);
  return answer.body.id;
}
const pikachu = await deposit('Pikachu', 30);   // met at a lower level, so it trains all the way
const mewtwo = await deposit('Mewtwo', 70);     // still at its met level: 100 in a stat at most
const dialga = await deposit('Dialga', 70);
const giratina = await deposit('Giratina', 70);
rmSync(data, {recursive: true, force: true});
const db = new DatabaseSync(file);
const hoursAgo = (vault, hours) => db.prepare('UPDATE chamber SET started = ? WHERE vault_id = ?').run(new Date(Date.now() - hours * 3600e3).toISOString(), vault);
const chamber = async () => (await call(trainer, 'GET', '/api/chamber')).body;

let view = await chamber();
check(view.slots === 3 && view.every === 10 && view.points === 4 && [pikachu, mewtwo, dialga, giratina].every(id => view.pokemon.some(p => p.vaultId === id)),
  `the Chamber lists the Vault Pokémon that can train (${view.pokemon.length})`);

let answer = await call(trainer, 'POST', '/api/chamber/train', {vaultId: pikachu, stat: 1, requestId: request()});
check(answer.status === 200 && answer.body.training.some(t => t.vaultId === pikachu && t.stat === 1) && !answer.body.pokemon.some(p => p.vaultId === pikachu),
  `Pikachu starts training its Attack (${answer.status} ${answer.body?.error ?? ''})`);
answer = await call(trainer, 'POST', '/api/chamber/train', {vaultId: pikachu, stat: 2, requestId: request()});
check(answer.status === 409, `one stat at a time (${answer.body?.error})`);
answer = await call(trainer, 'POST', `/api/vault/${pikachu}/withdraw`, {journey: 'test', requestId: request()});
check(answer.status === 409, `it can't be withdrawn while it trains (${answer.body?.error})`);

hoursAgo(pikachu, 3);
view = await chamber();
check(view.training.find(t => t.vaultId === pikachu)?.gain === 72, `three hours earn 72 (${view.training.find(t => t.vaultId === pikachu)?.gain})`);
answer = await call(trainer, 'POST', `/api/chamber/${pikachu}/collect`, {requestId: request()});
const trainedPikachu = answer.body?.vaultId;
check(answer.status === 200 && answer.body.gained === 72 && answer.body.value === 72 && answer.body.stat === 'Attack' && trainedPikachu !== pikachu,
  `picking it up adds them (${JSON.stringify(answer.body)})`);
const rows = db.prepare('SELECT id, state FROM vault WHERE id IN (?, ?)').all(pikachu, trainedPikachu ?? -1);
check(rows.find(r => r.id === pikachu)?.state === 'withdrawn' && rows.find(r => r.id === trainedPikachu)?.state === 'stored', 'the trained Pikachu replaces the old one in the Vault');
view = await chamber();
check(view.pokemon.find(p => p.vaultId === trainedPikachu)?.evs[1] === 72 && !view.training.length, 'and shows its new Attack');

answer = await call(trainer, 'POST', '/api/chamber/train', {vaultId: mewtwo, stat: 3, requestId: request()});
hoursAgo(mewtwo, 48);
view = await chamber();
const mewtwoTraining = view.training.find(t => t.vaultId === mewtwo);
check(answer.status === 200 && mewtwoTraining?.gain === 100 && mewtwoTraining.full === true, `a Pokémon still at its met level stops at 100 (${mewtwoTraining?.gain}, full ${mewtwoTraining?.full})`);
answer = await call(trainer, 'POST', `/api/chamber/${mewtwo}/collect`, {requestId: request()});
const trainedMewtwo = answer.body?.vaultId;
check(answer.body?.gained === 100 && answer.body.limited === true, `and says why (${JSON.stringify(answer.body)})`);
answer = await call(trainer, 'POST', '/api/chamber/train', {vaultId: trainedMewtwo, stat: 3, requestId: request()});
check(answer.status === 409, `it can't start that stat again until it levels up (${answer.body?.error})`);

for (const id of [dialga, giratina, trainedPikachu]) await call(trainer, 'POST', '/api/chamber/train', {vaultId: id, stat: 0, requestId: request()});
answer = await call(trainer, 'POST', '/api/chamber/train', {vaultId: trainedMewtwo, stat: 0, requestId: request()});
check((await chamber()).training.length === 3 && answer.status === 409, `three at a time (${answer.body?.error})`);
answer = await call(trainer, 'POST', `/api/chamber/${dialga}/collect`, {requestId: request()});
check(answer.status === 200 && answer.body.gained === 0 && answer.body.vaultId === dialga, 'picked up at once, it gains nothing and stays as it was');
for (const t of (await chamber()).training) await call(trainer, 'POST', `/api/chamber/${t.vaultId}/collect`, {requestId: request()});

db.close();
console.log(failures.length ? `${failures.length} checks failed` : 'all checks passed');
process.exit(failures.length ? 1 : 0);
