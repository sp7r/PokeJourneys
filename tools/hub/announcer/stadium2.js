// Pokémon Stadium 2's announcer, from the player's own cartridge, for the hub's battles. Finds the release by its N64
// header (any of the three dump byte orders), walks its MORT speech clips, decodes the ones the battles use (mort.js)
// and writes them as 16 kHz mono WAVs, with announcer.json listing the clips for each cue (tools/battle/announcer.mjs).
// Nothing from the cartridge is kept in the repository: stadium2-us.json holds only clip numbers.
//
//   node tools/hub/announcer/stadium2.js --rom "<Pokemon Stadium 2 (USA).z64>" --out <hub data>/announcer
//   node tools/hub/announcer/stadium2.js --rom <rom> --list              (every clip: number, offset, seconds)
//   node tools/hub/announcer/stadium2.js --rom <rom> --out <dir> --all   (every clip, for listening)
//
// The phone runs it under QuickJS with tools/hub/qjs/node.mjs (HubBuildActivity). Exit codes: 0 done, 2 not a
// Stadium 2 release this knows, 1 anything else.
'use strict';
const fs = require('fs');
const path = require('path');
const { decodeMort, readMortHeader } = require('./mort.js');

/** Releases with a clip map: the header's game code and CRCs, where the speech starts, and how many clips there are. */
const RELEASES = [
  { file: 'stadium2-us.json', code: 'NP3E', crc: ['03571182', '892FD06D'] },
];

/** The first 0x40 bytes in .z64 (big-endian) order and the dump's byte order, or null when it isn't an N64 ROM. */
function header(bytes) {
  const first = ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0;
  const order = { 0x80371240: 'z64', 0x37804012: 'v64', 0x40123780: 'n64' }[first];
  if (!order) return null;
  const out = toBigEndian(bytes.subarray(0, 0x40), order);
  const ascii = (at, n) => String.fromCharCode.apply(null, out.subarray(at, at + n)).replace(/[\0 ]+$/, '');
  const hex = at => ((out[at] << 24 | out[at + 1] << 16 | out[at + 2] << 8 | out[at + 3]) >>> 0).toString(16).toUpperCase().padStart(8, '0');
  return { order, title: ascii(0x20, 20), code: ascii(0x3b, 4), crc: [hex(0x10), hex(0x14)] };
}

/** A copy of `bytes` (read at a multiple of 4 from the file) in big-endian order. */
function toBigEndian(bytes, order) {
  if (order === 'z64') return bytes;
  const out = new Uint8Array(bytes.length);
  if (order === 'v64') for (let i = 0; i + 1 < bytes.length; i += 2) { out[i] = bytes[i + 1]; out[i + 1] = bytes[i]; }
  else for (let i = 0; i + 3 < bytes.length; i += 4) { out[i] = bytes[i + 3]; out[i + 1] = bytes[i + 2]; out[i + 2] = bytes[i + 1]; out[i + 3] = bytes[i]; }
  return out;
}

function readAt(fd, position, length) {
  const bytes = new Uint8Array(length);
  const got = fs.readSync(fd, bytes, 0, length, position);
  return got === length ? bytes : bytes.subarray(0, got);
}

/**
 * The speech clips, in order: each starts with "MORT" on a 16-byte boundary right after the one before (its length
 * is its header's word count times 4). Offsets are relative to `start`.
 */
function walk(speech, count) {
  const clips = [];
  let at = 0;
  while (clips.length < count) {
    const h = readMortHeader(speech, at);
    if (!h) throw new Error(`No speech clip ${clips.length} at ${at.toString(16)}`);
    clips.push({ at, length: h.words * 4, frames: h.frames, rate: h.sampleRate });
    at = (at + h.words * 4 + 15) & ~15;
  }
  return clips;
}

/** A 16-bit mono PCM WAV. */
function wav(samples, rate) {
  const out = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(out.buffer);
  const text = (at, s) => { for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i); };
  text(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); text(8, 'WAVE');
  text(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, 'data'); view.setUint32(40, samples.length * 2, true);
  new Int16Array(out.buffer, 44, samples.length).set(samples);  // little-endian hosts (x86, ARM)
  return out;
}

/** The cartridge's release and clip map, or an Error saying why it can't be used. */
function identify(rom) {
  const fd = fs.openSync(rom, 'r');
  try {
    const h = header(readAt(fd, 0, 0x40));
    if (!h) return new Error('Not an N64 ROM.');
    if (h.title !== 'POKEMON STADIUM 2' && !h.code.startsWith('NP3')) return new Error(`Not Pokémon Stadium 2 (${h.title}, ${h.code}).`);
    const release = RELEASES.find(r => r.code === h.code);
    if (!release) return new Error(`Stadium 2 code ${h.code}: only the US release (NP3E) has its announcer mapped.`);
    if (release.crc.join(' ') !== h.crc.join(' ')) return new Error(`Stadium 2 ${h.code} with CRC ${h.crc.join(' ')}: not the release this knows (${release.crc.join(' ')}).`);
    const map = JSON.parse(fs.readFileSync(path.join(__dirname, release.file), 'utf8'));
    return { header: h, map };
  } finally { fs.closeSync(fd); }
}

/** Reads the speech block (z64 order) and finds its clips. */
function load(rom, found) {
  const { map, header: h } = found;
  const start = parseInt(map.speech, 16), size = parseInt(map.speechSize, 16);
  const fd = fs.openSync(rom, 'r');
  let speech;
  try { speech = toBigEndian(readAt(fd, start, size), h.order); } finally { fs.closeSync(fd); }
  return { speech, clips: walk(speech, map.clips) };
}

function main(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i].replace(/^--/, '');
    if (['list', 'all'].includes(key)) args[key] = true; else args[key] = argv[++i];
  }
  if (!args.rom || !(args.out || args.list)) {
    console.error('usage: stadium2.js --rom <Stadium 2 ROM> (--out <dir> [--all] | --list)');
    return 1;
  }
  const found = identify(args.rom);
  if (found instanceof Error) { console.error(found.message); return 2; }
  const started = Date.now();
  const { speech, clips } = load(args.rom, found);
  if (args.list) {
    clips.forEach((clip, i) => console.log(`${i}\t${(parseInt(found.map.speech, 16) + clip.at).toString(16)}\t${(clip.frames * 160 / clip.rate).toFixed(2)}`));
    return 0;
  }
  const cues = found.map.cues;
  const wanted = args.all ? clips.map((_, i) => i) : [...new Set(Object.values(cues).flat())].sort((a, b) => a - b);
  const name = i => `clip-${String(i).padStart(4, '0')}.wav`;
  // A fresh folder: a clip the map no longer uses doesn't linger.
  fs.rmSync(args.out, { recursive: true, force: true });
  fs.mkdirSync(args.out, { recursive: true });
  let seconds = 0;
  for (const [n, i] of wanted.entries()) {
    const clip = clips[i];
    if (!clip) throw new Error(`stadium2-us.json names clip ${i}; the cartridge has ${clips.length}`);
    const { samples, sampleRate } = decodeMort(speech, clip.at, clip.length);
    fs.writeFileSync(path.join(args.out, name(i)), wav(samples, sampleRate));
    seconds += samples.length / sampleRate;
    if ((n + 1) % 25 === 0) console.log(`announcer: ${n + 1}/${wanted.length} clips`);
  }
  const out = { version: 1, game: found.header.code, cues: {} };
  for (const [cue, list] of Object.entries(cues)) out.cues[cue] = list.map(name);
  // Written last: the battles look for this file, so a stopped export leaves no half-finished announcer.
  fs.writeFileSync(path.join(args.out, 'announcer.json'), JSON.stringify(out, null, 1) + '\n');
  console.log(`announcer: ${wanted.length} clips, ${seconds.toFixed(0)} s of speech, ${((Date.now() - started) / 1000).toFixed(1)} s`);
  return 0;
}

module.exports = { header, toBigEndian, walk, wav, identify, load, main, RELEASES };
if (require.main === module) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (error) {
    // QuickJS's stack has no message line; Node's does.
    const stack = (error && error.stack) || '';
    console.error(stack.includes(String(error && error.message)) ? stack : `${error}\n${stack}`);
    process.exitCode = 1;
  }
}
