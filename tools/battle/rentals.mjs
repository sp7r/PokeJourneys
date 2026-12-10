import {Teams} from '@pkmn/sim';

/**
 * Rental teams for battles with a chosen team (Open Singles, level 50): well-known competitive builds, one per style,
 * for players who have no Vault team of their own yet and don't want a Random Battle. Gen 7 sets without Mega Stones or
 * Z-Crystals (the hub's battle screen has no Mega or Z-Move buttons yet). The computer at the Battle Dome uses them too.
 */
export const rentals = [
  {id: 'rain', name: 'Rain Team', style: 'Pelipper brings rain; Swift Swim attackers outspeed everything in it.', team: `
Pelipper @ Damp Rock
Ability: Drizzle
EVs: 248 HP / 252 Def / 8 SpD
Bold Nature
- Scald
- Hurricane
- U-turn
- Roost

Kingdra @ Choice Specs
Ability: Swift Swim
EVs: 4 HP / 252 SpA / 252 Spe
Modest Nature
- Hydro Pump
- Draco Meteor
- Surf
- Ice Beam

Kabutops @ Life Orb
Ability: Swift Swim
EVs: 252 Atk / 4 SpD / 252 Spe
Adamant Nature
- Swords Dance
- Waterfall
- Stone Edge
- Rapid Spin

Seismitoad @ Life Orb
Ability: Swift Swim
EVs: 252 SpA / 4 SpD / 252 Spe
Modest Nature
- Hydro Pump
- Earth Power
- Sludge Wave
- Focus Blast

Ferrothorn @ Leftovers
Ability: Iron Barbs
EVs: 252 HP / 88 Def / 168 SpD
Relaxed Nature
IVs: 0 Spe
- Stealth Rock
- Leech Seed
- Power Whip
- Gyro Ball

Tapu Koko @ Life Orb
Ability: Electric Surge
EVs: 252 SpA / 4 SpD / 252 Spe
Timid Nature
- Thunder
- Dazzling Gleam
- Volt Switch
- U-turn
`},
  {id: 'sun', name: 'Sun Team', style: 'Torkoal brings harsh sunlight; Chlorophyll and Solar Power attackers take over.', team: `
Torkoal @ Heat Rock
Ability: Drought
EVs: 248 HP / 252 Def / 8 SpD
Bold Nature
- Stealth Rock
- Lava Plume
- Rapid Spin
- Yawn

Venusaur @ Life Orb
Ability: Chlorophyll
EVs: 252 SpA / 4 SpD / 252 Spe
Modest Nature
- Growth
- Solar Beam
- Sludge Bomb
- Synthesis

Charizard @ Choice Specs
Ability: Solar Power
EVs: 252 SpA / 4 SpD / 252 Spe
Timid Nature
- Fire Blast
- Solar Beam
- Focus Blast
- Air Slash

Lilligant @ Life Orb
Ability: Chlorophyll
EVs: 252 SpA / 4 SpD / 252 Spe
Modest Nature
- Quiver Dance
- Petal Dance
- Sleep Powder
- Energy Ball

Heatran @ Leftovers
Ability: Flash Fire
EVs: 252 HP / 4 SpA / 252 SpD
Calm Nature
- Magma Storm
- Earth Power
- Taunt
- Toxic

Landorus-Therian @ Choice Scarf
Ability: Intimidate
EVs: 252 Atk / 4 SpD / 252 Spe
Jolly Nature
- Earthquake
- Stone Edge
- U-turn
- Knock Off
`},
  {id: 'sand', name: 'Sand Team', style: 'Tyranitar whips up a sandstorm for Excadrill\'s Sand Rush, with sturdy walls behind them.', team: `
Tyranitar @ Smooth Rock
Ability: Sand Stream
EVs: 252 HP / 252 Atk / 4 SpD
Adamant Nature
- Stealth Rock
- Stone Edge
- Crunch
- Pursuit

Excadrill @ Life Orb
Ability: Sand Rush
EVs: 252 Atk / 4 SpD / 252 Spe
Adamant Nature
- Swords Dance
- Earthquake
- Iron Head
- Rock Slide

Garchomp @ Choice Scarf
Ability: Rough Skin
EVs: 252 Atk / 4 SpD / 252 Spe
Jolly Nature
- Earthquake
- Outrage
- Stone Edge
- Fire Fang

Skarmory @ Leftovers
Ability: Sturdy
EVs: 252 HP / 252 Def / 4 SpD
Impish Nature
- Spikes
- Roost
- Whirlwind
- Brave Bird

Rotom-Wash @ Leftovers
Ability: Levitate
EVs: 252 HP / 252 Def / 4 SpA
Bold Nature
- Volt Switch
- Hydro Pump
- Will-O-Wisp
- Pain Split

Clefable @ Leftovers
Ability: Magic Guard
EVs: 252 HP / 200 Def / 56 SpD
Bold Nature
- Calm Mind
- Moonblast
- Flamethrower
- Soft-Boiled
`},
  {id: 'hail', name: 'Hail Team', style: 'Alolan Ninetales starts a hailstorm and Aurora Veil; Slush Rush and Skill Link sweep through it.', team: `
Ninetales-Alola @ Light Clay
Ability: Snow Warning
EVs: 252 SpA / 4 SpD / 252 Spe
Timid Nature
- Aurora Veil
- Blizzard
- Moonblast
- Freeze-Dry

Sandslash-Alola @ Life Orb
Ability: Slush Rush
EVs: 252 Atk / 4 SpD / 252 Spe
Adamant Nature
- Swords Dance
- Icicle Crash
- Earthquake
- Iron Head

Cloyster @ Focus Sash
Ability: Skill Link
EVs: 252 Atk / 4 SpD / 252 Spe
Jolly Nature
- Shell Smash
- Icicle Spear
- Rock Blast
- Ice Shard

Mamoswine @ Choice Band
Ability: Thick Fat
EVs: 252 Atk / 4 SpD / 252 Spe
Jolly Nature
- Earthquake
- Icicle Crash
- Ice Shard
- Knock Off

Magnezone @ Choice Specs
Ability: Magnet Pull
EVs: 4 HP / 252 SpA / 252 Spe
Modest Nature
- Thunderbolt
- Flash Cannon
- Volt Switch
- Signal Beam

Toxapex @ Black Sludge
Ability: Regenerator
EVs: 252 HP / 252 Def / 4 SpD
Bold Nature
- Scald
- Recover
- Toxic
- Haze
`},
  {id: 'trickroom', name: 'Trick Room Team', style: 'Slow, powerful Pokémon that move first once Trick Room twists the speed order.', team: `
Cresselia @ Mental Herb
Ability: Levitate
EVs: 252 HP / 252 Def / 4 SpA
Relaxed Nature
IVs: 0 Spe
- Trick Room
- Psychic
- Ice Beam
- Moonlight

Porygon2 @ Eviolite
Ability: Trace
EVs: 252 HP / 4 Def / 252 SpA
Quiet Nature
IVs: 0 Spe
- Trick Room
- Tri Attack
- Ice Beam
- Recover

Conkeldurr @ Flame Orb
Ability: Guts
EVs: 252 HP / 252 Atk / 4 SpD
Brave Nature
IVs: 0 Spe
- Mach Punch
- Drain Punch
- Knock Off
- Ice Punch

Rhyperior @ Leftovers
Ability: Solid Rock
EVs: 252 HP / 252 Atk / 4 SpD
Brave Nature
IVs: 0 Spe
- Earthquake
- Stone Edge
- Megahorn
- Ice Punch

Reuniclus @ Life Orb
Ability: Magic Guard
EVs: 252 HP / 252 SpA / 4 SpD
Quiet Nature
IVs: 0 Spe
- Trick Room
- Psychic
- Focus Blast
- Shadow Ball

Marowak-Alola @ Thick Club
Ability: Cursed Body
EVs: 252 HP / 252 Atk / 4 SpD
Brave Nature
IVs: 0 Spe
- Flare Blitz
- Shadow Bone
- Bonemerang
- Swords Dance
`},
  {id: 'offense', name: 'Hyper Offense', style: 'Hazards and a Focus Sash lead, then one fast setup sweeper after another.', team: `
Azelf @ Focus Sash
Ability: Levitate
EVs: 252 Atk / 4 SpA / 252 Spe
Jolly Nature
- Stealth Rock
- Taunt
- Explosion
- Knock Off

Dragonite @ Leftovers
Ability: Multiscale
EVs: 252 Atk / 4 SpD / 252 Spe
Adamant Nature
- Dragon Dance
- Outrage
- Extreme Speed
- Earthquake

Volcarona @ Leftovers
Ability: Flame Body
EVs: 252 SpA / 4 SpD / 252 Spe
Timid Nature
- Quiver Dance
- Fiery Dance
- Bug Buzz
- Giga Drain

Weavile @ Choice Band
Ability: Pressure
EVs: 252 Atk / 4 SpD / 252 Spe
Jolly Nature
- Knock Off
- Icicle Crash
- Ice Shard
- Low Kick

Kartana @ Choice Scarf
Ability: Beast Boost
EVs: 252 Atk / 4 SpD / 252 Spe
Jolly Nature
- Leaf Blade
- Sacred Sword
- Smart Strike
- Knock Off

Gyarados @ Leftovers
Ability: Moxie
EVs: 252 Atk / 4 SpD / 252 Spe
Jolly Nature
- Dragon Dance
- Waterfall
- Bounce
- Earthquake
`},
  {id: 'balance', name: 'Balance Team', style: 'A sturdy core that switches into hits, wears foes down and still hits hard.', team: `
Landorus-Therian @ Leftovers
Ability: Intimidate
EVs: 252 HP / 216 Def / 40 Spe
Impish Nature
- Stealth Rock
- Earthquake
- U-turn
- Knock Off

Toxapex @ Black Sludge
Ability: Regenerator
EVs: 252 HP / 4 Def / 252 SpD
Calm Nature
- Scald
- Recover
- Toxic
- Haze

Heatran @ Leftovers
Ability: Flash Fire
EVs: 252 HP / 4 SpA / 252 SpD
Calm Nature
- Magma Storm
- Earth Power
- Taunt
- Protect

Zapdos @ Leftovers
Ability: Pressure
EVs: 248 HP / 252 Def / 8 Spe
Bold Nature
- Discharge
- Heat Wave
- Roost
- Defog

Tapu Lele @ Choice Specs
Ability: Psychic Surge
EVs: 252 SpA / 4 SpD / 252 Spe
Timid Nature
- Psychic
- Moonblast
- Focus Blast
- Psyshock

Kartana @ Choice Band
Ability: Beast Boost
EVs: 252 Atk / 4 SpD / 252 Spe
Jolly Nature
- Leaf Blade
- Sacred Sword
- Smart Strike
- Knock Off
`},
  {id: 'stall', name: 'Stall Team', style: 'Walls, recovery and poison: outlast the other side one turn at a time.', team: `
Chansey @ Eviolite
Ability: Natural Cure
EVs: 248 HP / 252 Def / 8 SpD
Bold Nature
- Seismic Toss
- Soft-Boiled
- Toxic
- Stealth Rock

Skarmory @ Leftovers
Ability: Sturdy
EVs: 252 HP / 252 Def / 4 SpD
Impish Nature
- Spikes
- Roost
- Whirlwind
- Brave Bird

Toxapex @ Black Sludge
Ability: Regenerator
EVs: 252 HP / 252 Def / 4 SpD
Bold Nature
- Scald
- Recover
- Toxic
- Haze

Quagsire @ Leftovers
Ability: Unaware
EVs: 252 HP / 252 Def / 4 SpD
Impish Nature
- Scald
- Recover
- Earthquake
- Toxic

Gliscor @ Toxic Orb
Ability: Poison Heal
EVs: 244 HP / 248 Def / 16 Spe
Impish Nature
- Earthquake
- Knock Off
- Roost
- Protect

Clefable @ Leftovers
Ability: Unaware
EVs: 252 HP / 252 Def / 4 SpD
Bold Nature
- Moonblast
- Moonlight
- Wish
- Protect
`},
];

/** The list the hub shows: id, name, style and the six species. */
export function rentalList() {
  return rentals.map(({id, name, style, team}) => ({id, name, style, species: Teams.import(team).map(set => set.species)}));
}

/** A chosen team's sets from the server's spec: { rental: id } or { text: a Showdown export of one to six Pokémon }. */
export function teamFrom(spec) {
  if (spec?.rental) return rentalTeam(String(spec.rental));
  const team = typeof spec?.text === 'string' ? Teams.import(spec.text) : null;
  if (!team?.length || team.length > 6) throw new Error('A team is one to six Pokémon.');
  return team;
}

/** A rental team's sets, fresh each time (the battle changes them as it validates and plays). */
export function rentalTeam(id) {
  const rental = rentals.find(entry => entry.id === id);
  if (!rental) throw new Error('That rental team isn\'t available.');
  return Teams.import(rental.team);
}
