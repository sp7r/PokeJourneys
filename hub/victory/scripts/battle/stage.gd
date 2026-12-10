extends SubViewport
## The 3D arena behind the battle screen (battle.gd): Black 2's Pokémon World Tournament stage (zone 193) at 1:1, from
## the player's own cartridge into the hub data like the island's rooms (interiors/arena-pwt: tools/hub/build/rooms.json,
## tools/hub/victory/interiors-bw.js, and HubRooms.kt on the phone), seen through a camera that drifts a little. The
## Pokémon stay the battle screen's 2D pictures, drawn where spot() puts each side's place on the ring. Without the
## arena (an island built before it was added), a plain floor in the dark.
## battle.gd draws this viewport's picture under everything else, over the part of its screen that resize() was given.

const ObjLoader = preload("res://scripts/obj_loader.gd")
const ROOM := "arena-pwt"
## Its spotlights' glow pictures (_glow).
const GLOWS := ["in79light02", "in79light03"]
## How far and how slowly the camera drifts: tiles, and radians a second.
const DRIFT := Vector3(0.35, 0.12, 0.0)
const DRIFT_SPEED := Vector2(0.21, 0.13)

## In the room's tiles (ObjLoader's axes): where each side's Pokémon stands on the ring, and the camera at rest.
var spots := {"p1": Vector3(5.75, 2, 1.25), "p2": Vector3(9.25, 2, -1.75)}
var eye := Vector3(2.5, 6.5, 16.0)
var look := Vector3(7.6, 2.9, -0.5)
var fov := 24.0
var camera := Camera3D.new()
var sway := true  # off for --auto checks, so their pictures repeat
var canvas := Rect2(0, 0, 320, 180)  # the part of the battle screen it covers, in the battle screen's pixels
var loaded := false  # the arena, rather than the plain floor
var _time := 0.0

func _init() -> void:
	own_world_3d = true
	render_target_update_mode = SubViewport.UPDATE_ALWAYS
	msaa_3d = Viewport.MSAA_DISABLED

## Builds the scene from the hub data at [root].
func setup(root: String) -> void:
	var environment := Environment.new()
	environment.background_mode = Environment.BG_COLOR
	environment.background_color = Color(0.02, 0.02, 0.05)
	environment.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	environment.ambient_light_color = Color.WHITE
	var world := WorldEnvironment.new()
	world.environment = environment
	add_child(world)
	camera.fov = fov
	camera.near = 0.05
	camera.far = 300.0
	add_child(camera)
	camera.current = true
	loaded = _load_room(root.path_join("interiors").path_join(ROOM))
	if not loaded: _floor()
	_place_camera()

func _load_room(folder: String) -> bool:
	var file := folder.path_join("room.json")
	if not FileAccess.file_exists(file): return false
	var info = JSON.parse_string(FileAccess.get_file_as_string(file))
	if not info is Dictionary or not info.get("meshes") is Array: return false
	for mesh in info.meshes:
		var path := folder.path_join(String(mesh))
		if not FileAccess.file_exists(path): return false
		var node := MeshInstance3D.new()
		node.mesh = ObjLoader.load_obj(path)
		_glow(node.mesh)
		add_child(node)
	return true

## The cartridge draws the spotlights' glows see-through, by the polygon's alpha, which the export doesn't keep: their
## pictures are black where nothing shines, so they're added to what's behind them instead.
func _glow(mesh: ArrayMesh) -> void:
	for i in mesh.get_surface_count():
		var material := mesh.surface_get_material(i) as StandardMaterial3D
		if material and GLOWS.any(func(name): return mesh.surface_get_name(i).ends_with(name)):
			material.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
			material.blend_mode = BaseMaterial3D.BLEND_MODE_ADD

func _floor() -> void:
	var plane := PlaneMesh.new()
	plane.size = Vector2(60, 60)
	var material := StandardMaterial3D.new()
	material.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	material.albedo_color = Color8(150, 156, 170)
	plane.material = material
	var node := MeshInstance3D.new()
	node.mesh = plane
	node.position = Vector3(look.x, spots.p1.y, look.z)
	add_child(node)

## Covers [rect] of the battle screen, drawn with [pixels] of its own to each of the battle screen's.
func resize(rect: Rect2, pixels: float) -> void:
	canvas = rect
	size = Vector2i(maxi(1, roundi(rect.size.x * pixels)), maxi(1, roundi(rect.size.y * pixels)))

func _process(delta: float) -> void:
	if not sway: return
	_time += delta
	_place_camera()

func _place_camera() -> void:
	var drift := Vector3(sin(_time * DRIFT_SPEED.x) * DRIFT.x, sin(_time * DRIFT_SPEED.y) * DRIFT.y, 0.0)
	camera.look_at_from_position(eye + drift, look, Vector3.UP)

## A point in the arena on the battle screen.
func to_screen(point: Vector3) -> Vector2:
	return canvas.position + camera.unproject_position(point) / Vector2(size) * canvas.size

## Where [side]'s Pokémon stands on the battle screen ("base"), and how many of the battle screen's pixels a tile is
## there with the camera at rest ("tile"), so its picture keeps one size while the camera drifts.
func spot(side: String) -> Dictionary:
	var at: Vector3 = spots[side]
	var depth := (at - eye).dot((look - eye).normalized())
	return {"base": to_screen(at), "tile": canvas.size.y / (2.0 * tan(deg_to_rad(fov) / 2.0) * depth)}
