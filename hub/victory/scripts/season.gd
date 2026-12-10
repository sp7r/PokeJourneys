extends RefCounted
## The season, for the title screen's forest and the island's colours: by the date (the northern hemisphere's equinoxes
## and solstices), or `--season=spring|summer|autumn|winter` for a look at another.
##
## The island's grass and leaves take the season's colours when it loads (island.gd), recoloured from the ROMs' own
## textures: only their green and teal pixels, keeping each pixel's brightness so the shading stays. Autumn turns grass
## a light tan, leaves gold, orange and red, and evergreens a deeper bronze and russet; winter turns grass to snow and
## leaves frosty, and darkens the evergreens. Spring and summer are the textures as they are.

const SEASONS := ["spring", "summer", "autumn", "winter"]


## The season on [date] (a Time date dictionary): spring from 20 March, summer from 21 June, autumn from 22 September,
## winter from 21 December.
static func of(date: Dictionary) -> String:
	var day := int(date.month) * 100 + int(date.day)
	if day >= 1221 or day < 320: return "winter"
	if day < 621: return "spring"
	if day < 922: return "summer"
	return "autumn"


static func current() -> String:
	for argument in OS.get_cmdline_user_args():
		if argument.begins_with("--season="):
			var picked := argument.trim_prefix("--season=")
			if picked in SEASONS: return picked
	return of(Time.get_date_dict_from_system())


## Whether [kind] ("grass", "leaves" or "evergreen") looks any different in [season].
static func changes(season: String, kind: String) -> bool:
	return season == "autumn" or season == "winter"


## [image] in [season]'s colours for a surface of [kind]: a copy, or [image] itself when nothing changes.
static func recolor(image: Image, season: String, kind: String) -> Image:
	if image == null or not changes(season, kind): return image
	var out := image.duplicate() as Image
	if out.is_compressed(): out.decompress()
	if out.get_format() != Image.FORMAT_RGBA8: out.convert(Image.FORMAT_RGBA8)
	for y in out.get_height():
		for x in out.get_width():
			var c := out.get_pixel(x, y)
			if c.a == 0.0: continue
			var hue := c.h * 360.0
			# Greens and teals only: trunks, flowers, paths, water and shadows keep their colours. Trees' darkest
			# leaves lean bluer than grass ever does (ground textures can hold shallow water, so grass stops sooner).
			if hue < 65.0 or hue > (185.0 if kind == "grass" else 200.0) or c.s < 0.15: continue
			out.set_pixel(x, y, _shift(c, season, kind))
	return out


static func _shift(c: Color, season: String, kind: String) -> Color:
	var v := c.v
	if season == "autumn":
		if kind == "grass":
			# Dry grass: a light tan, a little lighter than the green was.
			return Color.from_hsv(34.0 / 360.0, clampf(c.s * 0.6, 0.22, 0.45), clampf(v * 0.92 + 0.08, 0.0, 1.0), c.a)
		if kind == "evergreen":
			# Needles: bronze and russet, deeper than the leaves, so the two kinds of tree still read apart.
			var bronze := smoothstep(0.25, 0.8, v)
			return Color.from_hsv(lerpf(8.0, 26.0, bronze) / 360.0, clampf(0.55 + c.s * 0.25, 0.55, 0.8), clampf(v * 0.9, 0.0, 1.0), c.a)
		# Leaves: the lighter a green, the more gold; the darker, the more red.
		var warm := smoothstep(0.3, 0.85, v)
		return Color.from_hsv(lerpf(2.0, 36.0, warm) / 360.0, clampf(0.62 + c.s * 0.3, 0.6, 0.92), clampf(v * 1.05, 0.0, 1.0), c.a)
	# Winter.
	if kind == "grass":
		# Snow: near white, its shading a cold blue.
		return Color.from_hsv(210.0 / 360.0, clampf(0.25 - v * 0.2, 0.04, 0.2), clampf(0.72 + v * 0.3, 0.0, 1.0), c.a)
	if kind == "evergreen":
		# Needles a darker, colder green under the frost.
		return Color.from_hsv(150.0 / 360.0, clampf(c.s * 0.7, 0.2, 0.6), clampf(v * 0.85, 0.0, 1.0), c.a)
	# Frosted leaves: pale grey-blue, lighter on top.
	return Color.from_hsv(205.0 / 360.0, clampf(c.s * 0.25, 0.04, 0.18), clampf(0.45 + v * 0.55, 0.0, 1.0), c.a)
