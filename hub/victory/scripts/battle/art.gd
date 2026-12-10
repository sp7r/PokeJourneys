## FireRed's battle art from the player's own cartridge (hub data ui/firered-battle, described by its battle-ui.json;
## see tools/battle/gfx.mjs), and the bitmap fonts drawn in the game's colours. Nothing here ships with the app.
extends RefCounted

signal changed  # a picture from the app arrived


const FALLBACK := {"'": "’", "\"": "”", "—": "-", "–": "-", "Á": "A", "á": "a", "í": "i", "ó": "o", "ú": "u", "ñ": "n", "•": "."}

var ui := {}
var dir := ""
var menu: Texture2D
var _textures := {}
var _fonts := {}
var _followers := ""
var _battlers: Array = []  # folders holding the Generation 9 Pack's battle sprites (Front, Back, Front shiny, Back shiny)
var _pictures := {}
var _app: Object  # the app's plugin, for the Battle Dome's pictures (battle_picture -> battle_picture_ready)
var _asked := {}  # request -> picture key
var _requests := 0

func load_from(root: String, followers: String) -> bool:
	dir = root.path_join("ui/firered-battle")
	var text := FileAccess.get_file_as_string(dir.path_join("battle-ui.json"))
	var parsed = JSON.parse_string(text) if not text.is_empty() else null
	if not parsed is Dictionary: return false
	ui = parsed
	menu = _load(root.path_join("ui/firered/menu.png"))
	for name in ["normal", "small"]:
		var info: Dictionary = ui.get("fonts", {}).get(name, {})
		var atlas := Image.load_from_file(dir.path_join("font-%s.png" % name)) if not info.is_empty() else null
		if atlas: _fonts[name] = Font8.new(atlas, info)
	_followers = followers
	# A copy in the hub data first, then the app's bundled ones beside its follower sheets (on a PC, the repository's).
	for folder in [root.path_join("battlers"), followers.get_base_dir().path_join("battlers")]:
		if DirAccess.dir_exists_absolute(folder) and not _battlers.has(folder): _battlers.append(folder)
	if Engine.has_singleton("PokeJourneys"):
		_app = Engine.get_singleton("PokeJourneys")
		_app.connect("battle_picture_ready", _on_picture)
	return true

func get_texture(file: String) -> Texture2D:
	if not _textures.has(file): _textures[file] = _load(dir.path_join(file))
	return _textures[file]

func font(name := "normal") -> Font8:
	return _fonts.get(name, _fonts.get("normal"))

## A Pokémon's picture and the last row that holds pixels, so it stands on its platform: {texture, bottom}. First the
## Generation 9 Pack's battle sprite (by the follower sheet's name, the female one for a female; the pack stores them
## doubled, so they're drawn at half size, their original). In the app these come from the app (battle_picture), which
## has them bundled; then, in the
## app it is the Battle Dome's own (DomeArt: the cartridges' battle pictures), asked for the first time it's needed;
## until it comes, and on a PC, the follower sheet's first frame facing the camera, or its back for the player's side,
## as DomeArt's last resort does.
func picture(mon: Dictionary, back: bool) -> Dictionary:
	var key := "%s/%s/%s/%s" % [int(mon.get("number", 0)), mon.get("sprite", ""), back, mon.get("shiny", false)]
	if _pictures.has(key): return _pictures[key]
	var battler := _battler(mon, back)
	if not battler.is_empty():
		_pictures[key] = battler
		return battler
	if _app != null and int(mon.get("number", 0)) > 0:
		_requests += 1
		_asked[_requests] = key
		_app.battle_picture(_requests, int(mon.number), back, bool(mon.get("shiny", false)), String(mon.get("sprite", "")))
	var result := {}
	var sprite: String = mon.get("sprite", "")
	if not sprite.is_empty() and not _followers.is_empty():
		for folder in (["Followers shiny", "Followers"] if mon.get("shiny", false) else ["Followers"]):
			var file: String = _followers.path_join(folder).path_join(sprite + ".png")
			if not FileAccess.file_exists(file): continue
			var sheet := Image.load_from_file(file)
			if not sheet: continue
			var cell := sheet.get_width() / 4
			var frame := sheet.get_region(Rect2i(0, (3 if back else 0) * cell, cell, cell))
			var used := frame.get_used_rect()
			result = {"texture": ImageTexture.create_from_image(frame), "bottom": used.end.y - 1 if used.size.y > 0 else cell - 1}
			break
	_pictures[key] = result
	return result

func _battler(mon: Dictionary, back: bool) -> Dictionary:
	var sprite := String(mon.get("sprite", ""))
	if sprite.is_empty(): return {}
	var view := "Back" if back else "Front"
	var names := [sprite + "_female", sprite] if String(mon.get("gender", "")) == "F" else [sprite]
	for root in _battlers:
		for folder in ([view + " shiny", view] if mon.get("shiny", false) else [view]):
			for name in names:
				var file: String = root.path_join(folder).path_join(name + ".png")
				if not FileAccess.file_exists(file): continue
				var image := Image.load_from_file(file)
				if not image: continue
				if image.get_width() >= 160: image.resize(image.get_width() / 2, image.get_height() / 2, Image.INTERPOLATE_NEAREST)
				var used := image.get_used_rect()
				return {"texture": ImageTexture.create_from_image(image), "bottom": used.end.y - 1 if used.size.y > 0 else image.get_height() - 1}
	return {}

func _on_picture(request: int, png: PackedByteArray) -> void:
	var key = _asked.get(request)
	_asked.erase(request)
	if key == null or png.is_empty(): return
	var image := Image.new()
	if image.load_png_from_buffer(png) != OK: return
	var used := image.get_used_rect()
	_pictures[key] = {"texture": ImageTexture.create_from_image(image), "bottom": used.end.y - 1 if used.size.y > 0 else image.get_height() - 1}
	changed.emit()

static func _load(file: String) -> Texture2D:
	var image := Image.load_from_file(file) if FileAccess.file_exists(file) else null
	return ImageTexture.create_from_image(image) if image else null

## FireRed's bitmap font. The atlas stores the game's glyph values as pure red (1), green (2) and blue (3); each
## colour set the game prints with is made once by swapping those for {fg, shadow}, as gfx.mjs does.
class Font8:
	var atlas: Image
	var info: Dictionary
	var glyphs: Dictionary
	var _sheets := {}

	func _init(image: Image, font_info: Dictionary) -> void:
		atlas = image
		atlas.convert(Image.FORMAT_RGBA8)
		info = font_info
		glyphs = info.get("glyphs", info.get("chars", {}))

	func glyph(character: String) -> Dictionary:
		return glyphs.get(character, glyphs.get(FALLBACK.get(character, ""), glyphs.get("?", {})))

	func measure(text: String) -> int:
		var width := 0
		for character in text: width += int(glyph(character).get("advance", 0))
		return width

	func sheet(colors: Dictionary) -> Texture2D:
		var key := JSON.stringify(colors)
		if _sheets.has(key): return _sheets[key]
		var image: Image = atlas.duplicate()
		var fg := _color(colors.get("fg", [74, 74, 74]))
		var shadow := _color(colors.get("shadow", [214, 214, 206]))
		var fg_value := int(info.get("foregroundValue", 1))
		var shadow_value := int(info.get("shadowValue", 2))
		for y in image.get_height():
			for x in image.get_width():
				var c := image.get_pixel(x, y)
				if c.a < 0.5:
					image.set_pixel(x, y, Color(0, 0, 0, 0))
					continue
				var value := 1 if c.r >= c.g and c.r >= c.b else (2 if c.g >= c.b else 3)
				image.set_pixel(x, y, fg if value == fg_value else (shadow if value == shadow_value else Color(0, 0, 0, 0)))
		var texture := ImageTexture.create_from_image(image)
		_sheets[key] = texture
		return texture

	## Draws text with its top-left at (x, y) on a CanvasItem; returns the width drawn. limit: characters to show.
	func draw(canvas: CanvasItem, text: String, x: float, y: float, colors: Dictionary, limit := 1 << 30) -> int:
		var texture := sheet(colors)
		var left := x
		var count := 0
		for character in text:
			if count >= limit: break
			count += 1
			var g := glyph(character)
			if g.is_empty(): continue
			if int(g.w) > 0 and int(g.h) > 0:
				canvas.draw_texture_rect_region(texture, Rect2(left, y, g.w, g.h), Rect2(g.x, g.y, g.w, g.h))
			left += int(g.advance)
		return int(left - x)

	## One named glyph drawn whole, such as the healthbox's "Lv".
	func draw_glyph(canvas: CanvasItem, key: String, x: float, y: float, colors: Dictionary) -> int:
		if not glyphs.has(key): return draw(canvas, key, x, y, colors)
		var g: Dictionary = glyphs[key]
		canvas.draw_texture_rect_region(sheet(colors), Rect2(x, y, g.w, g.h), Rect2(g.x, g.y, g.w, g.h))
		return int(g.advance)

	static func _color(rgb: Array) -> Color:
		return Color8(int(rgb[0]), int(rgb[1]), int(rgb[2]))
