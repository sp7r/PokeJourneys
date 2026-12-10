// Plays whole Dome battles through the bundled battle service and reports how long it takes:
//   node qjs/bench.mjs <qjs or node> <battle-service.js> [battles]
// Prints the start-up time (loading the bundle and the first battle) and the time per turn inside the service.
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';

const [program, script, count = '5'] = process.argv.slice(2);
if (!program || !script) { console.error('Usage: node qjs/bench.mjs <qjs or node> <battle-service.js> [battles]'); process.exit(2); }
const launched = performance.now();
const child = spawn(program, [script], {stdio: ['pipe', 'pipe', 'inherit']});
const replies = createInterface({input: child.stdout})[Symbol.asyncIterator]();
async function send(command) {
  const sent = performance.now();
  child.stdin.write(JSON.stringify(command) + '\n');
  const {value} = await replies.next();
  const reply = JSON.parse(value);
  if (!reply.ok) throw new Error(reply.error);
  reply.roundTrip = performance.now() - sent;
  return reply;
}

/** A plain player: a random usable move, or the healthiest Pokémon when one must switch in. */
function pick(state, random) {
  const slot = state.slots[0];
  if (slot.forceSwitch) {
    const next = state.player.team.filter(mon => !mon.fainted && !mon.active).sort((a, b) => b.hp / b.maxhp - a.hp / a.maxhp)[0];
    return next ? `switch ${next.slot}` : 'pass';
  }
  const moves = slot.moves.filter(move => !move.modifier);
  return moves.length ? moves[Math.floor(random() * moves.length)].choice : 'default';
}

const turns = [];
let first;
for (let n = 0; n < Number(count); n++) {
  let x = 0x9e3779b9 + n;
  const random = () => ((x = Math.imul(x ^ x >>> 15, 0x2c1b3c6d) + 0x6d2b79f5 >>> 0) / 2 ** 32);
  const seed = [n + 1, 2 * n + 3, 0x1234, 0xbeef];
  let reply = await send({cmd: 'dome', name: 'Red', seed});
  if (n === 0) first = performance.now() - launched;
  let lines = reply.lines.length;
  while (!reply.state.ended) {
    reply = await send({cmd: 'choose', choice: pick(reply.state, random), sequence: reply.state.sequence});
    turns.push({ms: reply.ms, roundTrip: reply.roundTrip});
    lines += reply.lines.length;
  }
  console.log(`battle ${n + 1}: ${reply.state.turn} turns, ${lines} lines, ${reply.state.won ? 'won' : 'lost'}`);
}
child.stdin.end();
const sorted = key => turns.map(turn => turn[key]).sort((a, b) => a - b);
const stats = key => { const s = sorted(key); return `mean ${(s.reduce((a, b) => a + b, 0) / s.length).toFixed(1)} ms, median ${s[s.length >> 1].toFixed(1)} ms, 95th ${s[Math.floor(s.length * .95)].toFixed(1)} ms, max ${s[s.length - 1].toFixed(1)} ms`; };
console.log(`start-up (load the bundle and start the first battle): ${first.toFixed(0)} ms`);
console.log(`${turns.length} choices; inside the service: ${stats('ms')}`);
console.log(`with the pipe round trip: ${stats('roundTrip')}`);
