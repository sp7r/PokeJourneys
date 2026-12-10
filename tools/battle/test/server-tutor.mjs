// The Move Tutor (MoveTutors.cs) on a running PokeJourneys server started with --dev-signin: the moves a Vault Pokémon
// can remember or be tutored, teaching one (its price, the Vault swap, legality), and what's refused. It makes legal
// Pokémon with the save bridge (journeys raid-pokemon, in a temporary data folder) and sets the test player's money in
// the server's database, so point it at a test server only.
// Usage: node test/server-tutor.mjs <server url> <its journeys.db> <journeys.dll of the save bridge>
import {DatabaseSync} from 'node:sqlite';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const [base = 'http://127.0.0.1:5280', file, bridge] = process.argv.slice(2);
if (!file || !bridge) { console.error('Usage: node test/server-tutor.mjs <server url> <journeys.db> <journeys.dll>'); process.exit(2); }
const failures = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); };
const signIn = async name => (await (await fetch(base + '/api/auth/dev', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({name})})).json()).sessionToken;
const call = async (token, method, path, body) => {
  const answer = await fetch(base + path, {method, headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'}, body: body && JSON.stringify(body)});
  const text = await answer.text();
  return {status: answer.status, body: text ? JSON.parse(text) : null};
};
let n = 0;
const request = () => `tutor-${Date.now()}-${n++}`;

const data = mkdtempSync(join(tmpdir(), 'tutor-test-'));
const run = (...args) => execFileSync('dotnet', [bridge, ...args], {env: {...process.env, JOURNEYS_DATA: data}, encoding: 'utf8'}).trim();
const trainer = await signIn(`Tutor Tester ${Date.now().toString(36).slice(-5)}`);
const me = async () => (await call(trainer, 'GET', '/api/me')).body;
async function deposit(species, level) {
  const entry = JSON.parse(run('raid-pokemon', species, String(level)));
  const answer = await call(trainer, 'POST', '/api/vault/deposit', {data: run('vault', 'data', entry.id), journey: 'test', requestId: request()});
  if (answer.status !== 200) throw new Error(`deposit ${species}: ${answer.status} ${answer.body?.error}`);
  return answer.body.id;
}
const pikachu = await deposit('Pikachu', 30);
const mewtwo = await deposit('Mewtwo', 70);
rmSync(data, {recursive: true, force: true});
const db = new DatabaseSync(file);
const id = (await me()).id;
db.prepare('UPDATE players SET money = ?, wallet_imported = 1 WHERE id = ?').run(6500, id);

let answer = await call(trainer, 'GET', '/api/tutor');
check(answer.status === 200 && answer.body.reminderPrice === 1000 && answer.body.tutorPrice === 5000 && [pikachu, mewtwo].every(v => answer.body.pokemon.some(p => p.vaultId === v)),
  `the Move Tutor lists the Vault Pokémon (${answer.body?.pokemon?.length})`);
let pika = (await call(trainer, 'GET', `/api/tutor/${pikachu}`)).body;
const name = list => list.map(m => m.name);
console.log(`  Pikachu knows ${name(pika.moves.filter(m => m.id))}; remembers ${name(pika.reminder)}; tutors ${name(pika.tutor).slice(0, 8)}...`);
const thunderbolt = pika.reminder.find(m => m.name === 'Thunderbolt');
const bodySlam = pika.tutor.find(m => m.name === 'Body Slam');
check(thunderbolt && bodySlam && !pika.reminder.some(m => pika.moves.some(k => k.id === m.id)), 'it can remember Thunderbolt and be tutored Body Slam, nothing it already knows');

const empty = pika.moves.findIndex(m => m.id === 0);
answer = await call(trainer, 'POST', '/api/tutor/teach', {vaultId: pikachu, kind: 'reminder', move: thunderbolt.id, slot: empty === -1 ? 3 : empty + 1 > 3 ? 3 : empty + 1, requestId: request()});
check(empty === -1 || answer.status === 400, `a slot after the first empty one is refused (${answer.body?.error})`);
answer = await call(trainer, 'POST', '/api/tutor/teach', {vaultId: pikachu, kind: 'reminder', move: thunderbolt.id, slot: empty === -1 ? 3 : empty, requestId: request()});
const taught = answer.body?.vaultId;
check(answer.status === 200 && answer.body.learned === 'Thunderbolt' && answer.body.money === 5500, `remembering Thunderbolt costs ¥1,000 (${JSON.stringify(answer.body)})`);
const rows = db.prepare('SELECT id, state FROM vault WHERE id IN (?, ?)').all(pikachu, taught ?? -1);
check(rows.find(r => r.id === pikachu)?.state === 'withdrawn' && rows.find(r => r.id === taught)?.state === 'stored', 'the taught Pikachu replaces the old one in the Vault');
pika = (await call(trainer, 'GET', `/api/tutor/${taught}`)).body;
check(pika.moves.some(m => m.name === 'Thunderbolt') && !pika.reminder.some(m => m.name === 'Thunderbolt'), 'it knows Thunderbolt now');
const ledger = db.prepare("SELECT * FROM ledger WHERE player_id = ? AND source LIKE 'move %' ORDER BY id DESC").get(id);
check(ledger?.money_change === -1000 && ledger.source === 'move reminder: Thunderbolt', `the ledger has it (${ledger?.source})`);

answer = await call(trainer, 'POST', '/api/tutor/teach', {vaultId: taught, kind: 'tutor', move: bodySlam.id, slot: 1, requestId: request()});
check(answer.status === 200 && answer.body.learned === 'Body Slam' && answer.body.forgot.length > 0 && answer.body.money === 500, `a tutor move costs ¥5,000, in place of a move it forgets (${answer.body?.forgot ?? answer.body?.error})`);
const tutored = answer.body?.vaultId;
answer = await call(trainer, 'POST', '/api/tutor/teach', {vaultId: mewtwo, kind: 'reminder', move: (await call(trainer, 'GET', `/api/tutor/${mewtwo}`)).body.reminder[0].id, slot: 0, requestId: request()});
check(answer.status === 400 && /¥/.test(answer.body?.error ?? ''), `not without the money (${answer.body?.error})`);
db.prepare('UPDATE players SET money = ? WHERE id = ?').run(100000, id);
answer = await call(trainer, 'POST', '/api/tutor/teach', {vaultId: mewtwo, kind: 'tutor', move: 56, slot: 0, requestId: request()});
check(answer.status === 400, `nor a move it can't learn here: Hydro Pump (${answer.body?.error})`);

await call(trainer, 'POST', '/api/chamber/train', {vaultId: tutored, stat: 1, requestId: request()});
answer = await call(trainer, 'GET', `/api/tutor/${tutored}`);
check(answer.status === 409, `a Pokémon training in the Chamber can't be taught (${answer.body?.error})`);
await call(trainer, 'POST', `/api/chamber/${tutored}/collect`, {requestId: request()});

db.close();
console.log(failures.length ? `${failures.length} checks failed` : 'all checks passed');
process.exit(failures.length ? 1 : 0);
