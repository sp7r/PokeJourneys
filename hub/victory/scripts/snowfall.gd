extends CanvasLayer
## Snow over the island in winter (season.gd): a few square flakes drifting down and a little sideways, in the hub's
## GBA-sized pixels, over the island and under every window and menu, only while the island shows (not in buildings).

const PIXELS_TALL := 240.0  # flakes are drawn in pixels of a 240-tall screen, like the hub's menus
const FLAKES := 90

var island: Node3D
var _field := Node2D.new()
var _flakes := CPUParticles2D.new()
var _size := Vector2.ZERO


func _ready() -> void:
	layer = 0
	add_child(_field)
	_flakes.amount = FLAKES
	# In the field's scaled pixels: sizes, speeds and places all count in them.
	_flakes.local_coords = true
	_flakes.emission_shape = CPUParticles2D.EMISSION_SHAPE_RECTANGLE
	_flakes.direction = Vector2(0.3, 1.0)
	_flakes.spread = 14.0
	_flakes.gravity = Vector2(0.0, 1.5)
	_flakes.initial_velocity_min = 9.0
	_flakes.initial_velocity_max = 17.0
	_flakes.scale_amount_min = 1.0
	_flakes.scale_amount_max = 2.0
	_flakes.color = Color(1.0, 1.0, 1.0, 0.8)
	_field.add_child(_flakes)


func _process(_delta: float) -> void:
	visible = island == null or island.visible
	var view := get_viewport().get_visible_rect().size
	if view == _size: return
	_size = view
	var pixel := maxf(1.0, floorf(view.y / PIXELS_TALL))
	_field.scale = Vector2.ONE * pixel
	var wide := view.x / pixel
	var tall := view.y / pixel
	# From just above the screen, a little wider than it (they drift right), long enough to fall past its bottom.
	_flakes.position = Vector2(wide * 0.4, -6.0)
	_flakes.emission_rect_extents = Vector2(wide * 0.65, 4.0)
	_flakes.lifetime = (tall + 20.0) / _flakes.initial_velocity_min
	_flakes.preprocess = _flakes.lifetime
	_flakes.restart()
