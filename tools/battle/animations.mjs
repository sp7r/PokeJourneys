// Converts the move animations of a Pokémon Essentials v22 animation pack (PBS/Animations/**/*.txt, with its
// Graphics/Battle animations and Audio/SE/Anim) into what the hub's battle screen plays (scripts/battle/move_anim.gd):
//   node tools/battle/animations.mjs <pack folder> [out folder, default hub/victory/battle_anims]
// It reads the text the way Essentials' own compiler does (Compiler_CompileAnimations.rb): each [Move,ID(,version)],
// [OppMove,...], [Common,Name] or [OppCommon,...] section, its <Particle> subsections, "SetX = frame,value" commands
// (a Set is a Move of no duration) and "MoveX = frame,duration,value[,interpolation]" ones. It writes animations.json
// and copies only the graphics and sounds the animations use.
import {copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync} from 'node:fs';
import {dirname, join, relative, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const [pack, outArg] = process.argv.slice(2);
if (!pack) { console.error('Usage: node tools/battle/animations.mjs <pack folder> [out folder]'); process.exit(2); }
const root = resolve(fileURLToPath(import.meta.url), '../../..');
const out = resolve(outArg || join(root, 'hub/victory/battle_anims'));

const STATIC = {
  Focus: 'focus', PolarCoordinates: 'polar_coordinates', Graphic: 'graphic', MaskGraphic: 'mask_graphic',
  TiledGraphic: 'tiled_graphic', SecondLayer: 'second_layer', FoeInvertX: 'foe_invert_x', FoeInvertY: 'foe_invert_y',
  FoeInvertZ: 'foe_invert_z', FoeFlip: 'foe_flip', InitialAngle: 'initial_angle', RandomAngleRange: 'random_angle_range',
  RandomInvertAngle: 'random_invert_angle', RandomInvertFlip: 'random_invert_flip', RandomFrameMax: 'random_frame_max',
  Emitter: 'emitter_type', EmitterRate: 'emitter_rate', EmitterIntensity: 'emitter_intensity',
  EmitterPositionPolarCoordinates: 'emitter_position_polar_coordinates', EmitterSpawnPolarCoordinates: 'emitter_spawn_polar_coordinates',
};
const GENERAL = {Name: 'name', NoUser: 'no_user', NoTarget: 'no_target', Ignore: 'ignore', HidesDataBoxes: 'hides_data_boxes', FPS: 'fps', Credit: 'credit'};
// Enum values as Essentials stores them (GameData::Animation): "UserAndTarget" -> user_and_target.
const snake = text => text.replace(/([a-z])([A-Z])/g, '$1_$2').replace(/([A-Z])([A-Z][a-z])/g, '$1_$2').toLowerCase();
const INTERPOLATIONS = {None: 'none', Linear: 'linear', EaseIn: 'ease_in', EaseOut: 'ease_out', EaseBoth: 'ease_both'};
// Properties whose values stay text (hex colours "RRGGBBAA", tones "+RR+GG+BB+GG").
const TEXT = new Set(['color', 'color2', 'tone', 'tone2']);

function value(raw, property) {
  const text = raw.trim();
  if (TEXT.has(property)) return text.toUpperCase();
  if (text === 'true') return true;
  if (text === 'false') return false;
  const number = Number(text);
  return Number.isFinite(number) ? number : text;
}

function command(key, raw) {
  const parts = raw.split(',').map(part => part.trim());
  if (key === 'Play') return ['se', [Number(parts[0]), 0, parts[1], Number(parts[2] || 100), Number(parts[3] || 100)]];
  if (key === 'PlayUserCry' || key === 'PlayTargetCry')
    return [key === 'PlayUserCry' ? 'user_cry' : 'target_cry', [Number(parts[0]), 0, null, Number(parts[1] || 100), Number(parts[2] || 100)]];
  const set = key.startsWith('Set');
  const property = snake(key.slice(set ? 3 : 4));
  if (set) return [property, [Number(parts[0]), 0, value(parts.slice(1).join(','), property)]];
  return [property, [Number(parts[0]), Number(parts[1]), value(parts[2], property), INTERPOLATIONS[parts[3]] || 'linear']];
}

function files(folder) {
  return readdirSync(folder).flatMap(name => {
    const path = join(folder, name);
    return statSync(path).isDirectory() ? files(path) : path.endsWith('.txt') ? [path] : [];
  });
}

const animations = {move: {}, opp_move: {}, common: {}, opp_common: {}};
const graphics = new Set(), sounds = new Set();
let count = 0;
for (const file of files(join(pack, 'PBS/Animations'))) {
  let animation = null, particle = null;
  const finish = () => {
    if (!animation) return;
    const names = animation.particles.map(p => p.name);
    if (!names.includes('User') && !animation.no_user) animation.particles.push({name: 'User', cmds: {}});
    if (!names.includes('Target') && !animation.no_target) animation.particles.push({name: 'Target', cmds: {}});
    if (!names.includes('SE')) animation.particles.push({name: 'SE', cmds: {}});
    for (const p of animation.particles) {
      if (p.name !== 'SE') {
        p.focus ??= p.name === 'User' ? 'user' : p.name === 'Target' ? 'target' : 'foreground';
        if (p.name === 'User') p.graphic ??= 'USER';
        if (p.name === 'Target') p.graphic ??= 'TARGET';
      }
      for (const list of Object.values(p.cmds)) list.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      if (p.graphic && !/^(USER|TARGET)/.test(p.graphic)) graphics.add(p.graphic);
      if (p.mask_graphic) graphics.add(p.mask_graphic);
      for (const play of p.cmds.se || []) sounds.add(play[2]);
    }
    animation.fps ??= 20;
    const [type, id, version] = animation.id;
    delete animation.id;
    const key = type === 'move' || type === 'opp_move' ? id.toUpperCase() : id;
    (animations[type][key] ||= [])[version] = animation;
    count++;
  };
  for (const line of readFileSync(file, 'utf8').replace(/^﻿/, '').split(/\r?\n/)) {
    if (/^\s*(#|$)/.test(line)) continue;
    let match;
    if ((match = line.match(/^\s*\[\s*(.+?)\s*\]\s*$/))) {
      finish();
      const [type, id, version] = match[1].split(',').map(part => part.trim());
      animation = {id: [snake(type), id, Number(version || 0)], particles: []};
      particle = null;
    } else if ((match = line.match(/^\s*<\s*(.+?)\s*>\s*$/))) {
      particle = {name: match[1], cmds: {}};
      animation.particles.push(particle);
    } else if ((match = line.match(/^\s*(\w+)\s*=\s*(.*)$/))) {
      const [, key, raw] = match;
      if (!particle && GENERAL[key]) animation[GENERAL[key]] = value(raw, '');
      else if (particle && STATIC[key]) {
        const v = value(raw, '');
        particle[STATIC[key]] = ['focus', 'initial_angle', 'emitter_type'].includes(STATIC[key]) ? snake(String(v)) : v;
      } else if (particle && /^(Set|Move|Play)/.test(key)) {
        const [property, cmd] = command(key, raw);
        (particle.cmds[property] ||= []).push(cmd);
      }
    }
  }
  finish();
}

// Only what the animations use, with the folders they're named by ("Screens/rock", "Fire/Ember").
mkdirSync(out, {recursive: true});
let copied = 0, missing = [];
for (const name of graphics) {
  const from = join(pack, 'Graphics/Battle animations', name + '.png');
  if (!existsSync(from)) { missing.push(`graphic ${name}`); continue; }
  const to = join(out, 'graphics', name + '.png');
  mkdirSync(dirname(to), {recursive: true});
  copyFileSync(from, to);
  copied++;
}
for (const name of sounds) {
  const found = ['.ogg', '.wav', '.mp3'].map(ext => join(pack, 'Audio/SE/Anim', name + ext)).find(existsSync)
    ?? (existsSync(join(pack, 'Audio/SE/Anim', name)) ? join(pack, 'Audio/SE/Anim', name) : null);
  if (!found) { missing.push(`sound ${name}`); continue; }
  const to = join(out, 'se', relative(join(pack, 'Audio/SE/Anim'), found));
  mkdirSync(dirname(to), {recursive: true});
  copyFileSync(found, to);
  copied++;
}
writeFileSync(join(out, 'animations.json'), JSON.stringify(animations));
const credits = join(pack, 'Contributions Credits List.txt');
if (existsSync(credits)) copyFileSync(credits, join(root, 'third_party/licenses/Gen9-Animation-Pack-credits.txt'));
console.log(`${count} animations (${Object.keys(animations.move).length} moves, ${Object.keys(animations.common).length} common), ${copied} files copied`);
if (missing.length) console.log('missing:', missing.join(', '));
