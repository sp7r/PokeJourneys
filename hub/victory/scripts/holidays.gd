extends Node3D
const Season = preload("res://scripts/season.gd")
## Holiday decorations on their dates (layout.json "holidays"): sprites standing on tiles, which can't be walked through,
## models built in code (scripts/<model>.gd, such as the Christmas tree), and parts of the island hidden for the holiday
## (that tree in the statue's place). Each holiday has "from" and "to" ("MM-DD", either way round the new year), "props"
## (a sprite under res:// with its frames in a row, seconds a frame, pixels per tile and tiles; or a "model" with its
## own settings, pictures under res:// among them; either may have a "lift" off the ground, onto a flower bed say) and "hide" (parts of surface names). A holiday shows only with all its art, so nothing is
## hidden without what replaces it. `--holiday=<name>` shows one whatever the date. It's a child of the island, so it
## hides in buildings with it. Every holiday whose dates hold today shows (Christmas's tree and winter's snowmen meet at
## the end of December); `--holiday=a,b` shows those whatever the date.

var island: Node3D
var holidays: PackedStringArray = []  # the ones showing
var _flickers: Array = []  # [sprite, frames, seconds per frame, start]
var _time := 0.0


## The holidays on [date] (a Time date dictionary) in [list].
static func active(list: Array, date: Dictionary) -> Array:
	for argument in OS.get_cmdline_user_args():
		if argument.begins_with("--holiday="):
			var wanted := argument.trim_prefix("--holiday=").split(",")
			return list.filter(func(entry): return String(entry.get("name", "")) in wanted)
	var day := int(date.month) * 100 + int(date.day)
	return list.filter(func(entry):
		var from := _day(String(entry.get("from", "")))
		var to := _day(String(entry.get("to", "")))
		return (from <= to and day >= from and day <= to) or (from > to and (day >= from or day <= to)))


static func _day(text: String) -> int:
	var parts := text.split("-")
	return int(parts[0]) * 100 + int(parts[1]) if parts.size() == 2 else -1


func setup(world: Node3D) -> void:
	island = world
	for entry in active(world.layout.get("holidays", []), Time.get_date_dict_from_system()):
		if not _complete(entry): continue
		holidays.append(String(entry.name))
		for prop in entry.get("props", []): _place(prop)
		for part in entry.get("hide", []): world.hide_surfaces(String(part))


## Whether all a holiday's pictures are here (one without its art shows nothing, and hides nothing).
static func _complete(entry: Dictionary) -> bool:
	for prop in entry.get("props", []):
		for picture in _pictures(prop):
			if not ResourceLoader.exists("res://" + picture): return false
	return true


func _place(prop: Dictionary) -> void:
	if prop.has("model"):
		_place_model(prop)
		return
	var texture := load("res://" + String(prop.sprite)) as Texture2D
	var frames := maxi(1, int(prop.get("frames", 1)))
	for spot in prop.get("tiles", []):
		var tile := Vector2i(int(spot[0]), int(spot[1]))
		# Any tile on the island: a decoration may stand where something it replaces stood (the statue's own tiles).
		if not island.bounds.has_point(tile): continue
		var sprite := Sprite3D.new()
		sprite.texture = texture
		sprite.hframes = frames
		# As the island's people stand: upright, square to the camera, sharp pixels, feet on the tile.
		sprite.billboard = BaseMaterial3D.BILLBOARD_DISABLED
		sprite.texture_filter = BaseMaterial3D.TEXTURE_FILTER_NEAREST
		sprite.alpha_cut = SpriteBase3D.ALPHA_CUT_DISCARD
		sprite.shaded = false
		sprite.pixel_size = 1.0 / float(prop.get("pixels", 16))
		sprite.offset = Vector2(0, texture.get_height() / 2.0 - 2.0)
		sprite.position = island.tile_to_world(tile) + Vector3(0, float(prop.get("lift", 0.0)), 0)
		add_child(sprite)
		island.props[tile] = sprite
		# Each flickers on its own: a slightly different pace and its own start.
		if frames > 1: _flickers.append([sprite, frames, float(prop.get("seconds", 0.3)) * randf_range(0.8, 1.25), randf() * 10.0])


## A model built in code on each of its tiles (its foot on the tile, raised by "lift").
func _place_model(prop: Dictionary) -> void:
	var script := load("res://scripts/%s.gd" % String(prop.model)) as GDScript
	for spot in prop.get("tiles", []):
		var tile := Vector2i(int(spot[0]), int(spot[1]))
		if not island.bounds.has_point(tile): continue
		var model: Node3D = script.new()
		# Its settings: everything but where it goes, its pictures given as res:// paths.
		for key in prop:
			if key in ["model", "tiles", "lift"]: continue
			var value = prop[key]
			model.set(key, "res://" + value if value is String and value.ends_with(".png") else value)
		model.set("snowy", Season.current() == "winter")
		model.position = island.tile_to_world(tile) + Vector3(0, float(prop.get("lift", 0.0)), 0)
		add_child(model)
		model.build()
		island.props[tile] = model


## The pictures a prop needs (its sprite, or a model's .png settings).
static func _pictures(prop: Dictionary) -> Array:
	var found: Array = []
	for key in prop:
		var value = prop[key]
		if value is String and value.ends_with(".png"): found.append(value)
	return found


func _process(delta: float) -> void:
	_time += delta
	for flicker in _flickers:
		flicker[0].frame = int((_time + flicker[3]) / flicker[2]) % flicker[1]
