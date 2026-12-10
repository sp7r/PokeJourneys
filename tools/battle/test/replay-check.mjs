// Replays the battles a server refereed (server_battles in its journeys.db) from their seeds, setups and choices and
// checks each recorded result: node test/replay-check.mjs <journeys.db> [battle id]
// Dome and raid battles against the computer, and pvp battles between players (choices kept as "side:choice").
// Battles that ended early (forfeit, timeout, abandoned, void) are replayed as far as they went.
import {DatabaseSync} from 'node:sqlite';
import {DomeBattle, PvpBattle, RaidBattle, randomBattle} from '../engine.mjs';
import {teamFrom} from '../rentals.mjs';

const [file, only] = process.argv.slice(2);
if (!file) { console.error('Usage: node test/replay-check.mjs <journeys.db> [battle id]'); process.exit(2); }
const db = new DatabaseSync(file, {readOnly: true});
const rows = db.prepare(`SELECT b.*, p.name FROM server_battles b JOIN players p ON p.id = b.player_id
  WHERE b.ended IS NOT NULL ${only ? 'AND b.id = ?' : ''} ORDER BY b.started`).all(...(only ? [only] : []));
const MODES = {gen7randombattle: 'practice', gen7randomdoubles: 'practice_doubles', gen6randomtriples: 'practice_triples'};
let bad = 0;
for (const row of rows) {
  const seed = JSON.parse(row.seed);
  const setup = JSON.parse(row.setup);
  // Chosen teams (Open Singles at level 50) are kept in the setup: setup.teams for pvp, setup.team for dome.
  const session = row.kind === 'pvp' ? new PvpBattle(setup.teams
      ? {format: 'open_singles_50', seed, side: 0, players: setup.players, teams: setup.teams.map(teamFrom)}
      : {format: 'random_singles', seed, side: 0, players: setup.players})
    : row.kind === 'raid' ? new RaidBattle({seed, boss: setup.boss, trainer: row.name, ai: row.skill})
    : setup.team ? new DomeBattle('practice', row.format, teamFrom(setup.team), row.name, seed, undefined, {ai: row.skill})
    : randomBattle(MODES[row.format], row.format, row.name, seed, {ai: row.skill});
  let problem = '';
  for (const choice of JSON.parse(row.choices)) {
    try {
      if (row.kind !== 'pvp') session.choose(choice, session.sequence);
      else {
        const [side, text] = [Number(choice.split(':')[0]), choice.slice(choice.indexOf(':') + 1)];
        if (text === 'forfeit') { session.me = side; session.forfeit(); } else session.choose(side, text);
      }
    } catch (error) { problem = `choice "${choice}" fails: ${error.message}`; break; }
  }
  session.me = 0;
  const state = session.state();
  const outcome = state.ended ? (state.won ? 'won' : state.drawn ? 'draw' : 'lost') : 'unfinished';
  const finished = ['won', 'lost', 'draw'].includes(row.result);
  if (!problem && finished && outcome !== row.result) problem = `replays as ${outcome}`;
  if (!problem && finished && state.turn !== row.turns) problem = `replays in ${state.turn} turns, recorded ${row.turns}`;
  if (!problem && !finished && row.result !== 'forfeit' && state.ended) problem = `recorded ${row.result} but the choices finish the battle (${outcome})`;
  if (!problem && row.kind === 'raid' && session.damage() !== row.damage) problem = `deals ${session.damage()}% damage, recorded ${row.damage}%`;
  if (!problem && row.kind === 'pvp' && finished && (row.winner ?? null) !== session.winner) problem = `winner ${session.winner}, recorded ${row.winner}`;
  if (problem) bad++;
  console.log(`${problem ? 'MISMATCH' : 'ok      '} ${row.kind.padEnd(4)} ${row.id} ${row.result} in ${row.turns} turns${problem ? `: ${problem}` : ''}`);
}
console.log(`${rows.length} battles replayed, ${bad} mismatched`);
process.exitCode = bad ? 1 : 0;
