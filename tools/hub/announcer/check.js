// Checks the Stadium 2 announcer export (stadium2.js, mort.js, stadium2-us.json).
//
//   node tools/hub/announcer/check.js                      (no cartridge: headers, WAVs, the clip walk, the map)
//   node tools/hub/announcer/check.js --rom "<Pokemon Stadium 2 (USA).z64>"
//
// With a cartridge it also walks the real speech block, decodes every clip the map names (each must be speech, not
// silence), reads .v64 and .n64 copies of the dump the same way, and runs a whole export into a temporary folder.
// Nothing it writes is kept. Exit code 0 when everything passes.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const stadium2 = require('./stadium2.js');
const { decodeMort, readMortHeader } = require('./mort.js');

let passed = 0;
function check(name, fn) {
  try { fn(); passed++; console.log(`ok   ${name}`); } catch (error) {
    console.log(`FAIL ${name}\n     ${String(error && error.message || error).split('\n').join('\n     ')}`);
    process.exitCode = 1;
  }
}

function temp(name) { return fs.mkdtempSync(path.join(os.tmpdir(), `announcer-${name}-`)); }

/** An N64 header (z64 order) with the given title, game code and CRCs. */
function fakeHeader(title, code, crc = [0x03571182, 0x892FD06D]) {
  const h = new Uint8Array(0x40);
  h.set([0x80, 0x37, 0x12, 0x40]);
  new DataView(h.buffer).setUint32(0x10, crc[0]);
  new DataView(h.buffer).setUint32(0x14, crc[1]);
  for (let i = 0; i < 20; i++) h[0x20 + i] = i < title.length ? title.charCodeAt(i) : 0x20;
  for (let i = 0; i < 4; i++) h[0x3b + i] = code.charCodeAt(i);
  return h;
}

/** `bytes` (z64 order) as a .v64 (16-bit swapped) or .n64 (32-bit little-endian) dump. */
function reorder(bytes, order) {
  const out = new Uint8Array(bytes.length);
  for (let i = 0; i + 3 < bytes.length; i += 4) {
    const [a, b, c, d] = bytes.subarray(i, i + 4);
    out.set(order === 'v64' ? [b, a, d, c] : [d, c, b, a], i);
  }
  return out;
}

/** A MORT clip header: frames, sample rate, and the clip's length in 32-bit words. */
function mortHeader(frames, rate, words) {
  const h = new Uint8Array(12);
  h.set([0x4d, 0x4f, 0x52, 0x54]);
  new DataView(h.buffer).setUint16(4, frames);
  new DataView(h.buffer).setUint16(6, rate);
  new DataView(h.buffer).setUint32(8, words);
  return h;
}

function quietly(fn) {
  const { log, error } = console;
  console.log = console.error = () => {};
  try { return fn(); } finally { console.log = log; console.error = error; }
}

// ---- without a cartridge ----

check('header() reads all three dump byte orders alike', () => {
  const z64 = fakeHeader('POKEMON STADIUM 2', 'NP3E');
  const want = { title: 'POKEMON STADIUM 2', code: 'NP3E', crc: ['03571182', '892FD06D'] };
  for (const order of ['z64', 'v64', 'n64']) {
    const got = stadium2.header(order === 'z64' ? z64 : reorder(z64, order));
    assert.deepStrictEqual(got, { order, ...want }, order);
    assert.deepStrictEqual(stadium2.toBigEndian(order === 'z64' ? z64 : reorder(z64, order), order), z64, `${order} back to z64`);
  }
  assert.strictEqual(stadium2.header(new Uint8Array(0x40)), null, 'not an N64 ROM');
});

check('wav() writes a 16-bit mono PCM WAV', () => {
  const samples = Int16Array.from([0, 1, -1, 32767, -32768]);
  const bytes = stadium2.wav(samples, 16000);
  const view = new DataView(bytes.buffer);
  const text = (at, n) => String.fromCharCode(...bytes.subarray(at, at + n));
  assert.strictEqual(text(0, 4) + text(8, 8) + text(36, 4), 'RIFFWAVEfmt data');
  assert.strictEqual(view.getUint32(4, true), 36 + samples.length * 2);
  assert.deepStrictEqual([view.getUint16(20, true), view.getUint16(22, true), view.getUint32(24, true), view.getUint16(34, true)], [1, 1, 16000, 16]);
  assert.strictEqual(view.getUint32(40, true), samples.length * 2);
  assert.deepStrictEqual(Array.from(samples, (_, i) => view.getInt16(44 + i * 2, true)), Array.from(samples));
});

check('walk() steps from clip to clip on 16-byte boundaries', () => {
  const speech = new Uint8Array(64);
  speech.set(mortHeader(2, 16000, 5), 0);   // 20 bytes: the next starts at 32
  speech.set(mortHeader(3, 16000, 3), 32);
  assert.deepStrictEqual(stadium2.walk(speech, 2), [
    { at: 0, length: 20, frames: 2, rate: 16000 }, { at: 32, length: 12, frames: 3, rate: 16000 },
  ]);
  assert.throws(() => stadium2.walk(speech, 3), /No speech clip 2/);
  assert.throws(() => decodeMort(speech, 1, 20), /magic/);
  assert.throws(() => decodeMort(speech, 32, 64), /bounds/);
});

check('stadium2-us.json names only clips, each one a real clip number', () => {
  const release = stadium2.RELEASES.find(r => r.code === 'NP3E');
  const map = JSON.parse(fs.readFileSync(path.join(__dirname, release.file), 'utf8'));
  assert.strictEqual(map.code, release.code);
  assert.deepStrictEqual(map.crc, release.crc);
  assert.match(map.speech, /^[0-9A-F]+$/);
  assert.match(map.speechSize, /^[0-9A-F]+$/);
  assert.ok(Number.isInteger(map.clips) && map.clips > 0);
  assert.deepStrictEqual(Object.keys(map).sort(), ['clips', 'code', 'crc', 'cues', 'game', 'speech', 'speechSize']);
  for (const [cue, clips] of Object.entries(map.cues)) {
    assert.match(cue, /^[a-z]+(-[a-z]+)*$/, cue);
    assert.ok(Array.isArray(clips) && clips.length > 0, `${cue}: no clips`);
    assert.strictEqual(new Set(clips).size, clips.length, `${cue}: a clip twice`);
    for (const clip of clips) assert.ok(Number.isInteger(clip) && clip >= 0 && clip < map.clips, `${cue}: clip ${clip}`);
  }
});

check('identify() turns away other ROMs and other releases', () => {
  const dir = temp('identify');
  try {
    const write = (name, bytes) => { const file = path.join(dir, name); fs.writeFileSync(file, bytes); return file; };
    const cases = [
      [write('text.z64', Buffer.from('not a cartridge at all, just some text to fill sixty-four bytes......')), /Not an N64 ROM/],
      [write('other.z64', fakeHeader('SUPER MARIO 64', 'NSME')), /Not Pokémon Stadium 2/],
      [write('japan.z64', fakeHeader('POKEMON STADIUM 2', 'NP3J')), /only the US release/],
      [write('crc.z64', fakeHeader('POKEMON STADIUM 2', 'NP3E', [1, 2])), /CRC 00000001 00000002/],
    ];
    for (const [file, message] of cases) {
      const found = stadium2.identify(file);
      assert.ok(found instanceof Error, path.basename(file));
      assert.match(found.message, message, path.basename(file));
    }
    const out = path.join(dir, 'announcer');
    assert.strictEqual(quietly(() => stadium2.main(['--rom', cases[1][0], '--out', out])), 2, 'exit code');
    assert.ok(!fs.existsSync(out), 'nothing written for a ROM it can\'t use');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---- with the cartridge ----

const romAt = process.argv.indexOf('--rom');
const rom = romAt >= 0 ? process.argv[romAt + 1] : null;
if (!rom) {
  console.log('(no --rom: the cartridge checks were skipped)');
} else {
  const found = stadium2.identify(rom);
  let loaded = null;
  check('the cartridge is the US Stadium 2 this knows', () => {
    assert.ok(!(found instanceof Error), found && found.message);
    assert.strictEqual(found.header.code, 'NP3E');
  });
  check('the speech block holds exactly the clips the map expects', () => {
    loaded = stadium2.load(rom, found);
    const { speech, clips } = loaded;
    assert.strictEqual(clips.length, found.map.clips);
    const last = clips[clips.length - 1];
    const end = (last.at + last.length + 15) & ~15;
    assert.ok(end <= speech.length, 'the last clip runs past the block');
    assert.strictEqual(readMortHeader(speech, end), null, 'another clip follows the last one');
    for (const clip of clips) assert.strictEqual(clip.rate, 16000);
  });
  check('every clip the map names decodes to speech', () => {
    const { speech, clips } = loaded;
    for (const i of new Set(Object.values(found.map.cues).flat())) {
      const clip = clips[i];
      const { samples, sampleRate } = decodeMort(speech, clip.at, clip.length);
      assert.strictEqual(samples.length, clip.frames * 160, `clip ${i}: length`);
      const seconds = samples.length / sampleRate;
      assert.ok(seconds > 0.3 && seconds < 8, `clip ${i}: ${seconds} s`);
      let sum = 0;
      for (const v of samples) sum += v * v;
      assert.ok(Math.sqrt(sum / samples.length) > 500, `clip ${i}: silent`);
    }
    const again = (i) => decodeMort(speech, clips[i].at, clips[i].length).samples;
    assert.deepStrictEqual(again(1002), again(1002), 'the same clip decodes the same twice');
  });
  check('.v64 and .n64 dumps give the same clips', () => {
    const map = found.map;
    const size = parseInt(map.speech, 16) + parseInt(map.speechSize, 16);
    const fd = fs.openSync(rom, 'r');
    const z64 = new Uint8Array(size);
    try { fs.readSync(fd, z64, 0, size, 0); } finally { fs.closeSync(fd); }
    const dir = temp('orders');
    try {
      for (const order of ['v64', 'n64']) {
        const file = path.join(dir, `stadium2.${order}`);
        fs.writeFileSync(file, reorder(z64, order));
        const other = stadium2.identify(file);
        assert.ok(!(other instanceof Error), `${order}: ${other && other.message}`);
        assert.strictEqual(other.header.order, order);
        const { speech, clips } = stadium2.load(file, other);
        assert.strictEqual(clips.length, loaded.clips.length, order);
        for (const i of [892, 1002, 1034]) {
          const a = decodeMort(speech, clips[i].at, clips[i].length).samples;
          const b = decodeMort(loaded.speech, loaded.clips[i].at, loaded.clips[i].length).samples;
          assert.deepStrictEqual(a, b, `${order}: clip ${i}`);
        }
      }
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  check('a whole export writes the clips and announcer.json', () => {
    const dir = temp('export');
    try {
      const out = path.join(dir, 'announcer');
      fs.mkdirSync(out);
      fs.writeFileSync(path.join(out, 'clip-9999.wav'), 'left over from an older map');
      assert.strictEqual(quietly(() => stadium2.main(['--rom', rom, '--out', out])), 0);
      const json = JSON.parse(fs.readFileSync(path.join(out, 'announcer.json'), 'utf8'));
      assert.deepStrictEqual([json.version, json.game], [1, 'NP3E']);
      assert.deepStrictEqual(Object.keys(json.cues), Object.keys(found.map.cues));
      const named = new Set(Object.values(json.cues).flat());
      const files = fs.readdirSync(out).filter(name => name !== 'announcer.json');
      assert.deepStrictEqual(files.sort(), [...named].sort(), 'exactly the clips announcer.json names');
      for (const name of files) assert.strictEqual(fs.readFileSync(path.join(out, name)).subarray(0, 4).toString(), 'RIFF', name);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
}

console.log(`${passed} passed${process.exitCode ? ', some failed' : ''}`);
