extends RefCounted
## Move animations on the hub's battle screen: Pokémon Essentials v22 animations (res://battle_anims/animations.json,
## made by tools/battle/animations.mjs from the Gen 9 animation pack, credited in CREDITS.md), played the way
## Essentials' AnimationPlayer does (BattleAnimationPlayer.rb): particles whose properties change by keyframes, each
## placed relative to its focus (the user, the target, both, or the screen), emitters that spawn particles as they
## go, and sound effects. Drawn by the battle screen in the same pass as the Pokémon, sorted by depth (z), so effects
## can pass behind or in front of them. Essentials draws at twice FireRed's size, so distances from a Pokémon are
## halved; distances between user and target stay fractions of the gap between them, as in Essentials.
## Not drawn: masks, tiled graphics and additive/subtractive blending (drawn normally); tone is approximated.

const DATA := "res://battle_anims/animations.json"
const ROOT := "res://battle_anims/"
const SCALE := 0.5  # Essentials' battlers are twice FireRed's size: so are distances from them and its effect graphics
const SCREEN_SCALE := 320.0 / 512.0  # Essentials' 512x288 field (above its message box) onto the 320x180 battle screen
const SEPARATION := [200.0, -200.0, -100.0]  # user to target, in the animation's coordinates (x, y, z)
const SCREEN := ["foreground", "midground", "background"]
const WITH_USER := ["user", "user_position", "user_and_target", "user_position_and_target", "user_and_target_position",
	"user_position_and_target_position", "user_side_foreground", "user_side_background", "non_user_side_foreground",
	"non_user_side_background", "user_and_other_side"]
const WITH_TARGET := ["target", "target_position", "user_and_target", "user_position_and_target",
	"user_and_target_position", "user_position_and_target_position", "target_side_foreground", "target_side_background"]
const WITH_BOTH := ["user_and_target", "user_position_and_target", "user_and_target_position", "user_position_and_target_position"]
const BATTLER_GRAPHICS := ["USER", "USER_OPP", "USER_FRONT", "USER_BACK", "TARGET", "TARGET_OPP", "TARGET_FRONT", "TARGET_BACK"]
const EMITTER_PARTICLE := ["frame", "frame2", "blending", "blending2", "flip", "flip2", "x", "x2", "y", "y2", "r", "theta", "z", "z2",
	"spawn_x_offset", "spawn_x_multiplier", "spawn_y_offset", "spawn_y_multiplier", "spawn_r_offset", "spawn_r_multiplier",
	"spawn_theta_offset", "radius_x", "radius_y", "radius_z", "zoom_x", "zoom_x2", "zoom_y", "zoom_y2", "angle", "angle2",
	"visible", "opacity", "opacity2", "color", "color2", "tone", "tone2", "invert_color", "invert_color2", "mask_blending",
	"mask_opacity", "mask_x", "mask_y", "mask_zoom_x", "mask_zoom_y"]
const DEFAULTS := {"x": 0, "y": 0, "r": 0, "theta": 0, "z": 0, "zoom_x": 100, "zoom_y": 100, "angle": 0, "flip": false,
	"visible": false, "opacity": 255, "color": "00000000", "tone": "+00+00+00+00", "invert_color": false, "frame": 0, "blending": 0,
	"x2": 0, "y2": 0, "z2": 0, "zoom_x2": 100, "zoom_y2": 100, "angle2": 0, "flip2": false, "opacity2": 0, "color2": "00000000",
	"tone2": "+00+00+00+00", "invert_color2": false, "frame2": 0, "blending2": 0,
	"emitter_x": 0, "emitter_y": 0, "emitter_r": 0, "emitter_theta": 0, "emitting": false,
	"spawn_x": 0, "spawn_x_range": 0, "spawn_y": 0, "spawn_y_range": 0, "spawn_r": 0, "spawn_r_range": 0, "spawn_theta": 0, "spawn_theta_range": 0,
	"emit_speed": 0, "emit_speed_range": 0, "emit_direction": 0, "emit_direction_range": 0, "emit_gravity": 0, "emit_gravity_range": 0,
	"emit_deceleration": 0, "emit_deceleration_range": 0, "emit_radius_x_range": 0, "emit_radius_y_range": 0, "emit_radius_z_range": 0,
	"emit_period_x": 100, "emit_period_x_range": 0, "emit_period_y": 100, "emit_period_y_range": 0, "emit_period_z": 100, "emit_period_z_range": 0,
	"emit_clockwise": false, "emit_x_multiplier": 100, "emit_y_multiplier": 100, "emit_z_offset": 0, "emit_zoom_range": 0,
	"emit_zoom_multiplier": 100, "emit_zoom_x_range": 0, "emit_zoom_y_range": 0, "emit_angle_offset": 0, "emit_opacity_multiplier": 100,
	"spawn_x_offset": 0, "spawn_x_multiplier": 100, "spawn_y_offset": 0, "spawn_y_multiplier": 100, "spawn_r_offset": 0,
	"spawn_r_multiplier": 100, "spawn_theta_offset": 0, "radius_x": 0, "radius_y": 0, "radius_z": 0}
## For a move without an animation of its own: one of the same type, by kind (physical, special, or a status move
## on the user or on the target).
const STAND_INS := {
	"Bug": ["FURYCUTTER", "BUGBUZZ", "QUIVERDANCE", "SCARYFACE"], "Dark": ["BITE", "DARKPULSE", "HONECLAWS", "SCARYFACE"],
	"Dragon": ["DRAGONCLAW", "DRAGONRAGE", "DRAGONDANCE", "SCARYFACE"], "Electric": ["THUNDERPUNCH", "THUNDERSHOCK", "CHARGE", "THUNDERWAVE"],
	"Fairy": ["DAZZLINGGLEAM", "FAIRYWIND", "MOONLIGHT", "DAZZLINGGLEAM"], "Fighting": ["KARATECHOP", "AURASPHERE", "BULKUP", "SCARYFACE"],
	"Fire": ["FIREPUNCH", "EMBER", "WORKUP", "INCINERATE"], "Flying": ["WINGATTACK", "GUST", "ROOST", "GUST"],
	"Ghost": ["ASTONISH", "SHADOWBALL", "GRUDGE", "GRUDGE"], "Grass": ["VINEWHIP", "RAZORLEAF", "GROWTH", "COTTONGUARD"],
	"Ground": ["SANDTOMB", "MUDSLAP", "WORKUP", "SPIKES"], "Ice": ["ICEPUNCH", "ICEBEAM", "MIST", "ICYWIND"],
	"Normal": ["TACKLE", "SWIFT", "HARDEN", "GROWL"], "Poison": ["POISONSTING", "SLUDGE", "ACIDARMOR", "TOXICSPIKES"],
	"Psychic": ["ZENHEADBUTT", "CONFUSION", "CALMMIND", "HYPNOSIS"], "Rock": ["ROCKTHROW", "POWERGEM", "ROCKPOLISH", "ROCKSLIDE"],
	"Steel": ["IRONHEAD", "MIRRORSHOT", "IRONDEFENSE", "IRONHEAD"], "Water": ["CRABHAMMER", "WATERGUN", "AQUARING", "BUBBLE"],
}
## The battle's effects (storyboard.mjs) and the common animations that show them.
const COMMON := {"brn": "Burn", "par": "Paralysis", "psn": "Poison", "tox": "Poison", "slp": "Sleep", "frz": "Frozen",
	"confusion": "Confusion", "stat-up": "StatUp", "stat-down": "StatDown", "heal": "HealthUp", "weather-raindance": "Rain",
	"weather-sunnyday": "Sun", "weather-sandstorm": "Sandstorm", "weather-hail": "Hail"}

var data := {}
var sprites: Array = []  # every drawable particle sprite (non-battler) of the animation playing
var battlers := {}  # side -> what the animation does to that Pokémon: {dx, dy, zoom_x, zoom_y, angle, mirror, visible, opacity, color, z}
var _rng := RandomNumberGenerator.new()
var _textures := {}
var _silhouettes := {}
var _host: Node2D
var _geometry := {}  # side -> {center, base, front, back}, from the battle screen

func _init() -> void:
	_rng.randomize()
	var text := FileAccess.get_file_as_string(DATA)
	var parsed = JSON.parse_string(text) if not text.is_empty() else null
	if parsed is Dictionary: data = parsed

func available() -> bool:
	return not data.is_empty()

## The animation for a move: its own (the foe's version for the foe's side, if it has one) or a stand-in.
func for_move(move: String, type: String, category: String, self_target: bool, foe: bool) -> Dictionary:
	var id := move.to_upper().replace(" ", "").replace("-", "").replace("'", "").replace(".", "")
	for key in ([["opp_move", id], ["move", id]] if foe else [["move", id]]):
		var found = data.get(key[0], {}).get(key[1])
		if found is Array and not found.is_empty() and found[0] is Dictionary: return found[0]
	var stand_ins: Array = STAND_INS.get(type, STAND_INS.Normal)
	var pick: String = stand_ins[0 if category == "Physical" else 1 if category == "Special" else 2 if self_target else 3]
	var stand_in = data.get("move", {}).get(pick, data.get("move", {}).get("TACKLE"))
	return stand_in[0] if stand_in is Array and not stand_in.is_empty() else {}

func for_effect(name: String) -> Dictionary:
	var found = data.get("common", {}).get(COMMON.get(name, ""))
	return found[0] if found is Array and not found.is_empty() and found[0] is Dictionary else {}

## Plays [animation] with [user] and [target] sides ("p1" is the player's, drawn from behind; "" for none), redrawing
## [host] each frame. [geometry]: each side's sprite centre, its base (platform) and its front and back textures.
func play(host: Node2D, animation: Dictionary, user: String, target: String, geometry: Dictionary) -> void:
	if animation.is_empty(): return
	_host = host
	_geometry = geometry
	var fps := float(animation.get("fps", 20))
	var no_user: bool = animation.get("no_user", false) or user == ""
	var no_target: bool = animation.get("no_target", false) or target == ""
	var particles: Array = []
	var emitters: Array = []
	battlers.clear()
	sprites.clear()
	for particle in animation.particles:
		var name := String(particle.name)
		if (name == "User" and no_user) or (name == "Target" and no_target): continue
		if String(particle.get("emitter_type", "none")) != "none":
			emitters.append(Emitter.new(self, particle, fps, user, target, no_user))
			continue
		particles.append(Particle.new(self, particle, fps, user, target, no_user, -1.0))
	var duration := _duration(animation.particles) / fps
	var start := Time.get_ticks_msec()
	while true:
		var elapsed := (Time.get_ticks_msec() - start) / 1000.0
		for p in particles: p.update(elapsed)
		for e in emitters: e.update(elapsed)
		host.queue_redraw()
		if elapsed >= duration: break
		await host.get_tree().process_frame
	battlers.clear()
	sprites.clear()
	host.queue_redraw()

# Drawing ---------------------------------------------------------------------------------------------------------

## Each sprite to draw, with its depth: the battle screen sorts these together with the two Pokémon.
func drawables() -> Array:
	return sprites.filter(func(s): return s.visible and s.opacity > 0 and s.texture != null)

func draw(canvas: CanvasItem, s: Dictionary) -> void:
	var tex: Texture2D = s.texture
	var frame_w: float = s.frame_w
	var h: float = tex.get_height()
	var src := Rect2(fmod(floor(float(s.frame)) * frame_w, maxf(1.0, tex.get_width())), 0, frame_w, h)
	var scale := Vector2(float(s.zoom_x) / 100.0 * s.base_scale * (-1.0 if s.mirror else 1.0), float(s.zoom_y) / 100.0 * s.base_scale)
	canvas.draw_set_transform(s.pos, -deg_to_rad(float(s.angle)), scale)
	var rect := Rect2(-float(s.ox), -float(s.oy), frame_w, h)
	var alpha := clampf(float(s.opacity) / 255.0, 0.0, 1.0)
	var shade := _tone_shade(s.tone)
	canvas.draw_texture_rect_region(tex, rect, src, Color(shade.r, shade.g, shade.b, alpha))
	var flash := _flash(s.color, s.tone)
	if flash.a > 0.0: canvas.draw_texture_rect_region(_silhouette(tex), rect, src, Color(flash.r, flash.g, flash.b, flash.a * alpha))
	canvas.draw_set_transform(Vector2.ZERO, 0, Vector2.ONE)

## Draws a Pokémon's sprite with what the animation does to it ([battler]: battlers[side]); [bottom] is where its
## bottom centre normally stands, [size] how big its pixels are drawn there.
func draw_battler(canvas: CanvasItem, tex: Texture2D, bottom: Vector2, battler: Dictionary, src: Rect2, alpha: float, size := 1.0) -> void:
	var scale := Vector2(float(battler.get("zoom_x", 100)) / 100.0 * (-1.0 if battler.get("mirror", false) else 1.0), float(battler.get("zoom_y", 100)) / 100.0) * size
	canvas.draw_set_transform(bottom + Vector2(float(battler.get("dx", 0)), float(battler.get("dy", 0))), -deg_to_rad(float(battler.get("angle", 0))), scale)
	var rect := Rect2(-src.size.x / 2, -src.size.y, src.size.x, src.size.y)
	var a := alpha * clampf(float(battler.get("opacity", 255)) / 255.0, 0.0, 1.0)
	var shade := _tone_shade(battler.get("tone", ""))
	canvas.draw_texture_rect_region(tex, rect, src, Color(shade.r, shade.g, shade.b, a))
	var flash := _flash(battler.get("color", "00000000"), battler.get("tone", ""))
	if flash.a > 0.0: canvas.draw_texture_rect_region(_silhouette(tex), rect, src, Color(flash.r, flash.g, flash.b, flash.a * a))
	canvas.draw_set_transform(Vector2.ZERO, 0, Vector2.ONE)

## RGSS's sprite colour: the picture blended toward RRGGBB by AA. A positive tone brightens it the same way here.
func _flash(color, tone) -> Color:
	var c := _rgba(String(color))
	var t := _tone(String(tone))
	var bright := maxf(maxf(t.r, t.g), t.b)
	if bright > c.a: return Color(maxf(t.r, 0) / maxf(bright, 0.001), maxf(t.g, 0) / maxf(bright, 0.001), maxf(t.b, 0) / maxf(bright, 0.001), bright)
	return c

func _tone_shade(tone) -> Color:
	var t := _tone(String(tone))
	return Color(1.0 + minf(t.r, 0.0), 1.0 + minf(t.g, 0.0), 1.0 + minf(t.b, 0.0))

static func _rgba(text: String) -> Color:
	if text.length() < 8: return Color(0, 0, 0, 0)
	return Color(text.substr(0, 2).hex_to_int() / 255.0, text.substr(2, 2).hex_to_int() / 255.0,
		text.substr(4, 2).hex_to_int() / 255.0, text.substr(6, 2).hex_to_int() / 255.0)

static func _tone(text: String) -> Color:
	if text.length() < 12: return Color(0, 0, 0, 0)
	var parts: Array = []
	for i in 4: parts.append(float(text.substr(i * 3 + 1, 2).hex_to_int()) * (-1.0 if text[i * 3] == "-" else 1.0) / 255.0)
	return Color(parts[0], parts[1], parts[2], parts[3])

func texture(name: String) -> Texture2D:
	if not _textures.has(name):
		var path := ROOT + "graphics/" + name + ".png"
		_textures[name] = load(path) if ResourceLoader.exists(path) else null
	return _textures[name]

func _silhouette(tex: Texture2D) -> Texture2D:
	if not _silhouettes.has(tex):
		var image := tex.get_image()
		if image.is_compressed(): image.decompress()
		image.convert(Image.FORMAT_RGBA8)
		for y in image.get_height():
			for x in image.get_width():
				image.set_pixel(x, y, Color(1, 1, 1, image.get_pixel(x, y).a))
		_silhouettes[tex] = ImageTexture.create_from_image(image)
	return _silhouettes[tex]

func play_sound(file: String, volume: float, pitch: float) -> void:
	var path := ""
	for ext in [".ogg", ".wav", ".mp3"]:
		if ResourceLoader.exists(ROOT + "se/" + file + ext): path = ROOT + "se/" + file + ext
	if path.is_empty() or _host == null: return
	var player := AudioStreamPlayer.new()
	player.stream = load(path)
	player.volume_db = linear_to_db(maxf(0.01, volume / 100.0))
	player.pitch_scale = maxf(0.1, pitch / 100.0)
	_host.add_child(player)
	player.finished.connect(player.queue_free)
	player.play()

# Geometry --------------------------------------------------------------------------------------------------------

## Essentials' battler index for a side: the player's side is even (0), the foe's odd (1).
static func index(side: String) -> int:
	return 0 if side == "p1" else 1

func center(side: String) -> Vector2:
	return _geometry.get(side, {}).get("center", Vector2.ZERO)

func base(side: String) -> Vector2:
	return _geometry.get(side, {}).get("base", Vector2.ZERO)

## How big a side's Pokémon is drawn (its distance in the arena): 1 for the screen, both sides' average for two.
func focus_size(particle: Dictionary, user: String, target: String) -> float:
	var sides: Array = []
	var kind := String(particle.get("focus", "foreground"))
	if WITH_BOTH.has(kind): sides = [user, target]
	elif WITH_USER.has(kind): sides = [user]
	elif WITH_TARGET.has(kind): sides = [target]
	var total := 0.0
	for side in sides: total += float(_geometry.get(side, {}).get("scale", 1.0))
	return total / sides.size() if not sides.is_empty() else 1.0

## The focus points of a particle: [] for the screen, one point, or two (user then target).
func focus_points(particle: Dictionary, user: String, target: String) -> Array:
	match String(particle.get("focus", "foreground")):
		"user": return [center(user)]
		"user_position": return [Vector2(center(user).x, base(user).y)]
		"target": return [center(target)]
		"target_position": return [Vector2(center(target).x, base(target).y)]
		"user_and_target": return [center(user), center(target)]
		"user_position_and_target": return [Vector2(center(user).x, base(user).y), center(target)]
		"user_and_target_position": return [center(user), Vector2(center(target).x, base(target).y)]
		"user_position_and_target_position": return [Vector2(center(user).x, base(user).y), Vector2(center(target).x, base(target).y)]
		"user_side_foreground", "user_side_background": return [base(user)]
		"non_user_side_foreground", "non_user_side_background": return [base(_other(user))]
		"target_side_foreground", "target_side_background": return [base(target)]
		"user_and_other_side": return [center(user), base(_other(user))]
	return []

static func _other(side: String) -> String:
	return "p2" if side == "p1" else "p1"

## Where a value lands on screen along one axis: from the screen's corner, from one focus (as far as that Pokémon's
## [size] makes it), or between two.
static func place(value: float, axis: int, focus: Array, size := 1.0) -> float:
	if focus.size() == 2: return focus[0][axis] + (value / SEPARATION[axis]) * (focus[1][axis] - focus[0][axis])
	if focus.size() == 1: return focus[0][axis] + value * SCALE * size
	return value * SCREEN_SCALE

static func z_focus(particle: Dictionary, user: String, target: String):
	var u := index(user)
	var t := index(target)
	var at := func(i: int) -> int: return 1000 + (100 * (i / 2 + 1)) * (1 if i % 2 == 0 else -1)
	match String(particle.get("focus", "foreground")):
		"foreground": return 2000
		"midground": return 1000
		"background": return 0
		"user", "user_position": return at.call(u)
		"target", "target_position": return at.call(t)
		"user_and_target", "user_position_and_target", "user_and_target_position", "user_position_and_target_position": return [at.call(u), at.call(t)]
		"user_side_foreground": return 2000 if u % 2 == 0 else 1000
		"target_side_foreground": return 2000 if t % 2 == 0 else 1000
		"user_side_background": return 1000 if u % 2 == 0 else 0
		"target_side_background": return 1000 if t % 2 == 0 else 0
		"non_user_side_foreground": return 2000 if u % 2 == 1 else 1000
		"non_user_side_background": return 1000 if u % 2 == 1 else 0
		"user_and_other_side": return [at.call(u), 1000 + (1000 if u % 2 == 1 else 0)]
	return 0

static func apply_z(z: float, focus) -> float:
	if focus is Array:
		var distance: float = SEPARATION[2]
		if z >= 0: return focus[0] + z if focus[0] > focus[1] else focus[0] - z
		if z <= distance: return focus[1] + z + distance if focus[0] > focus[1] else focus[1] - z + distance
		return focus[0] + (z / distance) * (focus[1] - focus[0])
	return z + float(focus)

## A property value as a number: properties with no value yet count as 0, true/false as 1/0.
static func number(value) -> float:
	if value == null: return 0.0
	if value is bool: return 1.0 if value else 0.0
	if value is String: return value.to_float()
	return float(value)

static func angle_between(from: Vector2, to: Vector2) -> float:
	var angle := -rad_to_deg(atan2(to.y - from.y, to.x - from.x))
	return angle + 360.0 if angle < 0 else angle

## Essentials' interpolation of a property between two values.
static func interpolate(kind: String, a: float, b: float, duration: float, start: float, now: float) -> float:
	if now <= start: return a
	if now >= start + duration: return b
	var x := (now - start) / duration
	match kind:
		"ease_in": return round(a + (b - a) * x * x)
		"ease_out": return round(a + (b - a) * (1 - (1 - x) * (1 - x)))
		"ease_both": return round(a + (b - a) * (x * x * 2 if x < 0.5 else 1 - ((-2 * x + 2) * (-2 * x + 2) / 2)))
	return float(int(lerpf(a, b, x)))

static func _first_frame(particle: Dictionary, only: Array = []) -> float:
	var first := -1.0
	for property in particle.get("cmds", {}):
		if not only.is_empty() and not only.has(property): continue
		for cmd in particle.cmds[property]:
			if first < 0 or first > float(cmd[0]): first = float(cmd[0])
	return maxf(first, 0.0)

static func _last_frame(particle: Dictionary, only: Array = []) -> float:
	var last := -1.0
	for property in particle.get("cmds", {}):
		if not only.is_empty() and not only.has(property): continue
		for cmd in particle.cmds[property]:
			last = maxf(last, float(cmd[0]) + float(cmd[1]))
	return last

static func _duration(particles: Array) -> float:
	var total := 0.0
	for particle in particles:
		if String(particle.get("emitter_type", "none")) == "none":
			total = maxf(total, _last_frame(particle))
		elif particle.get("cmds", {}).has("emitting"):
			var last := 0.0
			for cmd in particle.cmds.emitting: last = maxf(last, float(cmd[0]) + float(cmd[1]))
			total = maxf(total, last + _last_frame(particle, EMITTER_PARTICLE) - _first_frame(particle, EMITTER_PARTICLE))
	return total

# A particle (ParticleSprite) -------------------------------------------------------------------------------------

class Particle:
	var player
	var particle: Dictionary
	var name := ""
	var user := ""
	var target := ""
	var battler_side := ""  # "User" / "Target": the Pokémon itself
	var layers: Array = []  # the sprite, and a second layer
	var values := {}
	var offsets := {}
	var processes: Array = []
	var focus: Array = []
	var focus_z
	var size := 1.0  # how big its Pokémon is drawn (player.focus_size)
	var offset := Vector2.ZERO
	var invert_x := false
	var invert_y := false
	var invert_z := false
	var flip := false
	var random_invert_angle := false
	var random_invert_flip := false
	var initial_angle := "none"
	var emitter := {"type": "none", "start": 0.0}

	func _init(owner, source: Dictionary, fps: float, user_side: String, target_side: String, no_user: bool, start: float) -> void:
		player = owner
		particle = source
		name = String(source.name)
		user = user_side
		target = target_side
		values = DEFAULTS.duplicate()
		size = player.focus_size(source, user, target)
		emitter.start = maxf(start, 0.0)
		if name == "User": battler_side = user
		elif name == "Target": battler_side = target
		if battler_side != "":
			values.visible = true
			player.battlers[battler_side] = {"visible": true}
		elif name != "SE":
			layers.append(_sprite())
			if source.get("second_layer", false): layers.append(_sprite())
		# Where it is: its focus, and the sprite's origin.
		focus = player.focus_points(source, user, target)
		focus_z = player.z_focus(source, user, target)
		var graphic := String(source.get("graphic", ""))
		if BATTLER_GRAPHICS.has(graphic) and not layers.is_empty(): offset.y += layers[0].texture.get_height() * layers[0].base_scale / 2.0 if layers[0].texture else 0.0
		# Facing the other way on the foe's side.
		var relative := _focus_index()
		if (relative >= 0 and relative % 2 == 1) or (relative < 0 and not no_user and player.index(user) % 2 == 1):
			invert_z = source.get("foe_invert_z", false)
			if not WITH_BOTH.has(String(source.get("focus", ""))):
				invert_x = source.get("foe_invert_x", false)
				invert_y = source.get("foe_invert_y", false)
				flip = source.get("foe_flip", false)
		initial_angle = String(source.get("initial_angle", "none"))
		if start < 0:
			if relative >= 0 and initial_angle == "particle_to_focus":
				offsets.angle = _initial_angle_from(_first_xy(source))
			var range := int(source.get("random_angle_range", 0))
			if range != 0: offsets.angle = float(offsets.get("angle", 0)) + player._rng.randi_range(-range, range)
			random_invert_angle = source.get("random_invert_angle", false)
			random_invert_flip = source.get("random_invert_flip", false)
			_add_commands(fps)
		for property in values: _apply(property)

	func _focus_index() -> int:
		var kind := String(particle.get("focus", "foreground"))
		if WITH_USER.has(kind): return player.index(user)
		if WITH_TARGET.has(kind): return player.index(target)
		return -1

	func _sprite() -> Dictionary:
		var s := {"texture": null, "ox": 0.0, "oy": 0.0, "frame_w": 1.0, "base_scale": SCALE, "pos": Vector2.ZERO, "z": 0.0,
			"zoom_x": 100.0, "zoom_y": 100.0, "angle": 0.0, "mirror": false, "visible": false, "opacity": 255.0,
			"color": "00000000", "tone": "+00+00+00+00", "frame": 0.0}
		var graphic := String(particle.get("graphic", ""))
		if BATTLER_GRAPHICS.has(graphic):
			var side := user if graphic.begins_with("USER") else target
			var info: Dictionary = player._geometry.get(side, {})
			var back := side == "p1"
			if graphic.ends_with("_OPP"): back = not back
			elif graphic.ends_with("_FRONT"): back = false
			elif graphic.ends_with("_BACK"): back = true
			s.texture = info.get("back" if back else "front")
			s.base_scale = float(info.get("scale", 1.0))  # as big as that Pokémon is drawn
			if s.texture:
				s.frame_w = s.texture.get_width()
				s.ox = s.texture.get_width() / 2.0
				s.oy = s.texture.get_height()
		else:
			s.texture = player.texture(graphic)
			if s.texture:
				var w: float = s.texture.get_width()
				var h: float = s.texture.get_height()
				s.frame_w = w
				s.base_scale = SCALE * size
				if SCREEN.has(String(particle.get("focus", ""))) and w >= 512 and h >= 288:
					s.base_scale = SCREEN_SCALE
				elif w > h * 2:
					s.frame_w = h
					s.ox = h / 2.0
					s.oy = h / 2.0
				else:
					s.ox = w / 2.0
					s.oy = h / 2.0
				if graphic.to_lower().strip_edges().ends_with("[bottom]"): s.oy = h
		player.sprites.append(s)
		return s

	static func _first_xy(source: Dictionary) -> Vector2:
		var result := Vector2.ZERO
		var keys := ["emitter_x", "emitter_y"] if String(source.get("emitter_type", "none")) != "none" else ["x", "y"]
		for axis in 2:
			for cmd in source.get("cmds", {}).get(keys[axis], []):
				if float(cmd[1]) > 0: break
				result[axis] = float(cmd[2])
				break
		return result

	func _initial_angle_from(from: Vector2) -> float:
		var point := Vector2(player.place(from.x, 0, focus, size), player.place(from.y, 1, focus, size)) + offset
		var to: Vector2 = focus[1] if focus.size() == 2 else (focus[0] if focus.size() == 1 else Vector2.ZERO)
		return player.angle_between(point, to)

	func _add_commands(fps: float) -> void:
		var cmds: Dictionary = particle.get("cmds", {})
		if battler_side == "" and not layers.is_empty():
			var first: float = player._first_frame(particle)
			add(first / fps, 0, "visible", true)
			var frames := int(particle.get("random_frame_max", 0))
			if frames > 0: add(first / fps, 0, "frame", player._rng.randi_range(0, frames))
		var polar: bool = particle.get("polar_coordinates", false)
		for property in cmds:
			if (property == "x" or property == "y") and polar: continue
			if (property == "r" or property == "theta") and not polar: continue
			for cmd in cmds[property]:
				if float(cmd[1]) > 0: add(float(cmd[0]) / fps, float(cmd[1]) / fps, property, cmd[2], String(cmd[3]) if cmd.size() > 3 else "linear")
				elif name != "SE": add(float(cmd[0]) / fps, 0, property, cmd[2])
				elif property == "se": add(float(cmd[0]) / fps, 0, property, [cmd[2], cmd[3], cmd[4]])

	func add(start: float, duration: float, property: String, value, interpolation := "none") -> void:
		processes.append([property, start, duration, value, interpolation, null, null])

	func update(elapsed: float) -> void:
		var changed := {}
		for process in processes:
			if float(process[1]) > elapsed or process[5] == false: continue
			if process[5] == null:
				process[6] = values.get(process[0])
				process[5] = true
			_step(process, elapsed)
			changed[process[0]] = true
		_auto_movement(elapsed, changed)
		for property in changed: _apply(property)

	func _step(process: Array, elapsed: float) -> void:
		var property: String = process[0]
		if float(process[2]) == 0:
			values[property] = process[3]
			process[5] = false
			if property == "se" and process[3] is Array: player.play_sound(String(process[3][0]), float(process[3][1]), float(process[3][2]))
			return
		if property in ["color", "color2"]:
			var parts := PackedStringArray()
			for i in 4:
				var a := String(process[6]).substr(i * 2, 2).hex_to_int()
				var b := String(process[3]).substr(i * 2, 2).hex_to_int()
				parts.append("%02X" % clampi(int(player.interpolate(process[4], a, b, process[2], process[1], elapsed)), 0, 255))
			values[property] = "".join(parts)
		elif property in ["tone", "tone2"]:
			var parts := PackedStringArray()
			for i in 4:
				var a := _signed(String(process[6]), i)
				var b := _signed(String(process[3]), i)
				var v := int(player.interpolate(process[4], a, b, process[2], process[1], elapsed))
				parts.append(("+" if v >= 0 else "-") + "%02X" % mini(absi(v), 255))
			values[property] = "".join(parts)
		elif process[3] is bool:
			values[property] = process[3]
		else:
			values[property] = player.interpolate(process[4], player.number(process[6]), player.number(process[3]), process[2], process[1], elapsed)
		if elapsed >= float(process[1]) + float(process[2]): process[5] = false

	static func _signed(text: String, i: int) -> int:
		if text.length() < 12: return 0
		return text.substr(i * 3 + 1, 2).hex_to_int() * (-1 if text[i * 3] == "-" else 1)

	func _auto_movement(elapsed: float, changed: Dictionary) -> void:
		var kind := String(emitter.type)
		if kind == "none" or kind == "no_movement": return
		var t := elapsed - float(emitter.start)
		match kind:
			"straight":
				values.auto_x = round(emitter.speed_x * t)
				values.auto_y = round(emitter.speed_y * t)
			"projectile":
				values.auto_x = round(emitter.speed_x * t)
				values.auto_y = round(emitter.speed_y * t + emitter.gravity * t * t / 2.0)
			"dampened":
				var use := t
				if emitter.deceleration > 0:
					use = minf(use, absf(float(emitter.speed) / emitter.deceleration))
				values.auto_x = round(emitter.speed_x * use + emitter.decel_x * use * use / 2.0)
				values.auto_y = round(emitter.speed_y * use + emitter.decel_y * use * use / 2.0)
			"helix":
				var turn := -1.0 if emitter.clockwise else 1.0
				if emitter.period_x != 0:
					values.auto_x = float(values.radius_x) * emitter.radius_x_mult * sin(deg_to_rad(emitter.direction + 360.0 * t / emitter.period_x * turn))
				values.auto_y = round(emitter.speed * t)
				if emitter.period_z != 0:
					values.auto_z = float(values.radius_z) * emitter.radius_z_mult * cos(deg_to_rad(emitter.direction + 360.0 * t / emitter.period_z * turn))
			"polar":
				var turn := -1.0 if emitter.clockwise else 1.0
				if emitter.period_x != 0:
					values.auto_x = float(values.radius_x) * emitter.radius_x_mult * cos(deg_to_rad(emitter.direction + 360.0 * t / emitter.period_x * turn))
				if emitter.period_y != 0:
					values.auto_y = -float(values.radius_y) * emitter.radius_y_mult * sin(deg_to_rad(emitter.direction + 360.0 * t / emitter.period_y))
		changed.x = true
		changed.y = true
		changed.z = true

	## A property onto the sprite (ParticleSprite#apply_sprite_property).
	func _apply(property: String) -> void:
		if layers.is_empty() and battler_side == "": return
		var b: Dictionary = player.battlers.get(battler_side, {}) if battler_side != "" else {}
		var s: Dictionary = layers[0] if not layers.is_empty() else {}
		match property:
			"x", "y", "spawn_x_offset", "spawn_x_multiplier", "spawn_y_offset", "spawn_y_multiplier", "r", "theta", "spawn_r_offset", "spawn_theta_offset", "spawn_r_multiplier":
				if property in ["r", "theta"]:
					values.x = round(float(values.r) * cos(deg_to_rad(float(values.theta))))
					values.y = round(-float(values.r) * sin(deg_to_rad(float(values.theta))))
				if property in ["spawn_r_offset", "spawn_theta_offset", "spawn_r_multiplier"]:
					var dist := (float(offsets.get("spawn_r", 0)) + float(values.spawn_r_offset)) * float(values.spawn_r_multiplier) / 100.0
					var dir := float(offsets.get("spawn_theta", 0)) + float(values.spawn_theta_offset)
					values.spawn_x_offset = dist * cos(deg_to_rad(dir)) - float(offsets.get("spawn_x", 0))
					values.spawn_y_offset = -dist * sin(deg_to_rad(dir)) - float(offsets.get("spawn_y", 0))
				var pos := Vector2(_axis(0), _axis(1)) + offset
				if battler_side != "":
					# The Pokémon itself: how far the animation moves it from where it stands.
					var moved: Vector2 = pos - player.center(battler_side)
					b.dx = moved.x
					b.dy = moved.y
				else:
					s.pos = pos
					if layers.size() > 1: layers[1].pos = pos + Vector2(float(values.x2), float(values.y2)) * SCALE * size
				_angle_toward_focus()
			"x2", "y2":
				if layers.size() > 1: layers[1].pos = s.pos + Vector2(float(values.x2), float(values.y2)) * SCALE * size
			"z", "z2":
				var z := float(values.z) + float(values.get("auto_z", 0)) + float(offsets.get("z", 0)) + float(emitter.get("z", 0))
				if invert_z: z = (0.0 + SEPARATION[2] - z) if focus_z is Array else -z
				var depth: float = player.apply_z(z, focus_z)
				if battler_side != "": b.z = depth
				else:
					s.z = depth
					if layers.size() > 1: layers[1].z = depth + float(values.z2)
			"zoom_x", "zoom_y", "zoom_x2", "zoom_y2":
				for axis in ["x", "y"]:
					var zoom := (float(values["zoom_" + axis]) + float(offsets.get("zoom_" + axis, 0))) * float(emitter.get("zoom_multiplier", 1)) * float(emitter.get("zoom_mult", 1)) * float(emitter.get("zoom_" + axis + "_mult", 1))
					if battler_side != "": b["zoom_" + axis] = zoom
					else:
						s["zoom_" + axis] = zoom
						if layers.size() > 1: layers[1]["zoom_" + axis] = zoom * float(values["zoom_" + axis + "2"]) / 100.0
			"angle", "angle2":
				if initial_angle == "always_particle_to_focus": _angle_toward_focus()
				else:
					var angle := float(values.angle) + float(offsets.get("angle", 0)) + float(emitter.get("angle", 0))
					if random_invert_angle: angle = -angle
					if battler_side != "": b.angle = angle
					else:
						s.angle = angle
						if layers.size() > 1: layers[1].angle = angle + float(values.angle2) * (-1.0 if random_invert_angle else 1.0)
			"flip", "flip2":
				var mirror: bool = values.flip
				if flip: mirror = not mirror
				if random_invert_flip: mirror = not mirror
				if battler_side != "": b.mirror = mirror
				else:
					s.mirror = mirror
					if layers.size() > 1: layers[1].mirror = mirror != bool(values.flip2)
			"visible":
				if battler_side != "": b.visible = values.visible
				else:
					for layer in layers: layer.visible = values.visible
			"opacity", "opacity2":
				var opacity := (float(values.opacity) + float(offsets.get("opacity", 0))) * float(emitter.get("opacity_multiplier", 1))
				if battler_side != "": b.opacity = opacity
				else:
					s.opacity = opacity
					if layers.size() > 1: layers[1].opacity = opacity + float(values.opacity2) * float(emitter.get("opacity_multiplier", 1))
			"color":
				if battler_side != "": b.color = values.color
				else: s.color = values.color
			"color2":
				if layers.size() > 1: layers[1].color = values.color2
			"tone":
				if battler_side != "": b.tone = values.tone
				else: s.tone = values.tone
			"tone2":
				if layers.size() > 1: layers[1].tone = values.tone2
			"frame":
				if not s.is_empty(): s.frame = float(values.frame) + float(offsets.get("frame", 0))
			"frame2":
				if layers.size() > 1: layers[1].frame = float(values.frame2)

	## One axis on screen: the value from the spawn point, through the emitter, to the focus.
	func _axis(axis: int) -> float:
		var key := "x" if axis == 0 else "y"
		var value := roundf(float(values[key])) + float(values.get("auto_" + key, 0))
		var spawn := (float(offsets.get("spawn_" + key, 0)) + float(values["spawn_" + key + "_offset"])) * float(values["spawn_" + key + "_multiplier"]) / 100.0
		value += spawn + float(offsets.get("emitter_" + key, 0))
		value *= float(emitter.get(key + "_multiplier", 1))
		if (axis == 0 and invert_x) or (axis == 1 and invert_y): value = -value
		return player.place(value, axis, focus, size)

	func _angle_toward_focus() -> void:
		if initial_angle != "always_particle_to_focus" or layers.is_empty(): return
		var s: Dictionary = layers[0]
		var to: Vector2 = (focus[1] if focus.size() == 2 else focus[0]) + offset if not focus.is_empty() else Vector2.ZERO
		s.angle = player.angle_between(s.pos, to) + float(offsets.get("angle", 0)) + float(values.angle)
		if layers.size() > 1: layers[1].angle = s.angle + float(values.angle2)

# An emitter: spawns particles while emitting --------------------------------------------------------------------

class Emitter:
	var player
	var particle: Dictionary
	var fps := 20.0
	var user := ""
	var target := ""
	var no_user := false
	var values := {}
	var processes: Array = []  # the emitter's own properties
	var particle_processes: Array = []  # given to each particle, as though starting at frame 0
	var spawned: Array = []
	var next := -1.0
	var between := 1.0

	func _init(owner, source: Dictionary, frames_per_second: float, user_side: String, target_side: String, without_user: bool) -> void:
		player = owner
		particle = source
		fps = frames_per_second
		user = user_side
		target = target_side
		no_user = without_user
		values = DEFAULTS.duplicate()
		between = 1.0 / maxf(0.001, float(source.get("emitter_rate", 1)))
		var offset: float = player._first_frame(source, EMITTER_PARTICLE)
		var polar: bool = source.get("polar_coordinates", false)
		var cmds: Dictionary = source.get("cmds", {})
		for property in cmds:
			if (property == "x" or property == "y") and polar: continue
			if (property == "r" or property == "theta") and not polar: continue
			for cmd in cmds[property]:
				var interp := String(cmd[3]) if cmd.size() > 3 else "linear"
				if EMITTER_PARTICLE.has(property):
					particle_processes.append([property, (float(cmd[0]) - offset) / fps, float(cmd[1]) / fps, cmd[2], interp if float(cmd[1]) > 0 else "none"])
				else:
					processes.append([property, float(cmd[0]) / fps, float(cmd[1]) / fps, cmd[2], interp if float(cmd[1]) > 0 else "none", null, null])

	func update(elapsed: float) -> void:
		for process in processes:
			if float(process[1]) > elapsed or process[5] == false: continue
			if process[5] == null:
				process[6] = values.get(process[0])
				process[5] = true
			if float(process[2]) == 0:
				values[process[0]] = process[3]
				process[5] = false
				if process[0] == "emitting" and process[3]: next = float(process[1])
				continue
			if process[3] is bool: values[process[0]] = process[3]
			else: values[process[0]] = player.interpolate(process[4], player.number(process[6]), player.number(process[3]), process[2], process[1], elapsed)
			if elapsed >= float(process[1]) + float(process[2]): process[5] = false
		_emit(elapsed)
		for p in spawned: p.update(elapsed)

	func _emit(elapsed: float) -> void:
		if next < 0: return
		var guard := 0
		while next <= elapsed and guard < 200:
			guard += 1
			if values.emitting:
				for i in int(particle.get("emitter_intensity", 1)): _spawn()
			next += between
		if not values.emitting: next = -1.0

	func _spawn() -> void:
		var p = Particle.new(player, particle, fps, user, target, no_user, next)
		p.emitter.type = String(particle.get("emitter_type", "none"))
		p.emitter.start = next
		# Where the emitter is (from the focus).
		if particle.get("emitter_position_polar_coordinates", false):
			p.offsets.emitter_x = round(float(values.emitter_r) * cos(deg_to_rad(float(values.emitter_theta))))
			p.offsets.emitter_y = round(-float(values.emitter_r) * sin(deg_to_rad(float(values.emitter_theta))))
		else:
			p.offsets.emitter_x = float(values.emitter_x)
			p.offsets.emitter_y = float(values.emitter_y)
		p.random_invert_angle = particle.get("random_invert_angle", false) and player._rng.randi_range(0, 1) == 0
		p.random_invert_flip = particle.get("random_invert_flip", false) and player._rng.randi_range(0, 1) == 0
		# How it moves by itself.
		for pair in [["emit_speed", "speed"], ["emit_direction", "direction"], ["emit_gravity", "gravity"], ["emit_deceleration", "deceleration"],
				["emit_period_x", "period_x"], ["emit_period_y", "period_y"], ["emit_period_z", "period_z"]]:
			var value := float(values[pair[0]])
			var spread := int(values[pair[0] + "_range"])
			if spread > 0: value += player._rng.randi_range(-spread, spread)
			p.emitter[pair[1]] = value
		for key in ["period_x", "period_y", "period_z"]: p.emitter[key] /= 100.0
		for pair in [["emit_radius_x_range", "radius_x_mult"], ["emit_radius_y_range", "radius_y_mult"], ["emit_radius_z_range", "radius_z_mult"],
				["emit_zoom_range", "zoom_mult"], ["emit_zoom_x_range", "zoom_x_mult"], ["emit_zoom_y_range", "zoom_y_mult"]]:
			var spread := int(values[pair[0]])
			var value: float = float(player._rng.randi_range(-spread, spread)) if spread > 0 else 0.0
			p.emitter[pair[1]] = (value + 100.0) / 100.0
		p.emitter.clockwise = values.emit_clockwise
		p.emitter.z = float(values.emit_z_offset)
		p.emitter.angle = float(values.emit_angle_offset)
		p.emitter.x_multiplier = float(values.emit_x_multiplier) / 100.0
		p.emitter.y_multiplier = float(values.emit_y_multiplier) / 100.0
		p.emitter.zoom_multiplier = float(values.emit_zoom_multiplier) / 100.0
		p.emitter.opacity_multiplier = float(values.emit_opacity_multiplier) / 100.0
		var radians := deg_to_rad(float(p.emitter.direction))
		p.emitter.speed_x = p.emitter.speed * cos(radians)
		p.emitter.speed_y = -p.emitter.speed * sin(radians)
		var decel: float = p.emitter.deceleration
		p.emitter.decel_x = decel * absf(cos(radians)) * (-1.0 if p.emitter.speed_x > 0 else 1.0)
		p.emitter.decel_y = decel * absf(sin(radians)) * (-1.0 if p.emitter.speed_y > 0 else 1.0)
		# Where it spawns (from the emitter).
		var start := Vector2.ZERO
		if particle.get("emitter_spawn_polar_coordinates", false):
			var r: float = float(values.spawn_r) + (player._rng.randi_range(-int(values.spawn_r_range), int(values.spawn_r_range)) if int(values.spawn_r_range) > 0 else 0)
			var theta: float = float(values.spawn_theta) + (player._rng.randi_range(-int(values.spawn_theta_range), int(values.spawn_theta_range)) if int(values.spawn_theta_range) > 0 else 0)
			start = Vector2(round(r * cos(deg_to_rad(theta))), round(-r * sin(deg_to_rad(theta))))
			p.offsets.spawn_r = r
			p.offsets.spawn_theta = theta
		else:
			start.x = float(values.spawn_x) + (player._rng.randi_range(-int(values.spawn_x_range), int(values.spawn_x_range)) if int(values.spawn_x_range) > 0 else 0)
			start.y = float(values.spawn_y) + (player._rng.randi_range(-int(values.spawn_y_range), int(values.spawn_y_range)) if int(values.spawn_y_range) > 0 else 0)
		p.offsets.spawn_x = start.x
		p.offsets.spawn_y = start.y
		p.initial_angle = String(particle.get("initial_angle", "none"))
		if p._focus_index() >= 0:
			match p.initial_angle:
				"particle_to_focus": p.offsets.angle = p._initial_angle_from(Vector2(p.offsets.emitter_x, p.offsets.emitter_y) + start)
				"emitter_to_focus": p.offsets.angle = p._initial_angle_from(p._first_xy(particle))
		if p.initial_angle == "emitted_direction":
			var cmds: Dictionary = particle.get("cmds", {})
			var angle := float(p.emitter.direction)
			if not cmds.has("emit_direction") and not cmds.has("emit_direction_range"): angle = round(rad_to_deg(atan2(-start.y, start.x)))
			if p.random_invert_angle: angle = -angle
			if int(values.emit_x_multiplier) != 100 or int(values.emit_y_multiplier) != 100:
				var sx := cos(deg_to_rad(angle)) * float(values.emit_x_multiplier) / 100.0
				var sy := sin(deg_to_rad(angle)) * float(values.emit_y_multiplier) / 100.0
				angle = (270.0 if sy > 0 else 90.0) if sx == 0 else rad_to_deg(atan(sy / sx)) + (180.0 if sx < 0 else 0.0)
			p.offsets.angle = angle
		var spread := int(particle.get("random_angle_range", 0))
		if spread != 0: p.offsets.angle = float(p.offsets.get("angle", 0)) + player._rng.randi_range(-spread, spread)
		# Its commands, from the moment it was spawned.
		if p.battler_side == "" and not p.layers.is_empty():
			if player._last_frame(particle, EMITTER_PARTICLE) >= 0:
				for property in ["x", "y", "r", "theta", "z", "zoom_x", "zoom_y", "angle", "flip", "opacity"]:
					if (property == "x" or property == "y") and particle.get("polar_coordinates", false): continue
					if (property == "r" or property == "theta") and not particle.get("polar_coordinates", false): continue
					p.add(next, 0, property, DEFAULTS[property])
				p.add(next, 0, "visible", true)
			var frames := int(particle.get("random_frame_max", 0))
			if frames > 0: p.add(next, 0, "frame", player._rng.randi_range(0, frames))
		for cmd in particle_processes:
			if float(cmd[2]) > 0: p.add(next + float(cmd[1]), float(cmd[2]), cmd[0], cmd[3], cmd[4])
			else: p.add(next + float(cmd[1]), 0, cmd[0], cmd[3])
		for property in p.values: p._apply(property)
		spawned.append(p)
