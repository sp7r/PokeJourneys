## Pokémon Stadium 2's announcer in the hub's battles: clips the hub build exported from the player's own cartridge
## (tools/hub/announcer/stadium2.js into <hub data>/announcer/, listed in announcer.json), said when the battle
## screen plays a {do: "cue"} step (tools/battle/announcer.mjs makes them from the battle's protocol). The same rules
## as announcer.mjs's Announcer: one clip at a time; while one plays only the newest cue waits (the one that matters
## more, on a tie the newer), and drops it when it has waited too long; a much more important cue (a faint, the end
## of the battle) cuts a minor one short. No cartridge, no folder, or the volume at 0: it stays quiet.
extends Node

## A waiting cue older than this (ms) is old news.
const STALE_MS := 1500
## A cue this much more important than the clip playing cuts it short.
const CUT_IN := 40

## Print every cue and the clip said for it (for checks: battle.gd's --auto).
var verbose := false

var _dir := ""
var _map := {}
var _player: AudioStreamPlayer
var _playing := {}  # the cue being said
var _waiting := {}  # {cue, at}
var _last := {}  # cue name -> the variant said last
var _streams := {}  # file name -> AudioStreamWAV
var _rng := RandomNumberGenerator.new()

## Loads <data>/announcer/announcer.json; volume from 0 (off) to 100. False when there is nothing to say.
func setup(data_root: String, volume: int) -> bool:
	_rng.randomize()
	_dir = data_root.path_join("announcer")
	var text := FileAccess.get_file_as_string(_dir.path_join("announcer.json"))
	var parsed = JSON.parse_string(text) if not text.is_empty() else null
	_map = parsed if parsed is Dictionary else {}
	if volume <= 0: _map = {}
	if _map.is_empty(): return false
	_player = AudioStreamPlayer.new()
	_player.volume_db = linear_to_db(clampf(volume / 100.0, 0.0, 1.0))
	_player.finished.connect(_finished)
	add_child(_player)
	return true

## The clips a cue can use, from announcer.json's "cues".
func clips_for(event: Dictionary) -> Array:
	if _map.is_empty(): return []
	return _map.get("cues", {}).get(String(event.get("cue", "")), [])

func cue(event: Dictionary) -> void:
	if verbose: print("announcer: cue %s" % event.get("cue", ""))
	if clips_for(event).is_empty(): return
	if _playing.is_empty():
		_start(event)
		return
	if int(event.get("priority", 0)) >= int(_playing.get("priority", 0)) + CUT_IN:
		_player.stop()
		_playing = {}
		_waiting = {}
		_start(event)
		return
	if _waiting.is_empty() or int(event.get("priority", 0)) >= int(_waiting.cue.get("priority", 0)):
		_waiting = {"cue": event, "at": Time.get_ticks_msec()}

## Silence, for leaving the battle.
func stop() -> void:
	if _player: _player.stop()
	_playing = {}
	_waiting = {}

func _start(event: Dictionary) -> void:
	var clips := clips_for(event)
	var index := _rng.randi_range(0, clips.size() - 1) if clips.size() > 1 else 0
	var kind := String(event.get("cue", ""))
	if clips.size() > 1 and index == int(_last.get(kind, -1)): index = (index + 1) % clips.size()
	_last[kind] = index
	var stream := _stream(String(clips[index]))
	if stream == null:
		_playing = {}
		return
	_playing = event
	_player.stream = stream
	_player.play()
	if verbose: print("announcer: says %s for %s (%.1f s)" % [clips[index], kind, stream.get_length()])

func _finished() -> void:
	_playing = {}
	var next := _waiting
	_waiting = {}
	if not next.is_empty() and Time.get_ticks_msec() - int(next.at) <= STALE_MS: _start(next.cue)

func _stream(file: String) -> AudioStreamWAV:
	if _streams.has(file): return _streams[file]
	var path := _dir.path_join(file)
	var stream: AudioStreamWAV = AudioStreamWAV.load_from_file(path) if FileAccess.file_exists(path) else null
	if stream == null: push_warning("announcer: can't load %s" % path)
	_streams[file] = stream
	return stream
