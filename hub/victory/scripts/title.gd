extends CanvasLayer
const Season = preload("res://scripts/season.gd")
## Title screen shown when the hub starts: the season's pixel forest (season.gd), moving, behind the logo (which grows in
## and then sways) and a blinking "Press A".
## Pressing A (or clicking) emits `started`. With `hold` the splash then stays up, showing status() lines (signing in,
## the server status) until finish() fades it out; `pressed` reports a later press (to retry).

signal started
signal pressed

var hold := false
var _waiting := false

var _prompt: Label
var _done := false
var _time := 0.0

# The forest behind the title, one sheet per season (branding/forest-<season>.png): 240x160 frames, the GBA's own
# screen, FOREST_COLUMNS to a row, shown every FOREST_FRAME seconds, scaled up without smoothing. Made from the owner's
# GIFs (720x480, 3x the same frames, 80 ms each).
const FOREST_SIZE := Vector2(240, 160)
const FOREST_COLUMNS := 17
const FOREST_FRAME := 0.08
const FOREST_FRAMES := {"spring": 150, "summer": 100, "autumn": 200, "winter": 150}
var _forest: AtlasTexture
var _forest_frames := 0
var _forest_shown := -1

# The logo grows out of a point, untwisting, past its size and back (LOGO_GROW seconds), then breathes, rocks and drifts: a little
# bigger and smaller every LOGO_BREATHE seconds, tilting LOGO_TILT degrees each way every LOGO_ROCK, sliding a few
# pixels side to side and up and down.
const LOGO_GROW := 0.8
const LOGO_BREATHE := 3.2
const LOGO_ROCK := 5.0
const LOGO_TILT := 1.6
var _logo: TextureRect
var _logo_since := -1.0
var _logo_growing := false
var _logo_steady := 0  # smooth frames in a row: it grows once the screen runs smoothly


func _ready() -> void:
	layer = 10
	var splash := TextureRect.new()
	var season := Season.current()
	var sheet := load("res://branding/forest-%s.png" % season) as Texture2D
	if sheet:
		_forest = AtlasTexture.new()
		_forest.atlas = sheet
		_forest.region = Rect2(Vector2.ZERO, FOREST_SIZE)
		_forest_frames = FOREST_FRAMES[season]
		splash.texture = _forest
		splash.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
	else: splash.texture = load("res://branding/splash.png")
	splash.set_anchors_preset(Control.PRESET_FULL_RECT)
	splash.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	splash.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_COVERED
	add_child(splash)
	var logo := TextureRect.new()
	logo.texture = load("res://branding/logo.png")
	logo.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	logo.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	logo.anchor_left = 0.2
	logo.anchor_right = 0.8
	logo.anchor_top = 0.04
	logo.anchor_bottom = 0.62
	add_child(logo)
	_logo = logo
	logo.resized.connect(func(): logo.pivot_offset = logo.size / 2.0)
	logo.scale = Vector2.ONE * 0.01
	_prompt = Label.new()
	_prompt.text = "PRESS A TO START"
	var font := load("res://fonts/PixelOperator.ttf") as FontFile
	font.antialiasing = TextServer.FONT_ANTIALIASING_NONE
	_prompt.add_theme_font_override("font", font)
	_prompt.add_theme_font_size_override("font_size", 48)
	_prompt.add_theme_color_override("font_color", Color.WHITE)
	_prompt.add_theme_color_override("font_outline_color", Color(0.05, 0.15, 0.35))
	_prompt.add_theme_constant_override("outline_size", 12)
	_prompt.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_prompt.anchor_left = 0.0
	_prompt.anchor_right = 1.0
	_prompt.anchor_top = 0.8
	_prompt.anchor_bottom = 0.9
	add_child(_prompt)


func _process(delta: float) -> void:
	_time += delta
	if not _done or _waiting: _prompt.visible = fmod(_time, 1.0) < 0.65
	# The island loads behind the title: a long frame then would finish the growing before it's seen, so it waits
	# for a few smooth frames in a row.
	if not _logo_growing:
		_logo_steady = _logo_steady + 1 if delta < 0.05 else 0
		if _logo_steady >= 4: _grow_logo()
	if _logo_since >= 0.0:
		var t := _time - _logo_since
		_logo.scale = Vector2.ONE * (1.0 + 0.03 * sin(t * TAU / LOGO_BREATHE))
		_logo.rotation = deg_to_rad(LOGO_TILT) * sin(t * TAU / LOGO_ROCK)
		var drift := Vector2(sin(t * TAU / 7.0) * 10.0, sin(t * TAU / 4.3) * 6.0)
		_logo.offset_left = drift.x
		_logo.offset_right = drift.x
		_logo.offset_top = drift.y
		_logo.offset_bottom = drift.y
	if _forest:
		var frame := int(_time / FOREST_FRAME) % _forest_frames
		if frame != _forest_shown:
			_forest_shown = frame
			_forest.region = Rect2(Vector2(frame % FOREST_COLUMNS, frame / FOREST_COLUMNS) * FOREST_SIZE, FOREST_SIZE)



func _unhandled_input(event: InputEvent) -> void:
	var press: bool = event.is_action_pressed("interact") or (event is InputEventMouseButton and event.pressed) or (event is InputEventJoypadButton and event.pressed)
	if not press: return
	if _waiting:
		get_viewport().set_input_as_handled()
		_waiting = false
		pressed.emit()
		return
	if _done: return
	get_viewport().set_input_as_handled()
	start()


func _grow_logo() -> void:
	_logo_growing = true
	var grow := create_tween().set_parallel(true)
	grow.tween_property(_logo, "scale", Vector2.ONE, LOGO_GROW).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)
	grow.tween_property(_logo, "rotation", 0.0, LOGO_GROW).from(deg_to_rad(-12.0)).set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_OUT)
	grow.chain().tween_callback(func(): _logo_since = _time)


## Fades the title out and emits `started` (also used by the --autostart test flag).
func start() -> void:
	if _done: return
	_done = true
	if hold:
		status("Starting...")
		started.emit()
		return
	_prompt.visible = false
	var tween := create_tween()
	for child in get_children():
		tween.parallel().tween_property(child, "modulate:a", 0.0, 0.6)
	await tween.finished
	started.emit()
	queue_free()


## A steady line where "PRESS A TO START" was (signing in, "Server Online · 12 players online"). With `ask`, it blinks
## and the next press emits `pressed`.
func status(text: String, ask := false) -> void:
	print("title: ", text)
	_prompt.text = text
	_prompt.visible = true
	_waiting = ask


## Fades the held splash out, once the island is ready.
func finish() -> void:
	_waiting = false
	var tween := create_tween()
	for child in get_children():
		tween.parallel().tween_property(child, "modulate:a", 0.0, 0.6)
	await tween.finished
	queue_free()
