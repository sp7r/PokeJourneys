/**
 * The announcer: Pokémon Stadium 2's commentator, voiced from the player's own cartridge. The hub's build exports the
 * clips (tools/hub/announcer/stadium2.js) into the hub data's announcer/ folder with announcer.json, which lists the
 * clips for each cue. No cartridge, no folder: the announcer stays quiet and nothing else changes.
 *
 * cueOf() turns one protocol line into a cue as the playback reads it (playback.mjs, onCue), so a screen hears it
 * in the same order the player sees it. Announcer then decides what is actually said: one clip at a time, and while
 * one plays only the newest cue waits; a cue that is much more important (a faint, the end) cuts a minor one short.
 * The Godot battle screen gets the same cues as {do: 'cue'} steps (tools/battle/qjs/storyboard.mjs) and plays them
 * with hub/victory/scripts/battle/announcer.gd, which follows the same rules.
 *
 * Cues: start; move (any move), move-first (on the first turn), move-strong (100 power or more), move-finish (at a
 * target in the red), move-explosion; switch, switch-drag (Roar, Whirlwind), sendout (a replacement after a faint);
 * crit, supereffective, resisted, immune, miss, fail, ohko, lowhp, endure, faint, selfhit (confusion), protect;
 * status-<brn|par|slp|frz|psn|tox|confusion|attract>, cant-<par|slp|frz|flinch|attract>, cure-<slp|frz|confusion|team>;
 * boost-<stat>, unboost-<stat> (atk, def, spa, spd, spe, accuracy, evasion); weather-<w> and weather-<w>-end
 * (raindance, sunnyday, sandstorm); heal, heal-rest, item-heal, item-cure (berries); substitute, substitute-hit,
 * substitute-end, transform, prepare-<fly|dig>; win, lose, tie.
 * A name's first part is its kind, which sets its priority (CUES).
 */
import {Dex} from '@pkmn/sim';

/** How much each kind of cue matters: a higher one wins over a lower one. */
export const CUES = {
  win: 100, lose: 100, tie: 95,
  faint: 90, ohko: 85, crit: 80, supereffective: 70, immune: 65, miss: 60, lowhp: 55, endure: 55, resisted: 50, protect: 50,
  fail: 45, selfhit: 45, switch: 40, sendout: 40, status: 35, cant: 35, cure: 35, substitute: 35,
  start: 30, weather: 30, heal: 30, item: 30, transform: 30, prepare: 30, boost: 25, unboost: 25, move: 20,
};

/** A move with at least this much power is a powerful attack. */
export const STRONG = 100;

/** Below this share of its HP a Pokémon is in trouble (FireRed's red bar). */
export const LOW_HP = 0.25;

/** A cue that arrived while a clip played is dropped when it has waited longer than this (ms): it's old news. */
export const STALE_MS = 1500;

/** A cue at least this much more important than the clip playing cuts it short instead of waiting. */
export const CUT_IN = 40;

const STATS = new Set(['atk', 'def', 'spa', 'spd', 'spe', 'accuracy', 'evasion']);
const STATUSES = new Set(['brn', 'par', 'slp', 'frz', 'psn', 'tox']);
const WEATHERS = {raindance: 'raindance', sunnyday: 'sunnyday', sandstorm: 'sandstorm'};
const CANT = new Set(['par', 'slp', 'frz', 'flinch', 'attract']);
const HEAL_BERRIES = new Set(['sitrusberry', 'oranberry', 'berryjuice', 'figyberry', 'wikiberry', 'magoberry', 'aguavberry', 'iapapaberry']);
const CURE_BERRIES = new Set(['lumberry', 'cheriberry', 'chestoberry', 'pechaberry', 'rawstberry', 'aspearberry', 'persimberry']);
const PROTECTS = new Set(['protect', 'detect', 'kingsshield', 'spikyshield', 'banefulbunker', 'obstruct', 'silktrap', 'burningbulwark']);
const PREPARES = new Set(['fly', 'dig']);

/**
 * What a line changes that its cue depends on, read before the tracker applies it: a hit's target's HP share
 * ({hp}), whether a send-out replaces a fainted Pokémon ({replacing}), or the weather that is ending ({weather}).
 * Null for other lines.
 */
export function stateBefore(tracker, args) {
  const [type, ident] = args;
  if (type === '-weather') return {weather: tracker.weather};
  if (type === '-damage') {
    const mon = tracker.mon(ident);
    return mon && mon.maxhp ? {hp: mon.hp / mon.maxhp} : null;
  }
  if (type === 'switch' || type === 'drag') {
    const match = /^(p[12])([a-c])/.exec(String(ident || ''));
    const mon = match && tracker.sides[match[1]].slots[match[2].charCodeAt(0) - 97];
    return {replacing: !!mon?.fainted};
  }
  return null;
}

/**
 * The cue for one protocol line, read after the tracker has applied it: {cue, priority, side}, or null. `before` is
 * stateBefore()'s answer for the line. Sides are as drawn: p1 is the player.
 */
export function cueOf({args, kwArgs = {}}, tracker, before = null) {
  const [type] = args;
  const sideOf = ident => String(ident || '').slice(0, 2);
  const cue = (name, side = '') => ({cue: name, priority: CUES[name.split('-')[0]], side});
  const effect = toId(String(args[2] || '').replace(/^(move|ability|item): /i, ''));
  switch (type) {
  case 'start': return cue('start');
  case 'move': {
    // Called and locked-in moves (Metronome, Outrage's later turns) aren't a new decision.
    if (kwArgs.from) return null;
    const move = Dex.moves.get(args[2]);
    const target = tracker.mon(args[3]);
    const side = sideOf(args[1]);
    if (move.id === 'explosion' || move.id === 'selfdestruct') return cue('move-explosion', side);
    if (tracker.turn <= 1) return cue('move-first', side);
    if (target && target.side !== side && target.maxhp && target.hp > 0 && target.hp / target.maxhp < LOW_HP) return cue('move-finish', side);
    if (move.basePower >= STRONG || move.ohko) return cue('move-strong', side);
    return cue('move', side);
  }
  case 'switch': case 'drag':
    // The opening send-outs are the start's.
    if (!(tracker.turn > 0)) return null;
    if (type === 'drag') return cue('switch-drag', sideOf(args[1]));
    return cue(before?.replacing ? 'sendout' : 'switch', sideOf(args[1]));
  case '-crit': return cue('crit', sideOf(args[1]));
  case '-supereffective': return cue('supereffective', sideOf(args[1]));
  case '-resisted': return cue('resisted', sideOf(args[1]));
  case '-immune': return cue('immune', sideOf(args[1]));
  case '-miss': return cue('miss', sideOf(args[1]));
  case '-fail': return kwArgs.from ? null : cue('fail', sideOf(args[1]));
  case '-ohko': return cue('ohko', sideOf(args[1]));
  case '-status':
    if (/^move: Rest$/i.test(String(kwArgs.from || ''))) return cue('heal-rest', sideOf(args[1]));
    return STATUSES.has(args[2]) ? cue(`status-${args[2]}`, sideOf(args[1])) : null;
  case 'cant': return CANT.has(effect) ? cue(`cant-${effect}`, sideOf(args[1])) : null;
  case '-curestatus':
    if (kwArgs.from || kwArgs.silent) return null;
    return effect === 'slp' || effect === 'frz' ? cue(`cure-${effect}`, sideOf(args[1])) : null;
  case '-start':
    if (effect === 'confusion') return kwArgs.fatigue ? null : cue('status-confusion', sideOf(args[1]));
    if (effect === 'attract') return cue('status-attract', sideOf(args[1]));
    return effect === 'substitute' && !kwArgs.from ? cue('substitute', sideOf(args[1])) : null;
  case '-end':
    if (kwArgs.silent) return null;
    if (effect === 'confusion') return cue('cure-confusion', sideOf(args[1]));
    return effect === 'substitute' ? cue('substitute-end', sideOf(args[1])) : null;
  case '-activate':
    if (effect === 'endure') return cue('endure', sideOf(args[1]));
    return effect === 'substitute' && kwArgs.damage ? cue('substitute-hit', sideOf(args[1])) : null;
  // @pkmn/protocol reads "-activate ... move: Protect" as -block.
  case '-block': return PROTECTS.has(effect) ? cue('protect', sideOf(args[1])) : null;
  case '-heal': return kwArgs.from || kwArgs.silent ? null : cue('heal', sideOf(args[1]));
  case '-transform': return cue('transform', sideOf(args[1]));
  case '-prepare': return PREPARES.has(effect) ? cue(`prepare-${effect}`, sideOf(args[1])) : null;
  case '-boost': case '-unboost':
    return STATS.has(args[2]) && Number(args[3]) > 0 ? cue(`${type.slice(1)}-${args[2]}`, sideOf(args[1])) : null;
  case '-weather': {
    if (kwArgs.upkeep) return null;
    if (args[1] === 'none') return WEATHERS[before?.weather] ? cue(`weather-${WEATHERS[before.weather]}-end`) : null;
    const weather = WEATHERS[toId(args[1])];
    return weather ? cue(`weather-${weather}`) : null;
  }
  case '-enditem':
    if (effect === 'focussash') return cue('endure', sideOf(args[1]));
    if (!kwArgs.eat) return null;
    if (HEAL_BERRIES.has(effect)) return cue('item-heal', sideOf(args[1]));
    return CURE_BERRIES.has(effect) ? cue('item-cure', sideOf(args[1])) : null;
  case '-ability': return effect === 'sturdy' && !kwArgs.silent && tracker.turn > 0 ? cue('endure', sideOf(args[1])) : null;
  case '-cureteam': return cue('cure-team', sideOf(args[1]));
  case 'faint': return cue('faint', sideOf(args[1]));
  case '-damage': {
    if (/^confusion$/i.test(String(kwArgs.from || ''))) return cue('selfhit', sideOf(args[1]));
    const mon = tracker.mon(args[1]);
    if (!before || before.hp === undefined || !mon || !mon.maxhp || mon.hp <= 0) return null;
    return before.hp >= LOW_HP && mon.hp / mon.maxhp < LOW_HP ? cue('lowhp', sideOf(args[1])) : null;
  }
  case 'win': return cue(args[1] === tracker.sides.p1.name ? 'win' : 'lose');
  case 'tie': return cue('tie');
  default: return null;
  }
}

function toId(text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

/** The clips a cue can use, from announcer.json: {cues: {crit: ['clip-0912.wav', ...], ...}}. */
export function clipsFor(map, cue) {
  return (map && cue && map.cues?.[cue.cue]) || [];
}

/**
 * Says cues one at a time. `play(file, done)` starts a clip and returns something with stop(); it calls done() when
 * the clip ends. `now()` is a clock in ms; `pick(n)` chooses one of n variants (random by default).
 */
export class Announcer {
  constructor({map, play, now = () => Date.now(), pick = n => Math.floor(Math.random() * n)}) {
    this.map = map;
    this.play = play;
    this.now = now;
    this.pick = pick;
    this.playing = null;  // {cue, handle}
    this.waiting = null;  // {cue, at}
    this.last = {};       // cue name -> the variant said last, so the same line isn't said twice running
  }

  cue(cue) {
    if (!cue || !clipsFor(this.map, cue).length) return;
    if (!this.playing) { this.start(cue); return; }
    if (cue.priority >= this.playing.cue.priority + CUT_IN) {
      this.playing.handle?.stop?.();
      this.playing = null;
      this.waiting = null;
      this.start(cue);
      return;
    }
    // Only the newest cue waits, unless the one already waiting matters more.
    if (!this.waiting || cue.priority >= this.waiting.cue.priority) this.waiting = {cue, at: this.now()};
  }

  start(cue) {
    const clips = clipsFor(this.map, cue);
    let index = clips.length > 1 ? this.pick(clips.length) % clips.length : 0;
    if (clips.length > 1 && index === this.last[cue.cue]) index = (index + 1) % clips.length;
    this.last[cue.cue] = index;
    const playing = {cue, handle: null};
    this.playing = playing;
    playing.handle = this.play(clips[index], () => { if (this.playing === playing) this.finished(); });
  }

  finished() {
    this.playing = null;
    const next = this.waiting;
    this.waiting = null;
    if (next && this.now() - next.at <= STALE_MS) this.start(next.cue);
  }

  /** Silence, for leaving the battle. */
  stop() {
    this.playing?.handle?.stop?.();
    this.playing = null;
    this.waiting = null;
  }
}
