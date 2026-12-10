import {Playback} from '../playback.mjs';
import {Tracker} from '../tracker.mjs';
import {BattleText} from '../text.mjs';
import {Dex} from '@pkmn/sim';

/** The follower sheet name for a National Dex number (FLABEBE.png), as browser.mjs names the Dome's pictures. */
export function spriteName(number) {
  const special = {29: 'NIDORANfE', 32: 'NIDORANmA', 669: 'FLABEBE'};
  return special[number] || Dex.species.all().find(species => species.num === number && species.baseSpecies === species.name)?.name.replace(/[^A-Za-z0-9]/g, '').toUpperCase() || '';
}

/**
 * The Dome's own playback (playback.mjs: FireRed's message order, hit grouping, send-outs and faints) run against a
 * recording screen instead of the WebView's canvas. Every call that would draw becomes one step, which a screen
 * drawn elsewhere (the Godot hub) plays in order:
 *   {do: 'message', text}                 print one message and hold it
 *   {do: 'enter', side, slot, mon, ball}  a Pokémon appears (ball: thrown in by its trainer)
 *   {do: 'recall', side, slot}            it is called back
 *   {do: 'hp', side, slot, hp, maxhp, status}  its HP bar moves to this value
 *   {do: 'status', side, slot, status}    its status icon changes
 *   {do: 'hit', side, slot}               it flickers from a hit
 *   {do: 'move', side, slot, move, type, category, targets: [{side, slot}]}  its move animation
 *   {do: 'faint', side, slot}             it faints
 *   {do: 'effect', name, side, slot}      any other short effect (stat, heal, weather, transform)
 *   {do: 'cue', cue, priority, side}      the announcer's cue for what just happened (tools/battle/announcer.mjs)
 *   {do: 'intro'} {do: 'trainer', side, shown}  {do: 'turn', turn}
 * Sides are 'p1' and 'p2' as the protocol names them; mon is {name, species, number, level, gender, shiny, hp, maxhp, status, sprite}.
 */
export class Storyboard {
  constructor(names) {
    this.tracker = new Tracker();
    this.steps = [];
    const steps = this.steps;
    const visuals = {p1: [], p2: []};
    const at = visual => ({side: visual.side, slot: visual.slot});
    const mon = visual => {
      const m = visual.mon;
      return m && {name: m.name, species: m.species, number: m.number, level: m.level, gender: m.gender, shiny: m.shiny,
        hp: m.hp, maxhp: m.maxhp || 100, status: m.status || '', sprite: spriteName(m.number)};
    };
    const scene = {
      message: {lines: [], chars: 0},
      trainers: {p1: {shown: false}, p2: {shown: false}},
      wrap: text => [text],
      visual(side, slot) { return visuals[side][slot] ||= {side, slot, mon: null, hp: 0, shown: false}; },
      async introSlide() { steps.push({do: 'intro'}); },
      async trainerLeaves(side) { scene.trainers[side].shown = false; steps.push({do: 'trainer', side, shown: false}); },
      async trainerReturns(side) { scene.trainers[side].shown = true; steps.push({do: 'trainer', side, shown: true}); },
      async sendOut(visual, ball) { visual.shown = true; visual.hp = visual.mon?.hp ?? 0; steps.push({do: 'enter', ...at(visual), mon: mon(visual), ball}); },
      async recall(visual) { visual.shown = false; steps.push({do: 'recall', ...at(visual)}); },
      async flicker(visual) { steps.push({do: 'hit', ...at(visual)}); },
      async faint(visual) { visual.shown = false; steps.push({do: 'faint', ...at(visual)}); },
    };
    const effect = name => async (visual) => { if (visual?.side) steps.push({do: 'effect', name, ...at(visual)}); else steps.push({do: 'effect', name}); };
    const effects = {
      async move(move, user, targets) {
        steps.push({do: 'move', ...at(user), move: move.name, type: move.type, category: move.category, targets: targets.map(at)});
      },
      async impact() {},
      async status(status, visual) { steps.push({do: 'effect', name: status, ...at(visual)}); },
      stat: async (visual, up) => steps.push({do: 'effect', name: up ? 'stat-up' : 'stat-down', ...at(visual)}),
      heal: effect('heal'),
      transform: effect('transform'),
      weather: async name => steps.push({do: 'effect', name: `weather-${name}`}),
    };
    const clock = {skipped: false, now: 0, async tween(ms, step) { step(1); }, async wait() {}};
    this.playback = new Playback({scene, clock, tracker: this.tracker, effects,
      text: new BattleText(this.tracker, names), onTurn: turn => steps.push({do: 'turn', turn}),
      onCue: cue => steps.push({do: 'cue', ...cue})});
    // Messages come out whole; the screen that draws them does the wrapping and the typing.
    this.playback.message = async text => {
      if (!text || text === this.playback.lastMessage) return;
      this.playback.lastMessage = text;
      steps.push({do: 'message', text});
    };
    // HP and status changes: the value the bar settles on.
    this.playback.drain = async visual => {
      const m = visual.mon;
      if (!m || visual.hp === m.hp) return;
      visual.hp = m.hp;
      steps.push({do: 'hp', ...at(visual), hp: m.hp, maxhp: m.maxhp || 100, status: m.status || ''});
    };
    const read = this.playback.read.bind(this.playback);
    this.playback.read = entry => {
      const type = entry.args[0];
      const messages = read(entry);
      if (type === '-status' || type === '-curestatus') {
        const m = this.tracker.mon(entry.args[1]);
        if (m) steps.push({do: 'status', side: m.side, slot: m.slot, status: m.status || ''});
      }
      return messages;
    };
  }

  /** The steps for these protocol lines (one turn, or the battle's opening). */
  async play(lines) {
    this.steps.length = 0;
    await this.playback.run(lines);
    return this.steps.splice(0);
  }
}
