extends Node3D
## The throw and opening flash. The follower appears when the flash starts. The ball is the follower's own, from the
## follower pack's graphics (res://balls: ball_<NAME>.png, eight spinning frames, and ball_<NAME>_open.png; credited in
## CREDITS.md), drawn at half their size as the pack draws them doubled; without them, a small drawn Poké Ball.

signal opened

const CLOSED := [
	"   ###   ",
	"  #RRR#  ",
	" #RRRRR# ",
	"#RRRRRRR#",
	"###WWW###",
	"#WW#W#WW#",
	" #WWWWW# ",
	"  #WWW#  ",
	"   ###   ",
]
const OPEN := [
	"   ###   ",
	"  #RRR#  ",
	"   #R#   ",
	"    #    ",
	"    *    ",
	"  #WWW#  ",
	" #WWWWW# ",
	"  #WWW#  ",
	"   ###   ",
]
const FLASH := [
	"     *     ",
	"  *  *  *  ",
	"   * * *   ",
	"    WWW    ",
	"    WWW    ",
	"***WWWWW***",
	"    WWW    ",
	"    WWW    ",
	"   * * *   ",
	"  *  *  *  ",
	"     *     ",
]
const PALETTE := {"#": Color("222638"), "R": Color("e54848"), "W": Color("fff9ed"), "*": Color("ffd66b")}

const BALLS := "res://balls/ball_%s.png"
## About the drawn ball's size: the pack's balls are about 24 pixels across.
const BALL_PIXEL := 1.0 / 58.0

var _sprite := Sprite3D.new()
var _open: Texture2D


## [ball]: the follower's ball as the pack names it ("POKEBALL", "DIVEBALL"...); a Poké Ball when it has none.
func play(from: Vector3, ball := "") -> void:
	var name := ball if ResourceLoader.exists(BALLS % ball) else "POKEBALL"
	var closed: Texture2D = load(BALLS % name) if ResourceLoader.exists(BALLS % name) else null
	var open_path := (BALLS % name).replace(".png", "_open.png")
	_open = load(open_path) if ResourceLoader.exists(open_path) else null
	if closed and _open:
		_sprite.texture = closed
		_sprite.hframes = maxi(1, closed.get_width() / maxi(1, _open.get_width()))
		_sprite.pixel_size = BALL_PIXEL
	else:
		_open = null
		_sprite.texture = _texture(CLOSED)
		_sprite.pixel_size = 1.0 / 22.0
	_sprite.texture_filter = BaseMaterial3D.TEXTURE_FILTER_NEAREST
	_sprite.billboard = BaseMaterial3D.BILLBOARD_ENABLED
	_sprite.shaded = false
	_sprite.render_priority = 1
	add_child(_sprite)
	var start := from + Vector3.UP * 0.65
	_throw(0.0, start)
	var animation := create_tween()
	animation.tween_method(_throw.bind(start), 0.0, 1.0, 0.27)
	animation.tween_callback(_opening)
	animation.tween_interval(0.05)
	animation.tween_callback(_flash)
	animation.tween_property(_sprite, "modulate:a", 0.0, 0.14)
	animation.tween_callback(queue_free)


func _throw(progress: float, start: Vector3) -> void:
	var landing := global_position + Vector3.UP * 0.35
	_sprite.global_position = start.lerp(landing, progress) + Vector3.UP * sin(progress * PI) * 0.65
	# The pack's ball spins through its frames on the way.
	if _sprite.hframes > 1: _sprite.frame = int(progress * _sprite.hframes * 2) % _sprite.hframes


func _opening() -> void:
	if _open:
		_sprite.hframes = 1
		_sprite.frame = 0
		_sprite.texture = _open
	else:
		_sprite.texture = _texture(OPEN)


func _flash() -> void:
	if is_queued_for_deletion(): return
	_sprite.texture = _texture(FLASH)
	_sprite.hframes = 1
	_sprite.pixel_size = 1.0 / 22.0
	_sprite.scale *= 1.4
	opened.emit()


func _texture(rows: Array) -> ImageTexture:
	var image := Image.create_empty(rows[0].length(), rows.size(), false, Image.FORMAT_RGBA8)
	for y in rows.size():
		for x in rows[y].length():
			if PALETTE.has(rows[y][x]): image.set_pixel(x, y, PALETTE[rows[y][x]])
	return ImageTexture.create_from_image(image)
