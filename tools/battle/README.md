# Battle Dome

The phone runs Pokémon Showdown through the existing pinned `@pkmn/sim` packages in a WebView. The Dome's practice
desks keep their format selection, optional Vault teams, and rewards.

## The announcer

With the player's Pokémon Stadium 2 cartridge, its announcer calls the battle (hub/victory/README.md says how the
clips are exported into the hub data's `announcer/` folder). `announcer.mjs` turns each protocol line into a cue as
`Playback` reads it (`onCue`), so a cue comes in the order the player sees its event: `start`; `move` (with
`move-first` on the first turn, `move-strong` for 100 power or more, `move-finish` at a target in the red and
`move-explosion`); `switch`, `switch-drag` and `sendout` (a replacement after a faint); `crit`,
`supereffective`, `resisted`, `immune`, `miss`, `fail`, `ohko`, `lowhp` (a hit takes it below a quarter),
`endure`, `faint`, `selfhit` and `protect`; `status-*`, `cant-*` and `cure-*`; `boost-<stat>` and
`unboost-<stat>`; `weather-*` and `weather-*-end`; `heal`, `heal-rest`, `item-heal`, `item-cure`,
`substitute*`, `transform`, `prepare-fly`, `prepare-dig`; and `win`, `lose` or `tie`. A cue's first part is its
kind, which sets its priority (`CUES`). `Announcer` says one clip at a time: while one plays only the newest cue
waits (unless the waiting one matters more) and is dropped after 1.5 s; a cue 40 or more above the one playing cuts
it short, so a faint or the result is never lost behind a minor line. Each cue picks one of its clips at random,
never the same one twice running. The WebView plays them when the app passes a volume (`announcer` in the boot
config); the Godot battle screen gets them as `{do: 'cue'}` steps and plays them with
`hub/victory/scripts/battle/announcer.gd`, which follows the same rules. `test/announcer.test.mjs` covers the
mapping, the scheduling, whole Dome battles and that `tools/hub/announcer/stadium2-us.json` has clips for every cue.

## Battles between players

Accepting a hub battle request opens a casual Random Singles battle on both phones. `battle_start` supplies the
battle ID, four-number seed, local side (0 is p1, 1 is p2), and both player names. `PvpBattle` uses the same Gen 7
Random Battle format as the Dome. The seed supplies both team generators as well as the simulator; neither side
chooses automatically. Playback shows the local side's private channel with its own Pokémon in front.

`PvpBattle.kt` uses the selected server and the signed-in session to post each local choice and long-poll events.
Each player's choice counter starts at 1 and includes forced switches. A failed network submission retries the
same turn before later submissions. Own echoes and duplicate remote events are ignored. Choice and result checks
use the same eight-character FNV-1a hash of the unfiltered simulator log on both phones. Incoming events wait for
current playback to finish. A server end displays its winner and reason; giving up posts a forfeit.

The server referees these battles (`refereed` in `battle_start`): it plays every choice in its own copy first,
refuses one that copy can't take, and its result is the one kept, so the phones' reports change nothing. The hub's
Godot battle screen draws the server's view instead of running a copy (`--pvp=<battle id>`).

Random battles between players don't select Vault Pokémon. Through the Stadium's matchmaking, Casual Open Singles
battles bring a chosen team instead (`PvpBattle` format `open_singles_50`). Neither changes Rating or Experience; a
win through the Stadium's matchmaking gives Battle Points (the server README, "Battle Points").

`node animations.mjs <pack folder>` converts a Pokémon Essentials v22 animation pack (the Gen 9 animation pack:
PBS/Animations, Graphics/Battle animations, Audio/SE/Anim) into the hub's `battle_anims/` (animations.json and only
the graphics and sounds it uses) for the battle screen's `scripts/battle/move_anim.gd`, and copies its credits into
`third_party/licenses`. Run Godot's import (`--headless --path hub/victory --import`) after it, or open the project.

`rentals.mjs` holds the rental teams (Showdown exports of competitive builds: rain, sun, sand, hail, Trick Room,
hyper offense, balance, stall). With a Vault team they battle Open Singles at level 50 (`formats.mjs`
`gen7opensingles50`), where the computer also brings a rental team; the server builds and checks every team
(server README, "Chosen teams"), and the battle service takes one as `{ rental }` or `{ text }`.

From this directory, run `npm test` for simulator, playback, perspective, and relay checks, and `npm run build` to
bundle the WebView assets. Two-phone HTTP and lifecycle behavior still needs device verification.

`node test/server-relay.mjs <server url>` plays a whole battle between two test players through a running server
started with `--dev-signin`, each with its own engine, exchanging only choices as two phones would, and prints the
result both report.

## Battles drawn by the hub

`qjs/service.mjs` runs the same engine as a line service: one JSON command per line in (`dome`, `pvp`, `raid`,
`choose`, `forfeit`, `state`, `hash`; listed at the top of the file), one JSON answer per line out. Each answer
carries the new protocol lines, the state the menus are built from, and the lines as screen steps
(`qjs/storyboard.mjs`): the Dome's own `Playback` run against a recording screen, so the order, grouping and
FireRed-style text are the WebView's. `node qjs/build.mjs [folder]` bundles it into one ES module
(`app/build/generated/battleService/battle-service.js` by default) that runs under QuickJS (`qjs battle-service.js`)
or Node. `node qjs/bench.mjs <qjs or node> <battle-service.js> [battles]` plays whole Dome battles through it and
prints the start-up and per-turn times. QuickJS and Node produce the same battle (`hash`) from the same seed and
choices.

The Godot side is `hub/victory/scenes/battle.tscn` (`scripts/battle/`): one Random Singles Dome battle on a 16:9
screen over the 3D arena (`stage.gd`: Black 2's tournament stage, `interiors/arena-pwt` in the hub data), with
FireRed's healthboxes, text, HP bars, FIGHT/BAG/POKéMON/RUN, moves and the party list from the exported battle art,
and Black 2's tournament music, hit, ball and fainting sounds with the cries (`sounds.gd`, from the hub
data's `music/`; `--sounds=0` turns them off).
On a PC it starts the service itself:

```powershell
node tools/battle/qjs/build.mjs
& $godot --path hub/victory res://scenes/battle.tscn -- --data=C:/Projects/hub-work/victory-island-data --qjs=<qjs.exe or node>
```

`--seed=a,b,c,d` fixes the battle, `--auto` plays it by itself and quits, and `--shots=<folder>` saves the screen
at each choice. Pokémon pictures on a PC are the follower sheets' first frames (`app/src/main/assets/followers`).
With `--server=<url>` (a server started with `--dev-signin`) the battle is played on the server instead, which
referees it (server README, "Battles the server referees"); in the app the scene always uses the server, reached
through the plugin's `live_connect`; `--raid=<raid id>` battles a raid's boss there and `--pvp=<battle id>` plays
this player's side of a battle between players (`node test/pvp-partner.mjs <url>` starts one and plays the other side;
with `--queue` it searches through matchmaking, to be met at the Stadium's matchmaking attendant in the hub).
The service's commands may name a battle (`id`), so one process holds many; a `pvp` battle answers with each side's
own view (`views`). In the app the hub opens this screen over the island (`battle.gd`'s `open_on_server()`, with the hub's own
server session) for Single Battles at the Dome, raids and refereed battles between players. The WebView page is left
for Double and Triple Battles (practice, no Experience) and for battles a server without the battle service relays.

## The computer trainer

`ai.mjs` chooses for the computer's side at a skill: `easy`, `normal` (the Dome's default) or `hard` (raids'
default), or an object of knobs over `normal`: `mistakes` (chance of a random move), `spread` (how far below the best
score a move may still be picked), `switching` (0-1, leaving losing matchups), `foresight` (speed, priority, KO races,
safe set-up and healing) and `knowsSets` (reads the foe's real stats, moves, item and ability instead of estimating
them from species, level and the moves it has shown). Pass it as `randomBattle(mode, format, name, seed, {ai})`, the
`DomeBattle` constructor's last argument, or `"ai"` on the battle service's `dome` command. Its random picks come from
the battle's seed and log, so a seed and its choices always replay the same battle. `node test/ai-duel.mjs hard easy
200` pits two skills against each other in Random Singles with the sides swapped every other battle; at 100 battles
each, hard beat easy 88-12, hard beat normal 63-37 and normal beat easy 82-18, and over 200 against the previous
Dome opponent (always its single best-scored move) hard won 170-30, normal 159-41 and easy 77-123.
