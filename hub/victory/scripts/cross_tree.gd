extends Node3D
## A tree built the way the DS games build theirs (the island's own pines): its side picture on two upright planes
## crossed like a +, its top picture on flat layers inside the canopy, each as wide as the tree is at its height, so
## the tilted camera sees a full, round crown, and its ground picture (its shadow) flat on the ground under it. Sharp, unshaded pixels like the island's textures. Each picture may be
## a strip of frames in a row (the tree's lights twinkling), all shown in step. Units are tiles; the origin is the
## middle of the tree's foot.

var side := ""  # res:// path of the side picture (the foot at its bottom row)
var top := ""  # res:// path of the picture seen from above
var ground := ""  # res:// path of the picture on the ground under it (see-through: its shadow)
var frames := 1  # frames in a row in the side picture
var top_frames := 1  # and in the top picture
var seconds := 0.5  # a frame
var width := 4.0  # tiles across the side picture
var layers: Array = [0.3, 0.55]  # where the top layers sit, as fractions of the side picture's height from its foot
var snowy := false

var _side_materials: Array[StandardMaterial3D] = []
var _top_materials: Array[StandardMaterial3D] = []
var _time := 0.0


func build() -> void:
	var side_texture := load(side) as Texture2D
	var top_texture := load(top) as Texture2D
	if side_texture == null or top_texture == null: return
	var picture := side_texture.get_image()
	var across_frame := picture.get_width() / maxi(1, frames)
	var pixel := width / across_frame  # tiles per picture pixel
	var tall := picture.get_height() * pixel
	for angle in [0.0, PI / 2.0]:
		var plane := QuadMesh.new()
		plane.size = Vector2(width, tall)
		var node := MeshInstance3D.new()
		node.mesh = plane
		node.material_override = _material(side_texture, frames)
		_side_materials.append(node.material_override)
		node.rotation.y = angle
		node.position.y = tall / 2.0
		add_child(node)
	# The shadow: flat on the ground, as wide as the tree, see-through so the ground shows.
	var shade := load(ground) as Texture2D if not ground.is_empty() else null
	if shade:
		var patch := PlaneMesh.new()
		patch.size = Vector2(width, width)
		var node := MeshInstance3D.new()
		node.mesh = patch
		var material := _material(shade, 1)
		material.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
		node.material_override = material
		node.position.y = 0.02
		add_child(node)
	for at in layers:
		var row := clampi(picture.get_height() - 1 - int(float(at) * picture.get_height()), 0, picture.get_height() - 1)
		var across := _span(picture, row, across_frame) * pixel
		if across <= 0.0: continue
		var layer := PlaneMesh.new()
		layer.size = Vector2(across, across)
		var node := MeshInstance3D.new()
		node.mesh = layer
		node.material_override = _material(top_texture, top_frames)
		_top_materials.append(node.material_override)
		node.position.y = float(at) * tall
		add_child(node)


## How many pixels across the picture's first frame ([across] wide) are solid on [row].
static func _span(picture: Image, row: int, across: int) -> float:
	var first := -1
	var last := -1
	for x in across:
		if picture.get_pixel(x, row).a > 0.5:
			if first < 0: first = x
			last = x
	return 0.0 if first < 0 else float(last - first + 1)


static func _material(texture: Texture2D, count: int) -> StandardMaterial3D:
	var material := StandardMaterial3D.new()
	material.uv1_scale = Vector3(1.0 / maxi(1, count), 1.0, 1.0)
	material.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	material.albedo_texture = texture
	material.texture_filter = BaseMaterial3D.TEXTURE_FILTER_NEAREST
	material.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA_SCISSOR
	material.alpha_scissor_threshold = 0.5
	material.cull_mode = BaseMaterial3D.CULL_DISABLED
	return material


func _process(delta: float) -> void:
	_time += delta
	var step := int(_time / seconds)
	for material in _side_materials: material.uv1_offset.x = float(step % maxi(1, frames)) / maxi(1, frames)
	for material in _top_materials: material.uv1_offset.x = float(step % maxi(1, top_frames)) / maxi(1, top_frames)
