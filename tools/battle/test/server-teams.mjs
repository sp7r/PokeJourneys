// Battles with a chosen team (server BattleTeams.cs: Open Singles at level 50) through a running PokeJourneys server
// started with --dev-signin: the rental list and the Vault's battlers, a Dome battle with a rental and with a Vault
// team, what a modified app might send, and matchmaking's open playlist. It makes three legal Pokémon with the save
// bridge (src/Journeys.Cli raid-pokemon, in a temporary folder) and deposits them for a test player.
// Usage: node test/server-teams.mjs <server url>; exits 1 if any check fails.
import {execFileSync} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const base = process.argv[2] || 'http://127.0.0.1:5280';
const repo = resolve(fileURLToPath(import.meta.url), '../../../..');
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
async function connect(token) {
  const socket = new WebSocket(base.replace(/^http/, 'ws') + '/api/live', {headers: {Authorization: 'Bearer ' + token}});
  const inbox = [];
  socket.onmessage = event => inbox.push(JSON.parse(event.data));
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  const next = async (type, ms = 15000) => {
    for (const until = Date.now() + ms; Date.now() < until;) {
      const at = inbox.findIndex(message => message.type === type);
      if (at >= 0) return inbox.splice(at, 1)[0];
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    return null;
  };
  const live = {send: message => socket.send(JSON.stringify(message)), next, close: () => socket.close()};
  live.send({type: 'move', room: 'teams-test', x: 1, y: 1, facing: 'down'});
  await next('room');
  return live;
}

// Three legal Pokémon from the save bridge, deposited for the test player.
const folder = mkdtempSync(join(tmpdir(), 'teams-test-'));
const bridge = (...args) => execFileSync('dotnet', ['run', '--project', join(repo, 'src/Journeys.Cli'), '--', ...args],
  {env: {...process.env, JOURNEYS_DATA: folder}, encoding: 'utf8'}).trim().split('\n').at(-1);
const red = await signIn('Team Red'), blue = await signIn('Team Blue');
const deposited = [];
for (const [species, level] of [['Garchomp', 48], ['Pikachu', 23], ['Gengar', 55]]) {
  const entry = JSON.parse(bridge('raid-pokemon', species, String(level)));
  const answer = await call(red, 'POST', '/api/vault/deposit', {data: bridge('vault', 'data', entry.id), journey: 'test', requestId: `teams-${entry.id}`});
  if (answer.status !== 200) { console.error(`deposit ${species}: ${answer.status} ${JSON.stringify(answer.body)}`); process.exit(1); }
  deposited.push(answer.body.id);
}
rmSync(folder, {recursive: true, force: true});

let answer = await call(red, 'GET', '/api/teams');
check(answer.status === 200 && answer.body.rentals.length >= 8 && answer.body.rentals.some(r => r.id === 'rain' && r.species.includes('Pelipper')),
  `the rental teams are listed (${answer.body?.rentals?.map(r => r.id).join(', ')})`);
const mine = answer.body.vault.filter(mon => deposited.includes(mon.id));
check(mine.length === 3 && mine.every(mon => mon.problem === null), `the Vault's three Pokémon can battle (${mine.map(m => `${m.species}: ${m.problem}`).join(', ')})`);

async function playDome(token, team, label) {
  let reply = await call(token, 'POST', '/api/dome/start', {team});
  if (reply.status !== 200) { check(false, `${label} starts (${reply.status} ${JSON.stringify(reply.body)})`); return null; }
  const id = reply.body.battle;
  const first = reply.body.state;
  let body = reply.body;
  for (let turn = 0; turn < 400 && !body.state.ended; turn++) {
    reply = await call(token, 'POST', `/api/dome/${id}/choice`, {choice: pick(body.state), sequence: body.state.sequence});
    if (reply.status !== 200) { check(false, `${label}: choice ${reply.status} ${JSON.stringify(reply.body)}`); return null; }
    body = reply.body;
  }
  return {first, last: body};
}

let played = await playDome(red, {rental: 'rain'}, 'a Dome battle with the rain team');
check(played && played.first.player.team.map(m => m.species).join() === 'Pelipper,Kingdra,Kabutops,Seismitoad,Ferrothorn,Tapu Koko'
  && played.first.player.team.every(m => m.level === 50), `a rental team battles at level 50 (${played?.first.player.team.map(m => `${m.species}@${m.level}`).join(', ')})`);
check(played?.first.opponent.active?.every(m => m.level === 50), 'the Dome trainer\'s rental team is level 50 too');
check(played?.last.state.ended && ['won', 'lost', 'draw'].includes(played.last.result?.outcome), `it plays to the end (${played?.last.result?.outcome})`);

played = await playDome(red, {vault: deposited}, 'a Dome battle with a Vault team');
check(played && played.first.player.team.map(m => m.species).join() === 'Garchomp,Pikachu,Gengar' && played.first.player.team.every(m => m.level === 50),
  `a Vault team battles at level 50 (${played?.first.player.team.map(m => `${m.species}@${m.level}`).join(', ')})`);
check(played?.last.state.ended, `it plays to the end (${played?.last.result?.outcome})`);

answer = await call(blue, 'POST', '/api/dome/start', {team: {vault: [deposited[0]]}});
check(answer.status === 400, `another player's Vault Pokémon can't be brought (${answer.body?.error})`);
answer = await call(red, 'POST', '/api/dome/start', {team: {vault: [99999999]}});
check(answer.status === 400, `a Pokémon that isn't in the Vault can't (${answer.body?.error})`);
answer = await call(red, 'POST', '/api/dome/start', {team: {vault: [...deposited, ...deposited, deposited[0]]}});
check(answer.status === 400, `nor seven, or the same one twice (${answer.body?.error})`);
answer = await call(red, 'POST', '/api/dome/start', {team: {rental: 'superteam'}});
check(answer.status === 400, `nor a rental team that doesn't exist (${answer.body?.error})`);
answer = await call(red, 'POST', '/api/dome/start', {team: {text: 'Mewtwo @ Leftovers\nAbility: Pressure\n- Psystrike'}});
check(answer.status === 400, `nor a team written by the phone (${answer.body?.error})`);

// Matchmaking's open playlist: Red brings a Vault team, Blue the sun team.
const [redLive, blueLive] = [await connect(red), await connect(blue)];
redLive.send({type: 'queue', playlist: 'open'});
let state = await redLive.next('matchmaking');
check(!state?.searching && /team/i.test(state?.reason || ''), `the open playlist needs a team (${state?.reason})`);
redLive.send({type: 'queue', playlist: 'open', team: {vault: [99999999]}});
state = await redLive.next('matchmaking');
check(!state?.searching && state?.reason, `and a real one (${state?.reason})`);
redLive.send({type: 'queue', playlist: 'open', team: {vault: deposited}});
state = await redLive.next('matchmaking');
check(state?.searching === true && state.playlist === 'open', 'Red searches with a Vault team');
blueLive.send({type: 'queue', playlist: 'casual'});
state = await blueLive.next('matchmaking');
check(state?.searching === true && !(await redLive.next('battle_start', 500)), "a casual search doesn't meet an open one");
blueLive.send({type: 'queue', playlist: 'open', team: {rental: 'sun'}});
const [redStart, blueStart] = [await redLive.next('battle_start'), await blueLive.next('battle_start')];
check(redStart && blueStart && redStart.battle === blueStart.battle && redStart.format === 'open_singles' && redStart.refereed,
  `they're matched for Open Singles (${redStart?.format})`);
answer = await call(blue, 'GET', `/api/battles/${blueStart.battle}/view?after=0`);
const view = answer.body.views.at(-1).state;
check(view.player.team.map(m => m.species).join() === 'Torkoal,Venusaur,Charizard,Lilligant,Heatran,Landorus-Therian' && view.player.team.every(m => m.level === 50),
  'Blue has the sun team at level 50');
check(view.opponent.active.every(m => m.level === 50) && !JSON.stringify(answer.body).includes('Garchomp @'), "and sees Red's Pokémon at 50, without their sets");
answer = await call(red, 'POST', `/api/battles/${redStart.battle}/forfeit`, {});
check(answer.status === 200, 'the battle ends');

for (const live of [redLive, blueLive]) live.close();
console.log(failures.length ? `${failures.length} checks failed` : 'all checks passed');
setTimeout(() => process.exit(failures.length ? 1 : 0), 100);
