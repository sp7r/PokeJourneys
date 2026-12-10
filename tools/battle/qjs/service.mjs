// The battle simulator as a small line service: the game server runs it (under Node) for battles it referees, and
// the Godot hub can run it itself (under QuickJS or Node) to draw a battle without a server.
// Bundled by tools/battle/qjs/build.mjs. Each input line is one JSON command, and each gets exactly one JSON line back:
//   {"cmd":"dome","mode":"practice","format":"gen7randombattle","name":"Red","seed":[1,2,3,4],"ai":"normal"}
//     (ai: the computer trainer's skill, ai.mjs: "easy", "normal", "hard" or {knobs}; raids are "hard" unless given)
//   {"cmd":"pvp","seed":[1,2,3,4],"players":[{"name":"Red"},{"name":"Blue"}]}   (the server's referee: both sides)
//   A chosen team: "team" on dome (Open Singles at level 50 against a rental team) and "teams" (one per side) on pvp,
//   each {"rental":"rain"} (rentals.mjs) or {"text":"<Showdown export>"} (the server's Vault sets).
//   {"cmd":"rentals"} lists the rental teams; {"cmd":"check","team":{...}} answers {"ok":true,"errors":[...],"species":[...]}.
//   {"cmd":"raid","seed":[1,2,3,4],"boss":{"species":"Mewtwo","level":70,"hpMultiplier":4},"trainer":"Red","ai":"hard"}
//   {"cmd":"choose","choice":"move 1","sequence":1}           (Dome and raid: the player's choice)
//   {"cmd":"choose","side":1,"choice":"move 2"}               (PvP: either side's choice)
//   {"cmd":"forfeit"} (PvP: with "side")  {"cmd":"state"}  {"cmd":"hash"}  {"cmd":"drop"} (forgets a battle)  {"cmd":"count"}
// Any command may carry "id" (which battle; one service holds any number, "local" when left out) and "req", which
// comes back unchanged. The answer is {"ok":true,"lines":[...],"steps":[...],"state":{...},"ms":time} or
// {"ok":false,"error":"..."}: the new protocol lines for the battle's own side (its private channel: what that
// player may know), the same lines as screen steps (storyboard.mjs; that side is always p1 there, as the Dome draws
// it), and the state its menus are built from; a raid's answer adds "damage" (0-100, the boss's HP taken). A PvP
// battle answers {"ok":true,"views":[side 0's answer, side 1's answer]}, each with only what's new for that side.
// Seeds, the other side's sets and the log's hash never leave the service unless asked for with "hash".
import * as engine from '../engine.mjs';
import {rentalList, teamFrom} from '../rentals.mjs';
import {localLines} from '../pvp.mjs';
import {Storyboard} from './storyboard.mjs';

/** id -> {battle, sides: [{story, shown}]}: each battle, and for each side drawn its screen steps and how much of its
 * log has been sent (one side, or both for a PvP battle the server referees). */
const battles = new Map();

function started(id, battle) {
  const sides = (battle instanceof engine.PvpBattle ? [0, 1] : [battle.me]).map(side => {
    battle.me = side;
    const {player, opponent} = battle.state();
    return {side, story: new Storyboard({player: player.name, foe: opponent.name}), shown: 0};
  });
  battle.me = sides[0].side;
  const entry = {battle, sides};
  battles.set(id, entry);
  return answer(entry);
}

/** What's new for one side: its private lines, as steps, and its state. */
async function view(entry, drawn) {
  const {battle} = entry;
  battle.me = drawn.side;
  const {lines, total} = battle.lines(drawn.shown);
  const state = battle.state();
  drawn.shown = total;
  const steps = await drawn.story.play(localLines(lines, drawn.side));
  return {lines, steps, state, ...(battle instanceof engine.RaidBattle ? {damage: battle.damage()} : {})};
}

async function answer(entry) {
  if (entry.sides.length === 1) return {ok: true, ...await view(entry, entry.sides[0])};
  const views = [];
  for (const drawn of entry.sides) views.push(await view(entry, drawn));
  return {ok: true, views};
}

export async function handle(command) {
  const start = Date.now();
  const id = String(command.id ?? 'local');
  const result = await (() => {
    switch (command.cmd) {
      case 'dome':
        if (command.team) return started(id, new engine.DomeBattle(command.mode || 'practice', 'gen7opensingles50', teamFrom(command.team),
          command.name || 'Trainer', command.seed, undefined, {ai: command.ai}));
        return started(id, engine.randomBattle(command.mode || 'practice', command.format || 'gen7randombattle', command.name || 'Trainer', command.seed, {ai: command.ai}));
      case 'pvp':
        return started(id, new engine.PvpBattle(command.teams
          ? {format: 'open_singles_50', seed: command.seed, side: 0, players: command.players, teams: command.teams.map(teamFrom)}
          : {format: 'random_singles', seed: command.seed, side: 0, players: command.players}));
      case 'raid':
        if (!engine.RaidBattle) throw new Error('This build has no raid battles.');
        return started(id, new engine.RaidBattle({seed: command.seed, boss: command.boss, trainer: command.trainer, ai: command.ai}));
      case 'count': return {ok: true, count: battles.size};
      case 'rentals': return {ok: true, rentals: rentalList()};
      case 'check': {
        const {errors, team} = engine.validateTeam('practice', 'gen7opensingles50', teamFrom(command.team));
        return {ok: true, errors, species: (team || []).map(set => set.species)};
      }
    }
    const entry = battles.get(id);
    if (!entry) throw new Error('No battle has started.');
    const {battle} = entry;
    switch (command.cmd) {
      case 'choose':
        if (battle instanceof engine.PvpBattle) battle.choose(Number(command.side), command.choice);
        else battle.choose(command.choice, command.sequence ?? battle.sequence);
        return answer(entry);
      case 'forfeit':
        if (battle instanceof engine.PvpBattle) battle.me = Number(command.side);
        battle.forfeit(); return answer(entry);
      case 'state': return answer(entry);
      case 'hash': return {ok: true, hash: battle.checkHash()};
      case 'drop': battles.delete(id); return {ok: true};
    }
    throw new Error(`Unknown command: ${command.cmd}`);
  })();
  result.ms = Date.now() - start;
  return result;
}

export async function handleLine(line) {
  let command;
  try {
    command = JSON.parse(line);
    return JSON.stringify({...await handle(command), ...(command.req !== undefined ? {req: command.req} : {})});
  } catch (error) {
    return JSON.stringify({ok: false, error: String(error?.message || error), ...(command?.req !== undefined ? {req: command.req} : {})});
  }
}

/** Read commands until stdin closes. QuickJS has its std module; Node has readline. */
async function main() {
  if (typeof globalThis.process?.versions?.node === 'string') {
    const {createInterface} = await import('node:readline');
    for await (const line of createInterface({input: process.stdin})) if (line.trim()) process.stdout.write(await handleLine(line) + '\n');
    return;
  }
  const std = await import('qjs:std');
  for (let line; (line = std.in.getline()) !== null;) {
    if (!line.trim()) continue;
    std.out.puts(await handleLine(line) + '\n');
    std.out.flush();
  }
}

if (!globalThis.BATTLE_SERVICE_LIBRARY) main();
