## A Battle Dome singles battle drawn by the hub instead of the WebView: a 16:9 battle screen of 320x180 pixels, scaled
## up whole, over a 3D arena (scripts/battle/stage.gd: Black 2's Pokémon World Tournament stage), with the Pokémon's
## pictures standing on its ring and FireRed's healthboxes, textbox (its middle stretched to the wider screen), message,
## FIGHT/BAG/POKéMON/RUN and move views and party list, playing the steps the simulator service sends (tools/battle/qjs/storyboard.mjs) and sending back the
## player's choices, with the moves', statuses' and weather's animations (move_anim.gd). The counterpart of
## tools/battle/scene.mjs, playback.mjs and menu.mjs.
## The battle is played on the server (scripts/battle/link.gd), or, on a PC without --server, by a local service.
##   godot --path hub/victory res://scenes/battle.tscn -- --data=<hub data> [--server=<url> | --qjs=<qjs.exe>] [--seed=1,2,3,4]
## --name=<trainer>, --format=<Dome format id, default gen7randombattle>, --ai=easy|normal|hard (the foe's skill;
## local battles only, as the server picks its own; --seed too), --auto (picks moves itself, hurries every
## message and quits when the battle ends, for checks) and --shots=<folder> (saves the screen at each choice).
## --announcer=<0-100> sets the announcer's volume (Pokémon Stadium 2's voice, when the hub data has its clips in
## announcer/: scripts/battle/announcer.gd); in the app it follows the ANNOUNCER setting, elsewhere it defaults to 100.
## --sounds=<0-100> sets the volume of the music, cries and hits (scripts/battle/sounds.gd; default 100).
## On the server, --raid=<raid id> battles that raid's boss instead, and --pvp=<battle id> plays this player's side of
## a battle between players the server started (battle_start).
## The hub opens it over the island with open() (the raid captain, raid.gd): the same arguments without the command
## line, the hub's own server session, and finished in place of quitting.
extends Node2D

signal finished

## Opens the screen over [host] (the hub's main.gd), on the server with the hub's own session (others.gd), and waits
## until the player leaves it; false when there's no server session to play on. The app then brings the server's
## Experience, wallet and bag over (server_changed).
static func open_on_server(host: Node, settings: Dictionary) -> bool:
	var session: Array = host.others.session()
	if session.is_empty(): return false
	if not settings.has("pvp") and host.others.matchmaking.get("searching", false): host.others.unqueue()
	var given := settings.duplicate()
	if not given.has("data"): given.data = OverworldSprite.data_root
	given.server = session[0]
	given.session = session[1]
	var locked: bool = host.player.locked
	host.player.locked = true
	await open(host, given)
	host.player.locked = locked
	if Engine.has_singleton("PokeJourneys"): Engine.get_singleton("PokeJourneys").server_changed()
	return true

## Opens the screen over [host] and waits until the player leaves it. The hub's song pauses for the battle's own.
static func open(host: Node, settings: Dictionary) -> void:
	var music = host.get("music")
	var paused: bool = music is AudioStreamPlayer and music.playing
	if paused: music.stream_paused = true
	var layer := CanvasLayer.new()
	layer.layer = 100
	var black := ColorRect.new()
	black.color = Color.BLACK
	black.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	layer.add_child(black)
	var screen: Node = load("res://scenes/battle.tscn").instantiate()
	screen.args = settings
	screen.embedded = true
	layer.add_child(screen)
	host.add_child(layer)
	await screen.finished
	layer.queue_free()
	if paused and is_instance_valid(music): music.stream_paused = false

const Art = preload("res://scripts/battle/art.gd")
const Link = preload("res://scripts/battle/link.gd")
const MoveAnim = preload("res://scripts/battle/move_anim.gd")
const Announcer = preload("res://scripts/battle/announcer.gd")
const Stage = preload("res://scripts/battle/stage.gd")
const Sounds = preload("res://scripts/battle/sounds.gd")
const W := 320
const H := 180
const FIELD := 132  # the textbox below it, 48 rows as in FireRed
const GBA_W := 240  # FireRed's screen: its textbox art is this wide, its field this tall
const GBA_FIELD := 112
const WIDER := W - GBA_W
## Where each textbox view's second box starts in FireRed's art (the message view has one): the first box's middle is
## stretched by WIDER and the rest moved over.
const SPLITS := {"message": GBA_W, "action": 120, "move": 160}
## The battle screen's pixels per tile of the arena that make a picture's pixel one of the screen's (Gen 9 Pack pictures
## at their original size stand about a Pokémon's height on the ring).
const PICTURE_TILE := 56.0
const ACTIONS := ["FIGHT", "BAG", "POKéMON", "RUN"]
## Each side's healthbox: FireRed's, at its corner of the wider screen.
const PLACES := {"p1": {"box": "singles-player", "at": [206, 88]}, "p2": {"box": "singles-opponent", "at": [11, 8]}}

var art := Art.new()
var anim := MoveAnim.new()
var link: Node
var announcer: Node
var sounds: Node
var stage: SubViewport
var args := {}
var embedded := false  # opened over the hub (open()): finished instead of quitting
var state := {}
var visuals := {"p1": {}, "p2": {}}
var lines: Array = []  # the textbox's current two lines
var chars := 0  # how many of their characters are shown
var mode := "message"  # message, action, moves, party, ended
var cursor := 0
var move_cursor := 0
var party_cursor := 0
var playing := false
var _hurry := false
var _sent_at := 0
var _shots := 0
var _rng := RandomNumberGenerator.new()
var _result := {}  # the server's verdict once its battle ends: outcome, experience, battlePoints, reason, details (a raid's)
var _queue: Array = []  # answers still to play, the first one playing

func _ready() -> void:
	RenderingServer.set_default_clear_color(Color.BLACK)
	if not embedded:
		for argument in OS.get_cmdline_user_args():
			var kv := argument.trim_prefix("--").split("=", true, 1)
			args[kv[0]] = kv[1] if kv.size() > 1 else ""
	var root: String = args.get("data", OS.get_environment("JOURNEYS_HUB_DATA"))
	if root.is_empty(): root = ProjectSettings.globalize_path("user://hub-data")
	var followers := root.path_join("followers")
	if not DirAccess.dir_exists_absolute(followers):
		followers = ProjectSettings.globalize_path("res://").path_join("../../app/src/main/assets/followers").simplify_path()
	stage = Stage.new()
	stage.sway = not args.has("auto")
	add_child(stage)
	stage.setup(root)
	get_viewport().size_changed.connect(_fit)
	_fit()
	art.changed.connect(queue_redraw)
	if not art.load_from(root, followers):
		_show(["FireRed's battle art is missing from %s." % root])
		mode = "ended"
		return
	announcer = Announcer.new()
	announcer.verbose = args.has("auto")
	add_child(announcer)
	announcer.setup(root, _announcer_volume())
	sounds = Sounds.new()
	sounds.verbose = args.has("auto")
	add_child(sounds)
	sounds.setup(root, int(args.get("sounds", 100)))
	link = Link.new()
	add_child(link)
	link.reply.connect(_on_reply)
	link.failed.connect(_on_failed)
	if link.start(args): _begin()

func _on_failed(text: String) -> void:
	printerr(text)
	_show([text])
	mode = "ended"

func _fit() -> void:
	var size := get_viewport_rect().size
	var factor: float = max(1.0, floor(min(size.x / W, size.y / H)))
	scale = Vector2(factor, factor)
	position = ((size - Vector2(W, H) * factor) / 2).floor()
	# The arena fills the whole window, at the window's own resolution.
	stage.resize(Rect2(-position / factor, size / factor), _pixels())

## The window's pixels to each of the battle screen's (the project scales its 1280x720 canvas to the window).
func _pixels() -> float:
	return scale.x * get_viewport().get_final_transform().get_scale().x

func _process(_delta: float) -> void:
	if stage.sway: queue_redraw()

func _begin() -> void:
	var numbers: Array = []
	if args.has("seed"):
		for value in String(args.seed).split(","): numbers.append(int(value) & 0xffff)
	if numbers.size() != 4:
		_rng.randomize()
		numbers = [_rng.randi() & 0xffff, _rng.randi() & 0xffff, _rng.randi() & 0xffff, _rng.randi() & 0xffff]
	_rng.seed = hash(numbers)
	visuals = {"p1": {}, "p2": {}}
	sounds.music(Sounds.THEME)
	_show(["Preparing the battle…"])
	mode = "message"
	if args.has("pvp"): _send({"cmd": "pvp", "battle": args.pvp})
	elif args.has("raid"): _send({"cmd": "raid", "raid": int(args.raid)})
	else:
		var command := {"cmd": "dome", "mode": "practice", "format": args.get("format", "gen7randombattle"), "name": args.get("name", "Red"), "seed": numbers, "ai": args.get("ai", "normal")}
		# Opened over the hub with a chosen team (teams.gd), which the server builds and checks.
		if args.get("team") is Dictionary: command.team = args.team
		_send(command)

func _send(command: Dictionary) -> void:
	_sent_at = Time.get_ticks_msec()
	link.send(command)

## Answers are played one after another: in a battle between players they also come while a turn is still shown.
func _on_reply(answer: Dictionary) -> void:
	_queue.append(answer)
	if _queue.size() > 1: return
	while not _queue.is_empty():
		await _play(_queue[0])
		_queue.pop_front()

func _play(answer: Dictionary) -> void:
	var round_trip := Time.get_ticks_msec() - _sent_at
	if not answer.get("ok", false):
		if args.has("auto"):
			printerr("battle: ", answer.get("error", ""))
			get_tree().quit(1)
			return
		await _say(String(answer.get("error", "Something went wrong.")))
		# A battle that couldn't start has nothing to play: say why and let the player leave (or try again).
		if state.is_empty():
			mode = "ended"
			_show([String(answer.get("error", "The battle couldn't start.")), "A: back." if embedded else "Esc: quit."])
			return
		_ask()
		return
	state = answer.state
	_result = answer.get("result", {})
	print("turn %d: simulator %d ms, round trip %d ms, %d lines, %d steps" % [state.turn, answer.get("ms", 0), round_trip, answer.lines.size(), answer.steps.size()])
	playing = true
	for step in answer.steps: await _step(step)
	playing = false
	_ask()

# Playback ------------------------------------------------------------------------------------------------------------

func _step(step: Dictionary) -> void:
	var side: String = step.get("side", "")
	var visual: Dictionary = visuals.get(side, {}) if side != "" else {}
	match step.do:
		"message": await _say(step.text)
		"enter":
			visuals[side] = {"mon": step.mon, "hp": float(step.mon.hp), "shown": true, "alpha": 0.0, "drop": 0.0, "blink": false, "dx": 0.0}
			var entered: Dictionary = visuals[side]
			if step.get("ball", false): sounds.effect("ball-open")
			await _tween(250, func(t: float): entered.alpha = t)
			sounds.cry(step.mon)
		"recall":
			if visual.is_empty(): return
			await _tween(200, func(t: float): visual.alpha = 1.0 - t)
			visual.shown = false
		"hp":
			if visual.is_empty(): return
			var from: float = visual.hp
			var to := float(step.hp)
			visual.mon.maxhp = step.maxhp
			visual.mon.status = step.status
			var pixels: float = abs(to - from) / max(1.0, float(step.maxhp)) * 48.0
			await _tween(clampi(int(pixels * 28), 250, 1400), func(t: float): visual.hp = lerpf(from, to, t))
			visual.mon.hp = step.hp
		"status":
			if not visual.is_empty(): visual.mon.status = step.status
		"hit":
			if visual.is_empty(): return
			sounds.hit()
			await _tween(400, func(t: float): visual.blink = int(t * 6) % 2 == 0 and t < 1.0)
			visual.blink = false
		"move":
			if visual.is_empty(): return
			sounds.moved()
			var targets: Array = step.get("targets", [])
			var target: String = String(targets[0].side) if not targets.is_empty() else ""
			var self_target := target == "" or target == side
			if anim.available():
				# Its own animation, or one of the same type and kind (move_anim.gd); a move on the user is its own
				# target, as Essentials plays those.
				var animation := anim.for_move(String(step.move), String(step.get("type", "Normal")), String(step.get("category", "Status")), self_target, side == "p2")
				await anim.play(self, animation, side, side if self_target else target, _geometry())
			else:
				# The user steps toward its target and back.
				var toward := 1.0 if side == "p1" else -1.0
				await _tween(240, func(t: float): visual.dx = toward * 6.0 * sin(t * PI))
		"faint":
			if visual.is_empty(): return
			# Its cry, lower, then it drops.
			sounds.cry(visual.mon, true)
			await _wait(400)
			sounds.effect("faint")
			await _tween(300, func(t: float): visual.drop = t)
			visual.shown = false
		"effect":
			var animation := anim.for_effect(String(step.get("name", ""))) if anim.available() else {}
			if animation.is_empty() or (side != "" and visual.is_empty()):
				await _wait(150)
				return
			# As Essentials plays common animations: the Pokémon it happens to is both user and target.
			await anim.play(self, animation, side, side, _geometry())
		"intro": await _wait(300)
		"cue":
			announcer.cue(step)
			sounds.cue(step)

## The announcer's volume, 0 (off) to 100: --announcer, else the app's setting, else full.
func _announcer_volume() -> int:
	if args.has("announcer"): return int(args.announcer)
	if Engine.has_singleton("PokeJourneys"): return int(Engine.get_singleton("PokeJourneys").announcer_volume())
	return 100

## Show a message two lines at a time, typed out (16 ms a character) and held for a second; A or B hurries it.
func _say(text: String) -> void:
	var wrapped := _wrap(text)
	for start in range(0, wrapped.size(), 2):
		lines = wrapped.slice(start, start + 2)
		var total := 0
		for line in lines: total += line.length()
		chars = 0
		_hurry = false
		await _tween(total * 16, func(t: float): chars = total if _hurry else int(ceil(total * t)))
		chars = total
		_hurry = false
		await _wait(500 if start + 2 < wrapped.size() else 1000, true)

func _show(text_lines: Array) -> void:
	lines = text_lines.slice(0, 2)
	chars = 1 << 30
	queue_redraw()

func _wrap(text: String) -> Array:
	var font := art.font("normal")
	var width := 224 + WIDER - 4
	var out := []
	for paragraph in text.split("\n"):
		var line := ""
		for word in paragraph.split(" "):
			var next := word if line.is_empty() else line + " " + word
			if not line.is_empty() and (font.measure(next) if font else next.length() * 6) > width:
				out.append(line)
				line = word
			else: line = next
		if not line.is_empty(): out.append(line)
	return out

func _tween(ms: int, apply: Callable) -> void:
	if args.has("auto"): ms = 0
	var start := Time.get_ticks_msec()
	while true:
		var t := 1.0 if ms <= 0 else clampf(float(Time.get_ticks_msec() - start) / ms, 0.0, 1.0)
		apply.call(t)
		queue_redraw()
		if t >= 1.0: return
		await get_tree().process_frame

func _wait(ms: int, skippable := false) -> void:
	if args.has("auto"): return
	var start := Time.get_ticks_msec()
	while Time.get_ticks_msec() - start < ms:
		if skippable and _hurry: break
		await get_tree().process_frame
	_hurry = false

# Choices -------------------------------------------------------------------------------------------------------------

func _slot() -> Dictionary:
	var slots: Array = state.get("slots", [])
	return slots[0] if not slots.is_empty() else {}

func _ask() -> void:
	if state.get("ended", false):
		mode = "ended"
		var won: bool = state.get("won", false)
		sounds.music(Sounds.WON if won else "")
		var reward := ""
		if int(_result.get("experience", 0)) > 0: reward = " +%d EXP." % int(_result.experience)
		if int(_result.get("battlePoints", 0)) > 0: reward += " +%d BP." % int(_result.battlePoints)
		var details = _result.get("details")
		if details is Dictionary and details.has("dealt"):
			reward = " %d%% damage dealt." % int(details.dealt)
			var rewarded = details.get("rewarded")
			if rewarded is Dictionary and int(rewarded.get("battlePoints", 0)) > 0: reward += " +%d BP." % int(rewarded.battlePoints)
		var again := "" if args.has("pvp") or embedded else " A: again."
		_show([("You won!" + reward if won else "The battle is over." + reward) + again, "A: back." if embedded else "Esc: quit."])
	elif state.get("wait", false) or _slot().is_empty():
		# A battle between players: the other side is still choosing; its answer comes by itself.
		mode = "message"
		_show(["Waiting for %s…" % String(state.get("opponent", {}).get("name", "the other trainer"))])
		return
	elif _slot().get("forceSwitch", false):
		mode = "party"
		party_cursor = _first_party_choice()
	else:
		mode = "action"
	queue_redraw()
	if args.has("shots"): await _shot()
	if args.has("auto"): _auto.call_deferred()

func _choose(choice: String) -> void:
	mode = "message"
	_show([])
	_send({"cmd": "choose", "choice": choice, "sequence": int(state.sequence)})

## --auto: a random usable move, or the healthiest Pokémon when one must come in; a new battle once this one ends.
func _auto() -> void:
	if mode == "ended":
		get_tree().quit()
		return
	if mode == "party":
		_choose("switch %d" % (_first_party_choice() + 1))
		return
	var moves: Array = _slot().get("moves", []).filter(func(m): return m.modifier == "")
	if args.has("shots"):
		mode = "moves"
		move_cursor = _rng.randi() % max(1, _slot().get("known", []).size())
		queue_redraw()
		await _shot()
	_choose(moves[_rng.randi() % moves.size()].choice if not moves.is_empty() else "default")

func _first_party_choice() -> int:
	var best := -1
	var team: Array = state.player.team
	for i in team.size():
		if _can_switch(team[i]) and (best < 0 or float(team[i].hp) / team[i].maxhp > float(team[best].hp) / team[best].maxhp): best = i
	return max(best, 0)

func _can_switch(mon: Dictionary) -> bool:
	return not mon.fainted and not mon.active

func _unhandled_input(event: InputEvent) -> void:
	if event.is_echo() or not event.is_pressed(): return
	var accept := event.is_action("interact")
	var back := event.is_action("run")
	if embedded: get_viewport().set_input_as_handled()
	if not embedded and (event.is_action("quit") or (event is InputEventKey and event.physical_keycode == KEY_ESCAPE)):
		get_tree().quit()
		return
	if playing or mode == "message":
		if accept or back: _hurry = true
		return
	var dx := int(event.is_action("move_right")) - int(event.is_action("move_left"))
	var dy := int(event.is_action("move_down")) - int(event.is_action("move_up"))
	match mode:
		"ended":
			if embedded and (accept or back): finished.emit()
			elif accept and not args.has("pvp"): _begin()
		"action":
			if dx != 0: cursor ^= 1
			if dy != 0: cursor ^= 2
			if accept: _act(cursor)
		"moves":
			var known: Array = _slot().get("known", [])
			if dx != 0 and (move_cursor ^ 1) < known.size(): move_cursor ^= 1
			if dy != 0 and (move_cursor ^ 2) < known.size(): move_cursor ^= 2
			if back: mode = "action"
			if accept and move_cursor < known.size(): _pick_move(known[move_cursor])
		"party":
			var team: Array = state.player.team
			var forced: bool = _slot().get("forceSwitch", false)
			var rows := team.size() + (0 if forced else 1)
			if dy != 0: party_cursor = posmod(party_cursor + dy * 2, rows)
			if dx != 0: party_cursor = posmod(party_cursor + dx, rows)
			if back and not forced: mode = "action"
			if accept:
				if party_cursor >= team.size(): mode = "action"
				elif _can_switch(team[party_cursor]): _choose("switch %d" % team[party_cursor].slot)
	queue_redraw()

func _act(index: int) -> void:
	match ACTIONS[index]:
		"FIGHT":
			mode = "moves"
			move_cursor = 0
		"BAG":
			mode = "message"
			await _say("Items can’t be used in the BATTLE DOME.")
			mode = "action"
		"POKéMON":
			mode = "party"
			party_cursor = 0
		"RUN":
			mode = "message"
			_show([])
			_send({"cmd": "forfeit"})

func _pick_move(known: Dictionary) -> void:
	for option in _slot().get("moves", []):
		if int(option.slot) == int(known.slot) and option.modifier == "":
			_choose(option.choice)
			return
	mode = "message"
	await _say("There’s no PP left for this move!" if int(known.pp) == 0 else "This move can’t be used!")
	mode = "moves"
	queue_redraw()

func _shot() -> void:
	await RenderingServer.frame_post_draw
	var folder: String = args.shots
	DirAccess.make_dir_recursive_absolute(folder)
	get_viewport().get_texture().get_image().save_png(folder.path_join("%03d-%s.png" % [_shots, mode]))
	_shots += 1

# Drawing -------------------------------------------------------------------------------------------------------------

func _draw() -> void:
	if art.ui.is_empty():
		draw_rect(Rect2(0, 0, W, H), Color8(40, 80, 107))
		_draw_message()
		return
	draw_texture_rect(stage.get_texture(), stage.canvas, false)
	for side in ["p2", "p1"]: _draw_shadow(side)
	# The Pokémon and any animation's sprites, back to front (Essentials' depths: the foe 900, the player's 1100).
	var layers: Array = []
	for side in ["p2", "p1"]:
		var depth := 1100.0 if side == "p1" else 900.0
		if anim.battlers.get(side, {}).has("z"): depth = float(anim.battlers[side].z)
		layers.append({"z": depth, "mon": side})
	for sprite in anim.drawables(): layers.append({"z": float(sprite.z), "sprite": sprite})
	layers.sort_custom(func(a, b): return a.z < b.z)
	for layer in layers:
		if layer.has("mon"): _draw_mon(layer.mon)
		else: anim.draw(self, layer.sprite)
	for side in ["p2", "p1"]: _draw_healthbox(side)
	match mode:
		"action": _draw_actions()
		"moves": _draw_moves()
		"party":
			_draw_box("message")
			_print("B_WIN_MSG", "Choose a POKéMON.")
			_draw_party()
		_: _draw_message()

func _draw_mon(side: String) -> void:
	var visual: Dictionary = visuals[side]
	if visual.is_empty() or not visual.shown or visual.blink: return
	var spot := _spot(side)
	var size: float = spot.size
	var mon: Dictionary = visual.mon
	var picture := art.picture(mon, side == "p1")
	var tint := Color(1, 1, 1, visual.alpha)
	var x: float = spot.base.x + visual.dx
	if picture.is_empty():
		var box := 40.0 * size
		var top: float = spot.base.y - box
		draw_rect(Rect2(x - box / 2, top + visual.drop * box, box, box * (1.0 - visual.drop)), Color(0.3, 0.3, 0.35, 0.6 * visual.alpha))
		var small := art.font("small")
		if small: small.draw(self, String(mon.species).to_upper().left(8), x - box / 2, top + 10, {"fg": [255, 255, 255], "shadow": [60, 60, 60]})
		return
	var texture: Texture2D = picture.texture
	var picture_size := texture.get_size()
	var drawn := picture_size * size
	var top := _snap(_top(side, mon, picture, spot))
	var left := _snap(x - drawn.x / 2)
	# During an animation: where it moves the Pokémon, its size, angle, see-through and colour (move_anim.gd).
	if anim.battlers.has(side):
		var battler: Dictionary = anim.battlers[side]
		if battler.get("visible", true):
			anim.draw_battler(self, texture, Vector2(left + drawn.x / 2, top + drawn.y), battler, Rect2(Vector2.ZERO, picture_size), visual.alpha, size)
		return
	# Fainting: the picture sinks below its ground line and is cut off there.
	var shown_rows: float = round(picture_size.y * (1.0 - visual.drop))
	draw_texture_rect_region(texture, Rect2(left, top + (picture_size.y - shown_rows) * size, drawn.x, shown_rows * size),
		Rect2(0, 0, picture_size.x, shown_rows), tint)

## Where [side]'s Pokémon stands on the screen ("base", stage.gd) and how big its picture's pixels are drawn ("size"):
## its size on the ring, rounded to whole pixels of the window so every picture stays crisp.
func _spot(side: String) -> Dictionary:
	var at: Dictionary = stage.spot(side)
	var pixels := _pixels()
	return {"base": at.base, "size": maxf(1.0, round(at.tile / PICTURE_TILE * pixels)) / pixels}

## The top of the picture, whose lowest painted row stands on its spot; a floating foe (FireRed's elevation for it) higher.
func _top(side: String, mon: Dictionary, picture: Dictionary, spot: Dictionary) -> float:
	var lift := 0.0
	if side == "p2":
		var coords: Dictionary = art.ui.get("monCoords", {}).get(str(int(mon.number)), {})
		lift = float(coords.get("enemyElevation", 0))
	return spot.base.y - (float(picture.bottom) + 1.0 + lift) * float(spot.size)

## A position on the battle screen at the window's nearest pixel.
func _snap(value: float) -> float:
	var pixels := _pixels()
	return round(value * pixels) / pixels

## A soft shadow on the ring under each Pokémon, fading as it fades or faints.
func _draw_shadow(side: String) -> void:
	var visual: Dictionary = visuals[side]
	if visual.is_empty() or not visual.shown: return
	var spot := _spot(side)
	var radius := 18.0 * float(spot.size)
	var strength := 0.35 * float(visual.alpha) * (1.0 - float(visual.drop))
	if anim.battlers.has(side) and not anim.battlers[side].get("visible", true): strength = 0.0
	if strength <= 0.0: return
	draw_set_transform(spot.base + Vector2(visual.dx, 0), 0.0, Vector2(1.0, 0.3))
	draw_circle(Vector2.ZERO, radius, Color(0, 0, 0, strength))
	draw_set_transform(Vector2.ZERO, 0.0, Vector2.ONE)

## Where each side's Pokémon is for an animation: its picture's centre, the base it stands on, its pictures, and how big
## its pixels are drawn (effects around it are drawn that much bigger or smaller too).
func _geometry() -> Dictionary:
	var result := {}
	for side in ["p1", "p2"]:
		var spot := _spot(side)
		var info := {"center": spot.base - Vector2(0, 24.0 * spot.size), "base": spot.base, "front": null, "back": null, "scale": spot.size}
		var visual: Dictionary = visuals.get(side, {})
		if not visual.is_empty():
			var mon: Dictionary = visual.mon
			var picture := art.picture(mon, side == "p1")
			if not picture.is_empty():
				var top := _top(side, mon, picture, spot)
				info.center = Vector2(spot.base.x + visual.dx, top + picture.texture.get_height() * spot.size / 2.0)
			info.front = art.picture(mon, false).get("texture")
			info.back = art.picture(mon, true).get("texture")
		result[side] = info
	return result

func _draw_healthbox(side: String) -> void:
	var visual: Dictionary = visuals[side]
	if visual.is_empty() or not visual.shown: return
	var place: Dictionary = PLACES[side]
	var info: Dictionary = art.ui.get("healthboxes", {}).get(place.box, {})
	var image := art.get_texture(info.get("file", "")) if not info.is_empty() else null
	var x: float = place.at[0]
	var y: float = place.at[1]
	var mon: Dictionary = visual.mon
	var small := art.font("small")
	if not image or not small:
		_frame(x, y, 104, 30)
		_hp_bar(x + 40, y + 20, visual.hp, mon.maxhp)
		return
	draw_texture(image, Vector2(x, y))
	var nick: Dictionary = info.nickname
	var level: Dictionary = info.level
	draw_rect(Rect2(x + nick.x, y + 5, level.x - nick.x, 11), _rgb(nick.colors.bg))
	var label := String(mon.name).to_upper()
	while label.length() > 1 and small.measure(label) > level.x - nick.x - 8: label = label.left(-1)
	var end: float = x + nick.x + small.draw(self, label, x + nick.x, y + nick.y, nick.colors)
	if mon.gender in ["M", "F"] and info.has("gender"):
		var symbol: Dictionary = info.gender.female if mon.gender == "F" else info.gender.male
		small.draw(self, symbol.glyph, end, y + info.gender.y, symbol)
	var digits := str(int(mon.level))
	var level_x: float = x + level.x + 5 * (3 - digits.length())
	small.draw_glyph(self, "Lv", level_x, y + level.y, level.colors)
	small.draw(self, digits, level_x + float(level.get("labelAdvance", 8)), y + level.y, level.colors)
	_hp_bar(x + info.hpBar.x, y + info.hpBar.rows[0], visual.hp, mon.maxhp)
	var numbers = info.get("hpNumbers")
	if numbers is Dictionary:
		var current := str(int(ceil(max(0.0, visual.hp))))
		small.draw(self, current.lpad(3) + "/", x + numbers.current.x, y + numbers.current.y, numbers.colors)
		small.draw(self, str(int(mon.maxhp)).lpad(3), x + numbers.maximum.x, y + numbers.maximum.y, numbers.colors)
	var status: String = String(mon.get("status", "")).to_upper()
	if status == "TOX": status = "PSN"
	var icons: Dictionary = art.ui.get("status", {}).get("icons", {})
	var sheet := art.get_texture("status.png")
	if icons.has(status) and sheet and info.has("status"):
		var icon: Dictionary = icons[status]
		draw_texture_rect_region(sheet, Rect2(x + info.status.x, y + info.status.y, icon.width, icon.height), Rect2(icon.x, icon.y, icon.width, icon.height))

## FireRed's HP bar: whole pixels of 48, coloured by how many are filled (over 24 green, over 9 yellow, else red).
func _hp_bar(x: float, y: float, hp: float, maxhp: float) -> void:
	var bars: Dictionary = art.ui.get("bars", {}).get("hp", {})
	var length := int(bars.get("length", 48))
	var pixels := int(floor(max(0.0, hp) * length / max(1.0, maxhp)))
	if hp > 0: pixels = max(1, pixels)
	var thresholds: Dictionary = bars.get("thresholds", {})
	var color := "green" if pixels > int(thresholds.get("greenAbovePixels", 24)) else ("yellow" if pixels > int(thresholds.get("yellowAbovePixels", 9)) else "red")
	var rows: Array = bars.get(color, [{"fill": [112, 248, 168], "empty": [80, 104, 88]}])
	for i in rows.size():
		draw_rect(Rect2(x, y + i, length, 1), _rgb(rows[i].empty))
		draw_rect(Rect2(x, y + i, pixels, 1), _rgb(rows[i].fill))

func _window(window: String) -> Dictionary:
	return art.ui.get("textbox", {}).get("windows", {}).get(window, {})

## A BG0 window's rectangle on screen (tools/battle/scene.mjs windowRect), moved with its box on the wider textbox
## (_draw_box): one in a first box's stretched middle by as much as that point stretches, later ones by WIDER.
func _window_rect(window: String) -> Rect2:
	var info := _window(window)
	if info.is_empty(): return Rect2()
	var top := int(info.tilemapTop)
	var view := "message" if window == "B_WIN_MSG" else ("move" if top >= 40 else ("action" if top >= 20 else "message"))
	var scroll: int = 0 if view == "message" else (160 if view == "action" else 320)
	var split: int = SPLITS[view]
	var x := int(info.tilemapLeft) * 8
	if x >= split - 16: x += WIDER
	elif x > 16: x = 16 + roundi((x - 16) * float(split - 32 + WIDER) / (split - 32))
	return Rect2(x, top * 8 - scroll + FIELD - GBA_FIELD, int(info.width) * 8, int(info.height) * 8)

func _print(window: String, text: String, dx := 0, dy := 0, limit := 1 << 30, colors := {}) -> void:
	var info := _window(window)
	if info.is_empty(): return
	var font := art.font("small" if info.font == "FONT_SMALL" else "normal")
	if not font: return
	var rect := _window_rect(window)
	font.draw(self, text, rect.position.x + info.x + dx, rect.position.y + info.y + dy, colors if not colors.is_empty() else info.colors, limit)

func _fill(window: String) -> void:
	var info := _window(window)
	if not info.is_empty(): draw_rect(_window_rect(window), _rgb(info.fillRgb))

## BG0 at its scroll for the view (message 0, commands 160, moves 320); its bottom 48 rows are the textbox. FireRed's
## is 240 wide: the left edge as it is, the first box's middle stretched by WIDER (plain rows of colour), the rest moved
## over (SPLITS).
func _draw_box(view: String) -> void:
	var image := art.get_texture("textbox.png")
	var scroll: Dictionary = art.ui.get("textbox", {}).get("scrollY", {"message": 0, "action": 160, "move": 320})
	var rows := H - FIELD
	if not image:
		draw_rect(Rect2(0, FIELD, W, rows), Color8(40, 80, 107))
		return
	var y: float = float(scroll.get(view, 0)) + GBA_FIELD
	var split: int = SPLITS.get(view, GBA_W)
	draw_texture_rect_region(image, Rect2(0, FIELD, 16, rows), Rect2(0, y, 16, rows))
	draw_texture_rect_region(image, Rect2(16, FIELD, split - 32 + WIDER, rows), Rect2(16, y, split - 32, rows))
	draw_texture_rect_region(image, Rect2(split - 16 + WIDER, FIELD, GBA_W - split + 16, rows), Rect2(split - 16, y, GBA_W - split + 16, rows))

func _draw_message() -> void:
	_draw_box("message")
	var remaining := chars
	for i in lines.size():
		_print("B_WIN_MSG", lines[i], 0, i * 16, remaining)
		remaining -= String(lines[i]).length()

func _draw_actions() -> void:
	_draw_box("action")
	var visual: Dictionary = visuals.p1
	var label := String(visual.mon.name).to_upper() if not visual.is_empty() else "POKéMON"
	_print("B_WIN_ACTION_PROMPT", "What will")
	_print("B_WIN_ACTION_PROMPT", "%s do?" % label, 0, 16)
	_fill("B_WIN_ACTION_MENU")
	var rect := _window_rect("B_WIN_ACTION_MENU")
	for i in 4:
		_print("B_WIN_ACTION_MENU", ACTIONS[i], (i % 2) * 56, (i / 2) * 16)
	_cursor(rect.position.x - 8 + (cursor % 2) * 56, rect.position.y + (cursor / 2) * 16)

func _draw_moves() -> void:
	_draw_box("move")
	var known: Array = _slot().get("known", [])
	var names := ["B_WIN_MOVE_NAME_1", "B_WIN_MOVE_NAME_2", "B_WIN_MOVE_NAME_3", "B_WIN_MOVE_NAME_4"]
	for i in 4:
		_fill(names[i])
		_print(names[i], String(known[i].name).to_upper() if i < known.size() else "-")
	var chosen := _window_rect(names[move_cursor])
	_cursor(chosen.position.x - 8, chosen.position.y)
	for window in ["B_WIN_PP", "B_WIN_PP_REMAINING", "B_WIN_MOVE_TYPE"]: _fill(window)
	if move_cursor >= known.size(): return
	var move: Dictionary = known[move_cursor]
	var colors := _pp_colors(int(move.pp), int(move.maxpp))
	_print("B_WIN_PP", "PP", 0, 0, 1 << 30, colors)
	_print("B_WIN_PP_REMAINING", "%s/%s" % [str(int(move.pp)).lpad(2), str(int(move.maxpp)).lpad(2)], 0, 0, 1 << 30, colors)
	_print("B_WIN_MOVE_TYPE", "TYPE/%s" % String(move.type).to_upper())

## FireRed's PP colours as PP runs out (scene.mjs ppColors).
func _pp_colors(current: int, most: int) -> Dictionary:
	var states: Array = art.ui.get("textbox", {}).get("palettes", {}).get("ppStates", [])
	if states.is_empty() or most <= 0: return {}
	var value := 3
	if current == most: value = 3
	elif most <= 2: value = 3 if current > 1 else 2 - current
	elif most <= 7: value = 3 if current > 2 else 2 - current
	elif current == 0: value = 2
	elif current <= most / 4: value = 1
	elif current > most / 2: value = 3
	else: value = 0
	for entry in states:
		if int(entry.state) == value: return entry
	return {}

func _cursor(x: float, y: float) -> void:
	var image := art.get_texture("cursor.png")
	if image: draw_texture(image, Vector2(x, y))
	elif art.font("normal"): art.font("normal").draw(self, "▶", x, y + 2, {"fg": [74, 74, 74], "shadow": [214, 214, 206]})

## The party for switching, in FireRed menu windows over the field (scene.mjs drawParty).
func _draw_party() -> void:
	var small := art.font("small")
	var normal := art.font("normal")
	if not small or not normal: return
	var dark := {"fg": [74, 74, 74], "shadow": [214, 214, 206]}
	var dim := {"fg": [160, 160, 160], "shadow": [224, 224, 216]}
	var team: Array = state.player.team
	var width := W / 2
	var height := FIELD / 3
	for i in team.size():
		var mon: Dictionary = team[i]
		var x := (i % 2) * width
		var y := (i / 2) * height
		_frame(x, y, width, height)
		var colors := dark if _can_switch(mon) else dim
		if i == party_cursor: normal.draw(self, "▶", x + 4, y + 5, dark)
		var label := String(mon.name).to_upper()
		while label.length() > 1 and small.measure(label) > width - 60: label = label.left(-1)
		small.draw(self, label, x + 14, y + 4, colors)
		small.draw(self, "Lv%d" % int(mon.level), x + width - 34, y + 4, colors)
		_hp_bar(x + 14, y + 22, mon.hp, max(1, mon.maxhp))
		var status := "FNT" if mon.fainted else String(mon.status).to_upper()
		small.draw(self, "%d/%d %s" % [int(mon.hp), int(mon.maxhp), status], x + 66, y + 17, colors)
	if not _slot().get("forceSwitch", false):
		var x := W - 64
		_frame(x - 8, FIELD + 8, 68, 32)
		if party_cursor == team.size(): normal.draw(self, "▶", x - 3, FIELD + 17, dark)
		normal.draw(self, "CANCEL", x + 6, FIELD + 17, dark)

## FireRed's menu window frame (8x8 corner, edge and fill tiles), tiled, never stretched.
func _frame(x: float, y: float, w: float, h: float) -> void:
	if not art.menu:
		draw_rect(Rect2(x, y, w, h), Color8(248, 248, 248))
		draw_rect(Rect2(x + 0.5, y + 0.5, w - 1, h - 1), Color8(80, 96, 112), false)
		return
	var tile := 8
	for row in range(0, int(h), tile):
		for column in range(0, int(w), tile):
			var sx := 0 if column == 0 else (2 if column + tile >= w else 1)
			var sy := 0 if row == 0 else (2 if row + tile >= h else 1)
			var dx: float = x + w - tile if column + tile >= w else x + column
			var dy: float = y + h - tile if row + tile >= h else y + row
			draw_texture_rect_region(art.menu, Rect2(dx, dy, tile, tile), Rect2(sx * tile, sy * tile, tile, tile))

static func _rgb(rgb: Array) -> Color:
	return Color8(int(rgb[0]), int(rgb[1]), int(rgb[2]))
