import {Dex, Teams, TeamValidator} from '@pkmn/sim';
import {TeamGenerators} from '@pkmn/randoms';
import {rentals, rentalTeam} from './rentals.mjs';

Teams.setGeneratorFactory(TeamGenerators);

// The computer trainer's choices, tuned by skill, live in ai.mjs.
export {opponentChoice, SKILLS, skillFor} from './ai.mjs';

const littleCup = [
  ['Mienfoo', 'Regenerator', 'Eviolite', ['Drain Punch', 'Knock Off', 'U-turn', 'Fake Out']],
  ['Pawniard', 'Defiant', 'Eviolite', ['Knock Off', 'Iron Head', 'Sucker Punch', 'Stealth Rock']],
  ['Staryu', 'Natural Cure', 'Eviolite', ['Scald', 'Psychic', 'Recover', 'Rapid Spin']],
  ['Foongus', 'Regenerator', 'Eviolite', ['Spore', 'Giga Drain', 'Sludge Bomb', 'Synthesis']],
  ['Abra', 'Magic Guard', 'Focus Sash', ['Psychic', 'Dazzling Gleam', 'Shadow Ball', 'Protect']],
  ['Mudbray', 'Stamina', 'Eviolite', ['Earthquake', 'Heavy Slam', 'Rock Slide', 'Close Combat']],
].map(([species, ability, item, moves]) => ({species, name: species, ability, item, moves, level: 5, nature: 'Serious',
  evs: {hp: 76, atk: Dex.species.get(species).baseStats.atk > Dex.species.get(species).baseStats.spa ? 196 : 0,
    def: 0, spa: Dex.species.get(species).baseStats.atk > Dex.species.get(species).baseStats.spa ? 0 : 196, spd: 0, spe: 236}}));

/** Build opponents from Showdown's competitive random sets, then enforce the chosen format on the whole team. */
export function opponentTeam(format, seed) {
  const validator = new TeamValidator(format.battleFormat || format.id);
  if (format.adjustLevel) {
    // A chosen-team battle (Open Singles, level 50): the computer brings one of the rental teams.
    const team = rentalTeam(rentals[(seed?.[0] ?? Math.floor(Math.random() * 0x10000)) % rentals.length].id);
    const errors = validator.validateTeam(team);
    if (errors) throw new Error(errors.join('\n'));
    for (const set of team) set.level = format.adjustLevel;
    return team;
  }
  if (format.id === 'gen7lc') {
    const team = structuredClone(littleCup);
    const errors = validator.validateTeam(team);
    if (errors) throw new Error(errors.join('\n'));
    return team;
  }
  const team = [];
  const species = new Set();
  const items = new Set();
  const source = format.generation === 6 ? 'gen6randombattle' : 'gen7randombattle';
  const generator = Teams.getGenerator(source, seed);
  for (let attempt = 0; attempt < 160 && team.length < 6; attempt++) {
    for (const set of generator.getTeam()) {
      const mon = structuredClone(set);
      mon.level = format.level;
      const base = Dex.species.get(mon.species).baseSpecies;
      if (species.has(base) || (format.generation === 6 && mon.item && items.has(mon.item))) continue;
      if (validator.validateSet(mon, {})) continue;
      team.push(mon);
      species.add(base);
      if (mon.item) items.add(mon.item);
      if (team.length === 6) {
        if (!validator.validateTeam(structuredClone(team))) return team;
        team.pop();
        species.delete(base);
        items.delete(mon.item);
      }
    }
  }
  throw new Error('Could not prepare a legal opponent. Please try again.');
}

export function moveOptions(battle, side, index, request) {
  const active = request.active?.[index];
  const pokemon = side.active[index];
  if (!active || !pokemon || pokemon.fainted) return [];
  const options = [];
  for (const [i, move] of active.moves.entries()) {
    if (move.disabled || move.pp === 0) continue;
    const variants = [{name: move.move, suffix: '', target: move.target}];
    const z = active.canZMove?.[i];
    if (z) variants.push({name: z.move, suffix: ' zmove', target: z.target});
    for (const variant of variants) {
      let targets = [{location: 0, name: ''}];
      if (side.active.length > 1 && ['normal', 'any', 'adjacentAlly', 'adjacentAllyOrSelf', 'adjacentFoe'].includes(variant.target)) {
        targets = [];
        for (const targetSide of [side.foe, side]) for (const [slot, target] of targetSide.active.entries()) {
          if (!target || target.fainted) continue;
          const location = targetSide === side ? -(slot + 1) : slot + 1;
          if (battle.validTargetLoc(location, pokemon, variant.target)) targets.push({location, name: (targetSide === side ? target : target.illusion || target).name});
        }
      }
      for (const target of targets) options.push({name: variant.name, type: battle.dex.moves.get(variant.name).type,
        pp: move.pp, maxpp: move.maxpp, slot: i + 1, target: variant.target,
        targetName: target.name, location: target.location, modifier: variant.suffix.trim(),
        choice: `move ${i + 1}${target.location ? ` ${target.location}` : ''}${variant.suffix}`});
    }
  }
  return options;
}
