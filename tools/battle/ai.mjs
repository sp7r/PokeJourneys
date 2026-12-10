import {moveOptions} from './opponent.mjs';

/**
 * The computer trainer's choices, tuned by skill. A skill is one of the named levels below or an object that
 * overrides some of their knobs ({...SKILLS.normal, mistakes: 0.2}):
 *   mistakes   chance of a plain random move instead of a thought-out one
 *   spread     how far below the best score (about one point per percent of the foe's HP) a move may still be picked
 *   switching  how readily it switches out of a losing matchup (0 never, 1 whenever another Pokémon clearly does better)
 *   foresight  weighs speed, priority and what the foe can do back: KOs before being KO'd, safe set-up, timely healing
 *   knowsSets  reads the foe's real stats, moves, item and ability, as a raid boss or a hard trainer would; otherwise it
 *              estimates them from the species and level and uses only the moves the foe has shown
 * Every random pick comes from the battle's starting seed and its log, never from the simulator's own generator, so
 * the same seed and choices always give the same battle.
 */
export const SKILLS = {
  easy: {mistakes: 0.3, spread: 45, switching: 0, foresight: false, knowsSets: false},
  normal: {mistakes: 0.06, spread: 12, switching: 0.35, foresight: true, knowsSets: false},
  hard: {mistakes: 0, spread: 3, switching: 1, foresight: true, knowsSets: true},
};

export function skillOf(skill) {
  if (!skill) return SKILLS.normal;
  if (typeof skill === 'string') {
    if (!SKILLS[skill]) throw new Error(`Unknown battle skill: ${skill}`);
    return SKILLS[skill];
  }
  return {...SKILLS.normal, ...skill};
}

/** The default skill for a Dome format: raids are hard, everything else normal. */
export function skillFor(format, requested) {
  return skillOf(requested ?? (format?.raid ? 'hard' : 'normal'));
}

/** The choice line for the computer's side (side 1 unless told otherwise). */
export function opponentChoice(battle, skill, sideIndex = 1) {
  const side = battle.sides[sideIndex];
  const request = side.activeRequest;
  if (!request || request.wait) return null;
  if (request.teamPreview) return 'default';
  const ai = new Thinker(battle, side, skillOf(skill));
  const chosen = new Set();
  let special = false;
  const slots = request.forceSwitch || request.active;
  return slots.map((active, i) => {
    if (request.forceSwitch) {
      if (!active) return 'pass';
      const next = ai.replacement(chosen);
      if (!next) return 'pass';
      chosen.add(next.slot);
      return `switch ${next.slot}`;
    }
    const pokemon = side.active[i];
    if (!active || !pokemon || pokemon.fainted) return 'pass';
    const out = !active.trapped && !active.maybeTrapped && ai.switchOut(pokemon, i, chosen);
    if (out) {
      chosen.add(out.slot);
      return `switch ${out.slot}`;
    }
    const options = moveOptions(battle, side, i, request).filter(option => !special || option.modifier !== 'zmove');
    if (!options.length) return 'default';
    const option = ai.pickMove(pokemon, options, i);
    let choice = option.choice;
    if (option.modifier === 'zmove') special = true;
    else if (!special && active.canMegaEvo) { choice += ' mega'; special = true; }
    else if (!special && active.canUltraBurst) { choice += ' ultra'; special = true; }
    return choice;
  }).join(', ');
}

const RECOVERY = new Set(['recover', 'roost', 'softboiled', 'slackoff', 'milkdrink', 'synthesis', 'morningsun', 'moonlight',
  'shoreup', 'healorder', 'wish', 'rest', 'strengthsap']);
const PROTECT = new Set(['protect', 'detect', 'kingsshield', 'spikyshield', 'banefulbunker']);
const SELF_KO = new Set(['explosion', 'selfdestruct', 'memento', 'finalgambit', 'healingwish', 'lunardance']);
const PHAZE = new Set(['roar', 'whirlwind', 'dragontail', 'circlethrow', 'haze', 'clearsmog']);
const HAZARD_LAYERS = {stealthrock: 1, stickyweb: 1, spikes: 3, toxicspikes: 2};
const SCREENS = new Set(['reflect', 'lightscreen', 'auroraveil']);
/** Rough base power for moves whose power the simulator works out during the turn. */
const POWER = {return: 102, frustration: 102, lowkick: 80, grassknot: 80, heavyslam: 80, heatcrash: 80, gyroball: 80,
  electroball: 80, punishment: 60, flail: 60, reversal: 60, magnitude: 70, present: 50, trumpcard: 60, crushgrip: 90,
  wringout: 90, beatup: 40, spitup: 0, naturalgift: 80, fling: 50, hiddenpower: 60};
const IMMUNE_ABILITY = {levitate: 'Ground', flashfire: 'Fire', waterabsorb: 'Water', stormdrain: 'Water', dryskin: 'Water',
  voltabsorb: 'Electric', lightningrod: 'Electric', motordrive: 'Electric', sapsipper: 'Grass'};

class Thinker {
  constructor(battle, side, skill) {
    this.battle = battle;
    this.dex = battle.dex;
    this.side = side;
    this.foeSide = side.foe;
    this.skill = skill;
    // A generator for this decision only: the battle's starting seed, its log so far and the side choosing.
    let h = 0x811c9dc5;
    for (const char of `${JSON.stringify(battle.prngSeed ?? '')}|${battle.log.length}|${battle.turn}|${side.id}`) h = Math.imul(h ^ char.charCodeAt(0), 0x01000193) >>> 0;
    this.state = h || 1;
    this.shown = null;
  }

  random() {
    let x = this.state = (this.state + 0x6d2b79f5) >>> 0;
    x = Math.imul(x ^ x >>> 15, x | 1);
    x ^= x + Math.imul(x ^ x >>> 7, x | 61);
    return ((x ^ x >>> 14) >>> 0) / 2 ** 32;
  }

  // What it can see -----------------------------------------------------------------------------------------------

  own(mon) { return mon.side === this.side; }
  /** Whether its real set is readable: always its own; the foe's only for knowsSets. */
  open(mon) { return this.own(mon) || this.skill.knowsSets; }
  look(mon) { return this.open(mon) ? mon : (mon.illusion || mon); }
  types(mon) { return this.open(mon) ? mon.getTypes() : this.look(mon).species.types; }
  hpFraction(mon) { return mon.hp / mon.maxhp; }

  stat(mon, name) {
    let value;
    if (this.open(mon)) value = mon.storedStats[name];
    else {
      // A Random Battle set's usual spread: 31 IVs and 84 EVs, neutral nature.
      const base = this.look(mon).species.baseStats[name];
      value = Math.floor((2 * base + 31 + 21) * mon.level / 100) + 5;
    }
    const stage = mon.boosts[name] || 0;
    value *= stage >= 0 ? (2 + stage) / 2 : 2 / (2 - stage);
    if (name === 'spe') {
      if (mon.status === 'par') value *= (this.open(mon) && mon.ability === 'quickfeet') ? 1.5 : 0.5;
      if (this.open(mon) && mon.item === 'choicescarf') value *= 1.5;
      if (this.open(mon) && ['chlorophyll'].includes(mon.ability) && this.weather() === 'sunnyday') value *= 2;
      if (this.open(mon) && ['swiftswim'].includes(mon.ability) && this.weather() === 'raindance') value *= 2;
    }
    if (this.open(mon) && name === 'atk' && ['hugepower', 'purepower'].includes(mon.ability)) value *= 2;
    if (this.open(mon) && name === 'atk' && mon.item === 'choiceband') value *= 1.5;
    if (this.open(mon) && name === 'spa' && mon.item === 'choicespecs') value *= 1.5;
    if (this.open(mon) && name === 'spd' && mon.item === 'assaultvest') value *= 1.5;
    if (this.open(mon) && ['def', 'spd'].includes(name) && mon.item === 'eviolite') value *= 1.5;
    return value;
  }

  weather() { return this.battle.field.weather || ''; }

  /** Who moves first in a plain exchange: positive when [a] outspeeds [b]. */
  faster(a, b) {
    const diff = this.stat(a, 'spe') - this.stat(b, 'spe');
    return this.battle.field.pseudoWeather?.trickroom ? -diff : diff;
  }

  /** The foe's moves as far as it can tell: all of them for knowsSets, otherwise the ones shown, or its types' attacks. */
  movesOf(mon) {
    if (this.open(mon)) return mon.moveSlots.map(slot => this.dex.moves.get(slot.id));
    this.shown ||= this.battle.log;
    const name = this.look(mon).name;
    const pattern = new RegExp(`^\\|move\\|${mon.side.id}[a-c]: ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\|([^|]+)`);
    const moves = new Map();
    for (const line of this.shown) {
      const match = pattern.exec(line);
      if (match) { const move = this.dex.moves.get(match[1]); if (move.exists) moves.set(move.id, move); }
    }
    // Nothing shown yet: assume a strong attack of each of its types, on its better attacking side.
    if (moves.size < 2) {
      const species = this.look(mon).species;
      const category = species.baseStats.atk >= species.baseStats.spa ? 'Physical' : 'Special';
      for (const type of this.types(mon)) moves.set(`guess${type}`, {id: `guess${type}`, name: type, type, category, basePower: 85, accuracy: 100, priority: 0, flags: {}});
    }
    return [...moves.values()];
  }

  // Damage --------------------------------------------------------------------------------------------------------

  /** Expected damage of [move] from [user] to [target], as a share of the target's maximum HP (before accuracy). */
  damage(user, target, move, z = false) {
    if (!target || target.fainted || move.category === 'Status') return 0;
    const dex = this.dex;
    const types = this.types(target);
    let type = move.type;
    if (move.id === 'hiddenpower' && this.open(user)) type = user.hpType || type;
    if (!dex.getImmunity(type, types) && !(move.ignoreImmunity === true)) return 0;
    if (this.open(target)) {
      const absorb = IMMUNE_ABILITY[target.ability];
      if (absorb === type && !(absorb === 'Ground' && move.id === 'thousandarrows')) return 0;
      if (type === 'Ground' && target.item === 'airballoon') return 0;
      if (target.ability === 'wonderguard' && dex.getEffectiveness(type, types) <= 0) return 0;
    }
    if (move.ohko) return 1;
    if (move.damage === 'level') return user.level / this.maxHp(target);
    if (typeof move.damage === 'number') return move.damage / this.maxHp(target);
    if (['superfang', 'naturesmadness'].includes(move.id)) return this.hpFraction(target) / 2;
    if (move.id === 'seismictoss' || move.id === 'nightshade') return user.level / this.maxHp(target);
    let power = z ? (move.zMove?.basePower || 100) : move.basePower || POWER[move.id] || 60;
    if (move.id === 'eruption' || move.id === 'waterspout') power = 150 * this.hpFraction(user);
    if (move.id === 'knockoff' && target.item && this.open(target)) power *= 1.5;
    if ((move.id === 'hex' && target.status) || (move.id === 'venoshock' && ['psn', 'tox'].includes(target.status))) power *= 2;
    if (move.id === 'facade' && user.status) power *= 2;
    if (move.id === 'acrobatics' && !user.item && this.open(user)) power *= 2;
    if (move.id === 'storedpower' || move.id === 'powertrip') power = 20 + 20 * Object.values(user.boosts).reduce((a, b) => a + Math.max(0, b), 0);
    if (this.open(user) && user.ability === 'technician' && power <= 60) power *= 1.5;
    const physical = move.category === 'Physical';
    const attack = this.stat(user, move.id === 'bodypress' ? 'def' : physical ? 'atk' : 'spa');
    const defense = this.stat(target, move.overrideDefensiveStat === 'def' || physical ? 'def' : 'spd');
    let damage = Math.floor(Math.floor(Math.floor(2 * user.level / 5 + 2) * power * attack / Math.max(1, defense)) / 50) + 2;
    const userTypes = this.types(user);
    if (userTypes.includes(type)) damage *= this.open(user) && user.ability === 'adaptability' ? 2 : 1.5;
    const effectiveness = 2 ** dex.getEffectiveness(type, types);
    damage *= effectiveness;
    if (physical && user.status === 'brn' && !(this.open(user) && user.ability === 'guts') && move.id !== 'facade') damage *= 0.5;
    const weather = this.weather();
    if (weather === 'sunnyday') damage *= type === 'Fire' ? 1.5 : type === 'Water' ? 0.5 : 1;
    if (weather === 'raindance') damage *= type === 'Water' ? 1.5 : type === 'Fire' ? 0.5 : 1;
    const screens = target.side.sideConditions;
    if ((physical && screens.reflect) || (!physical && screens.lightscreen) || screens.auroraveil) damage *= 0.5;
    if (this.open(user) && user.item === 'lifeorb') damage *= 1.3;
    if (this.open(user) && user.item === 'expertbelt' && effectiveness > 1) damage *= 1.2;
    if (this.open(target) && ['multiscale', 'shadowshield'].includes(target.ability) && target.hp === target.maxhp) damage *= 0.5;
    if (this.open(target) && ['filter', 'solidrock', 'prismarmor'].includes(target.ability) && effectiveness > 1) damage *= 0.75;
    if (this.open(target) && target.ability === 'thickfat' && ['Fire', 'Ice'].includes(type)) damage *= 0.5;
    if (target.volatiles?.substitute && !move.flags?.sound) damage *= 0.25; // it breaks the substitute first
    const hits = Array.isArray(move.multihit) ? (this.open(user) && user.ability === 'skilllink' ? move.multihit[1] : (move.multihit[0] + move.multihit[1]) / 2 + 0.1) : move.multihit || 1;
    return damage * hits * 0.925 / this.maxHp(target);
  }

  maxHp(mon) {
    if (this.open(mon)) return mon.maxhp;
    const base = this.look(mon).species.baseStats.hp;
    return base === 1 ? 1 : Math.floor((2 * base + 31 + 21) * mon.level / 100) + mon.level + 10;
  }

  accuracy(move, user, target) {
    if (move.accuracy === true) return 1;
    let accuracy = move.accuracy / 100;
    if (this.open(user) && user.ability === 'compoundeyes') accuracy *= 1.3;
    if (this.open(user) && user.ability === 'noguard') return 1;
    const stage = (user.boosts.accuracy || 0) - (target?.boosts.evasion || 0);
    accuracy *= stage >= 0 ? (3 + stage) / 3 : 3 / (3 - stage);
    return Math.min(1, accuracy);
  }

  /** The most the foe [from] can take off [to] in one move, as a share of [to]'s maximum HP. */
  threat(from, to) {
    let best = 0;
    for (const move of this.movesOf(from)) best = Math.max(best, this.damage(from, to, move) * this.accuracy(move, from, to));
    return best;
  }

  /** The most [mon] can take off [foe] in one move. */
  reach(mon, foe) {
    let best = 0;
    for (const move of this.movesOf(mon)) best = Math.max(best, this.damage(mon, foe, move) * this.accuracy(move, mon, foe));
    return best;
  }

  foes() { return this.foeSide.active.filter(mon => mon && !mon.fainted); }

  /** How well [mon] at [hp] (share of its HP) does against the foe's active Pokémon: above 0 is winning. */
  matchup(mon, hp = this.hpFraction(mon)) {
    let total = 0;
    const foes = this.foes();
    for (const foe of foes) {
      const dealt = Math.min(1, this.reach(mon, foe) / Math.max(0.01, this.hpFraction(foe)));
      const taken = Math.min(1, this.threat(foe, mon) / Math.max(0.01, hp));
      total += dealt - taken + (this.faster(mon, foe) > 0 ? 0.15 : -0.05);
    }
    return foes.length ? total / foes.length : 0;
  }

  bench(chosen) {
    return this.side.pokemon.map((pokemon, i) => ({pokemon, slot: i + 1}))
      .filter(({pokemon, slot}) => !pokemon.fainted && !pokemon.isActive && !chosen.has(slot));
  }

  // Switching -----------------------------------------------------------------------------------------------------

  /** The Pokémon to send in after a faint: the best matchup when it thinks ahead, otherwise the healthiest. */
  replacement(chosen) {
    const bench = this.bench(chosen);
    if (!bench.length) return null;
    if (!this.skill.foresight) return bench.sort((a, b) => this.hpFraction(b.pokemon) - this.hpFraction(a.pokemon))[0];
    return bench.map(entry => ({...entry, value: this.matchup(entry.pokemon) + 0.2 * this.hpFraction(entry.pokemon)}))
      .sort((a, b) => b.value - a.value)[0];
  }

  /** A switch out of a losing matchup, when one is clearly better and this trainer is the switching kind. */
  switchOut(pokemon, index, chosen) {
    if (!this.skill.switching || !this.skill.foresight) return null;
    const bench = this.bench(chosen);
    if (!bench.length) return null;
    const foes = this.foes();
    if (!foes.length) return null;
    // Never leave when it can finish a foe before being hit.
    for (const foe of foes) {
      const ko = this.reach(pokemon, foe) >= this.hpFraction(foe);
      if (ko && (this.faster(pokemon, foe) > 0 || this.threat(foe, pokemon) < this.hpFraction(pokemon))) return null;
    }
    const current = this.matchup(pokemon);
    if (current > -0.3) return null;
    let best = null;
    for (const entry of bench) {
      // The incoming Pokémon takes the foe's hit on the way in.
      const hit = Math.max(...foes.map(foe => this.threat(foe, entry.pokemon)));
      const hp = this.hpFraction(entry.pokemon) - hit;
      if (hp <= 0.15) continue;
      const value = this.matchup(entry.pokemon, hp) - 0.1;
      if (!best || value > best.value) best = {...entry, value};
    }
    // One that just came in needs a bigger reason to leave again, so two trainers don't trade switches forever.
    const margin = pokemon.activeTurns <= 1 ? 0.9 : 0.55;
    if (!best || best.value - current < margin) return null;
    return this.random() < this.skill.switching ? best : null;
  }

  // Moves ---------------------------------------------------------------------------------------------------------

  pickMove(pokemon, options) {
    if (this.random() < this.skill.mistakes) {
      const plain = options.filter(option => option.modifier !== 'zmove');
      return (plain.length ? plain : options)[Math.floor(this.random() * (plain.length || options.length))];
    }
    const scored = options.map(option => {
      const score = this.score(pokemon, option);
      return {option, score: Number.isFinite(score) ? score : 0};
    });
    const best = Math.max(...scored.map(entry => entry.score));
    const floor = best - this.skill.spread;
    const pool = scored.filter(entry => entry.score >= floor);
    let pick = this.random() * pool.reduce((sum, entry) => sum + (entry.score - floor + 1), 0);
    for (const entry of pool) {
      pick -= entry.score - floor + 1;
      if (pick <= 0) return entry.option;
    }
    return pool[pool.length - 1].option;
  }

  targetsOf(pokemon, option, move) {
    const foes = this.foes();
    const allies = this.side.active.filter(mon => mon && !mon.fainted && mon !== pokemon);
    if (['allAdjacentFoes'].includes(move.target)) return {foes, allies: [], spread: foes.length > 1};
    if (move.target === 'allAdjacent') return {foes, allies, spread: foes.length + allies.length > 1};
    if (option.location < 0) return {foes: [], allies: [this.side.active[-option.location - 1]].filter(Boolean), spread: false};
    const foe = option.location > 0 ? this.foeSide.active[option.location - 1] : foes[0];
    return {foes: foe && !foe.fainted ? [foe] : [], allies: [], spread: false};
  }

  score(pokemon, option) {
    const z = option.modifier === 'zmove';
    // The slot's own move: the request names some by their power ("Return 102", "Hidden Power Fire 60").
    const base = this.dex.moves.get(pokemon.moveSlots[option.slot - 1]?.id || option.name);
    const move = z && base.category !== 'Status' ? {...base, accuracy: true, flags: {}} : base;
    if (move.category === 'Status') return this.support(pokemon, move, option) + (z ? 10 : 0);
    const {foes, allies, spread} = this.targetsOf(pokemon, option, move);
    const foresight = this.skill.foresight;
    const hp = this.hpFraction(pokemon);
    let score = 0;
    for (const foe of foes) {
      const left = this.hpFraction(foe);
      const dealt = this.damage(pokemon, foe, move, z) * (spread ? 0.75 : 1);
      const accuracy = this.accuracy(move, pokemon, foe);
      score += Math.min(dealt, left) * 100 * accuracy;
      if (dealt >= left) {
        let bonus = 40;
        // A KO only counts if it lands before the foe's own finishing blow.
        if (foresight && this.threat(foe, pokemon) >= hp && this.faster(pokemon, foe) < 0 && (move.priority || 0) <= 0) bonus = 10;
        if (foresight && (move.priority || 0) > 0 && this.faster(pokemon, foe) < 0) bonus += 25;
        score += bonus * accuracy;
      }
    }
    for (const ally of allies) score -= Math.min(this.damage(pokemon, ally, move) * 0.75, this.hpFraction(ally)) * 120;
    if (move.recoil) score -= score * move.recoil[0] / move.recoil[1] * (foresight ? 0.5 : 0.2);
    if (move.drain && hp < 1) score += score * move.drain[0] / move.drain[1] * (1 - hp) * 0.8;
    if (move.flags?.charge && !(move.id === 'solarbeam' && this.weather() === 'sunnyday') && !(this.open(pokemon) && pokemon.item === 'powerherb')) score *= 0.5;
    if (move.flags?.recharge) score *= foes.some(foe => this.damage(pokemon, foe, move) >= this.hpFraction(foe)) ? 0.9 : 0.6;
    if (SELF_KO.has(move.id)) score *= hp < 0.3 ? 1 : foresight ? 0.35 : 0.7;
    if (move.selfSwitch && foresight && this.matchup(pokemon) < -0.3) score += 15;
    if (move.secondary?.chance && move.secondary.status && foes.some(foe => !foe.status)) score += move.secondary.chance / 10;
    if (['fakeout', 'firstimpression'].includes(move.id)) score = pokemon.activeTurns <= 1 ? score + 30 : -100;
    if (move.id === 'focuspunch') score *= 0.3;
    if (move.id === 'dreameater' && !foes.some(foe => foe.status === 'slp')) score = -100;
    if (move.id === 'suckerpunch') score *= 0.8;
    if (z) score -= foresight ? 12 : 0; // keeps the Z-Move for a moment where it matters
    if (foes.length === 0 && allies.length === 0) score = -50;
    return score;
  }

  /** Status moves: worth something only when they will do something. */
  support(pokemon, move, option) {
    const foresight = this.skill.foresight;
    const hp = this.hpFraction(pokemon);
    const foes = this.foes();
    const foe = option.location > 0 ? this.foeSide.active[option.location - 1] : foes[0];
    // What the foe takes off each turn, and so how long this Pokémon has.
    const danger = foresight && foe ? Math.max(...foes.map(f => this.threat(f, pokemon))) : 0.3;
    const pressed = foresight && foe && danger >= hp;
    const id = move.id;
    const accuracy = foe ? this.accuracy(move, pokemon, foe) : 1;
    if (move.status && move.target !== 'self') {
      if (!foe || foe.status || foe.volatiles?.substitute || foe.side.sideConditions.safeguard) return -50;
      if (!this.dex.getImmunity(move, this.types(foe))) return -50;
      const types = this.types(foe);
      if (move.status === 'par' && types.includes('Electric')) return -50;
      if (move.status === 'brn' && types.includes('Fire')) return -50;
      if (['psn', 'tox'].includes(move.status) && (types.includes('Poison') || types.includes('Steel'))) return -50;
      if (move.flags?.powder && (types.includes('Grass') || (this.open(foe) && foe.ability === 'overcoat'))) return -50;
      if (this.open(foe) && foe.ability === 'magicbounce') return -50;
      // Sleep Clause: one of its Pokémon already put to sleep by this side.
      if (move.status === 'slp' && this.foeSide.pokemon.some(mon => mon.status === 'slp' && mon.statusState?.source?.side === this.side)) return -50;
      let value = {slp: 60, par: 30, brn: 15, tox: 35, psn: 20}[move.status] || 15;
      if (move.status === 'par' && this.faster(pokemon, foe) < 0) value += 15;
      if (move.status === 'brn' && this.stat(foe, 'atk') > this.stat(foe, 'spa')) value += 25;
      if (pressed) value *= 0.4;
      return value * accuracy;
    }
    if (move.volatileStatus === 'confusion') return foe && !foe.volatiles?.confusion ? 15 * accuracy : -50;
    if (move.volatileStatus === 'leechseed') return foe && !foe.volatiles?.leechseed && !this.types(foe).includes('Grass') ? (pressed ? 8 : 28) * accuracy : -50;
    if (move.volatileStatus === 'substitute') return pokemon.volatiles?.substitute || hp <= 0.5 ? -40 : pressed ? 0 : 22;
    if (PROTECT.has(id)) {
      if (pokemon.volatiles?.stall || PROTECT.has(pokemon.lastMove?.id)) return -50;
      return 8 + (foes.some(f => ['psn', 'tox', 'brn'].includes(f.status) || f.volatiles?.leechseed) ? 15 : 0);
    }
    if (move.heal || RECOVERY.has(id)) {
      const missing = 1 - hp;
      if (hp > 0.75) return -20;
      let value = 75 * missing;
      if (id === 'rest' && pokemon.status) value += 15;
      // Healing that can't outpace the foe's hits only delays the end.
      if (foresight && danger > 0.55) value *= 0.4;
      return value;
    }
    if (move.sideCondition && HAZARD_LAYERS[move.sideCondition] !== undefined) {
      const layers = this.foeSide.sideConditions[move.sideCondition]?.layers ?? (this.foeSide.sideConditions[move.sideCondition] ? 1 : 0);
      if (layers >= HAZARD_LAYERS[move.sideCondition]) return -50;
      const left = this.foeSide.pokemon.filter(mon => !mon.fainted).length - 1;
      return left <= 0 ? -20 : (pressed ? 10 : 38) * left / 5 / (layers + 1);
    }
    if (move.sideCondition && SCREENS.has(id)) return this.side.sideConditions[id] ? -50 : pressed ? 8 : 25;
    if (move.weather) return this.weather() === this.dex.conditions.get(move.weather).id ? -50 : 15;
    if (PHAZE.has(id)) {
      const boosted = foes.some(f => Object.values(f.boosts).reduce((a, b) => a + Math.max(0, b), 0) >= 2);
      return boosted ? 55 : id === 'haze' || id === 'clearsmog' ? -20 : 5;
    }
    if (id === 'rapidspin' || id === 'defog') return Object.keys(this.side.sideConditions).some(key => HAZARD_LAYERS[key] !== undefined) ? 35 : 3;
    if (id === 'painsplit') return foe && this.hpFraction(foe) > hp + 0.2 ? 30 : -20;
    if (id === 'destinybond') return pressed && this.faster(pokemon, foe) > 0 ? 45 : -10;
    if (id === 'trick' || id === 'switcheroo') return this.open(pokemon) && pokemon.item?.startsWith?.('choice') ? 20 : 3;
    if (move.boosts && move.target !== 'self' && move.target !== 'adjacentAllyOrSelf') {
      // Lowering the foe's stats.
      return foe && !foe.volatiles?.substitute ? 8 * accuracy : -20;
    }
    const boosts = move.boosts || move.self?.boosts || (move.target === 'self' ? move.selfBoost?.boosts : null);
    if (boosts) {
      const physical = this.stat(pokemon, 'atk') >= this.stat(pokemon, 'spa');
      let value = 0;
      for (const [stat, amount] of Object.entries(boosts)) {
        if (amount <= 0) continue;
        if ((pokemon.boosts[stat] || 0) >= 2 && foresight) continue;
        if ((pokemon.boosts[stat] || 0) >= 6) continue;
        const useful = stat === 'atk' ? physical : stat === 'spa' ? !physical : stat === 'spe' ? 0.7 : stat === 'def' || stat === 'spd' ? 0.4 : 0.2;
        value += 22 * amount * useful;
      }
      if (!value) return -30;
      if (!foresight) return value;
      // Safe only when it can take two more hits.
      return danger * 2 < hp ? value + 10 : danger < hp ? value * 0.5 : -10;
    }
    return 5;
  }
}
