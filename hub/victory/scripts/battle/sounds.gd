## The battle screen's music and sounds, besides the moves' own (move_anim.gd) and the announcer (announcer.gd): Black
## 2's Pokémon World Tournament battle theme and its winner's theme, and its hit, Poké Ball and fainting sounds, which the hub build renders from the player's own cartridge into <hub data>/music/ under the names below
## (HubMusic.kt; music.json gives each one's rate and loop), and each Pokémon's cry from the follower pack
## (res://cries, as follower.gd plays them). What's missing stays quiet, and so does everything at volume 0.
extends Node

const Music = preload("res://scripts/music.gd")
const CRIES := "res://cries/%s.ogg"
const THEME := "battle-theme"
const WON := "battle-won"
## How long a song takes to fade out (s).
const FADE := 0.8
## Cries a little under the rest, as follower.gd plays them.
const CRY_DB := -4.0
## A fainting Pokémon's cry is slower and lower.
const FAINT_PITCH := 0.8

## Print each sound as it starts (for checks: battle.gd's --auto).
var verbose := false

var _dir := ""
var _list := {}  # music.json
var _gain := 1.0
var _music: AudioStreamPlayer
var _song := ""
var _fade: Tween
var _impact := "hit"  # the next hit's sound, from the effectiveness cue before it
var _streams := {}

## Reads <data>/music/music.json; volume from 0 (off) to 100.
func setup(data_root: String, volume: int) -> void:
	_dir = data_root.path_join("music")
	var file := _dir.path_join("music.json")
	var parsed = JSON.parse_string(FileAccess.get_file_as_string(file)) if FileAccess.file_exists(file) else null
	_list = parsed if parsed is Dictionary else {}
	_gain = clampf(volume / 100.0, 0.0, 1.0)
	_music = AudioStreamPlayer.new()
	add_child(_music)

## Plays [song] over and over, once the one before has faded out ("" only fades it out).
func music(song: String) -> void:
	if song == _song: return
	_song = song
	if _fade: _fade.kill()
	if not _music.playing:
		_play(song)
		return
	_fade = create_tween()
	_fade.tween_property(_music, "volume_db", -40.0, FADE)
	_fade.tween_callback(_play.bind(song))

func _play(song: String) -> void:
	_music.stop()
	var stream := _stream(song, true)
	if stream == null: return
	_music.stream = stream
	_music.volume_db = _db(0.0)
	_music.play()
	if verbose: print("sounds: music %s" % song)

## One of music.json's sounds, once: hit, hit-super, hit-weak, ball-open, faint.
func effect(name: String, db := 0.0, pitch := 1.0) -> void:
	_once(_stream(name, false), db, pitch, name)

## [mon]'s cry (its pack name, the battle steps' "sprite"; a form without its own cry uses the species', as in
## follower.gd), slower and lower as it faints.
func cry(mon: Dictionary, fainting := false) -> void:
	var name := String(mon.get("sprite", ""))
	if name.is_empty() or _gain <= 0.0: return
	var path := CRIES % name
	if not ResourceLoader.exists(path) and name.contains("_"): path = CRIES % name.get_slice("_", 0)
	if not ResourceLoader.exists(path): return
	_once(load(path), CRY_DB, FAINT_PITCH if fainting else 1.0, "cry " + name)

## A move starts: its hits sound normal unless a cue says otherwise.
func moved() -> void:
	_impact = "hit"

## A Pokémon is hit, as effective as the cue before it said (playback.mjs reads a hit's -supereffective and
## -resisted lines before its flicker).
func hit() -> void:
	effect(_impact)
	_impact = "hit"

## The announcer's cue (a {do: "cue"} step): an effectiveness cue picks the sound of the hit that follows it.
func cue(event: Dictionary) -> void:
	var name := String(event.get("cue", ""))
	if name == "supereffective": _impact = "hit-super"
	elif name == "resisted": _impact = "hit-weak"

func _once(stream: AudioStream, db: float, pitch: float, what: String) -> void:
	if stream == null: return
	var player := AudioStreamPlayer.new()
	player.stream = stream
	player.volume_db = _db(db)
	player.pitch_scale = pitch
	add_child(player)
	player.finished.connect(player.queue_free)
	player.play()
	if verbose: print("sounds: %s" % what)

func _db(db: float) -> float:
	return db + linear_to_db(_gain)

## music.json's [name], looping or not; null when it's missing or the volume is 0.
func _stream(name: String, loop: bool) -> AudioStreamWAV:
	if _gain <= 0.0 or not _list.has(name): return null
	var key := name + ("/loop" if loop else "")
	if not _streams.has(key): _streams[key] = Music.qoa(_dir.path_join(name + ".qoa"), _list[name], loop)
	return _streams[key]
