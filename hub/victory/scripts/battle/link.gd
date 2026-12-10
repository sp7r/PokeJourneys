## Where a battle is played. Normally on the PokeJourneys server, which referees it (server ServerBattles.cs): in the
## app the plugin gives the server and session (live_connect -> live_ready, as for the live connection); on a PC
## --server=http://127.0.0.1:5280 signs in a test player with the server's development sign-in (--server-name=Name,
## default "Battle tester"). Without either, on a PC only, this runs the battle service itself for checking the screen
## offline (tools/battle/qjs/service.mjs, one JSON line per command and per answer): --qjs=<qjs.exe or node> (or
## JOURNEYS_QJS; default node) and --battle-service=<battle-service.js> (default
## app/build/generated/battleService/battle-service.js, made by node tools/battle/qjs/build.mjs).
## Either way the screen sends the service's commands and gets its answers ({ ok, lines, steps, state, result? }):
##   dome (against the computer: /api/dome/start), raid { raid } (a raid's boss: /api/raids/{raid}/battle),
##   pvp { battle } (a battle between players the server already started, from battle_start: /api/battles/{battle},
##   whose answers come by themselves as the other player chooses), choose { choice, sequence } and forfeit.
extends Node

signal reply(answer: Dictionary)
signal failed(message: String)

var server := ""  # the server's base URL when battles are played there
var _token := ""
var _battle := ""  # the server's id for this player's battle
var _pvp := false  # a battle between players: choices to /api/battles, answers from its /view
var _turn := 0  # a pvp battle's choices so far
var _seen := 0  # a pvp battle's views so far
var _last := {}  # a pvp battle's latest state
var _pending: Array = []  # commands sent before the sign-in finished
var _pipe: FileAccess
var _pid := -1
var _buffer := PackedByteArray()

func start(args: Dictionary) -> bool:
	# Opened over the hub, which hands over its own session (others.gd).
	if args.has("session"):
		_ready_server(String(args.server).trim_suffix("/"), String(args.session))
		return true
	if Engine.has_singleton("PokeJourneys") and Engine.get_singleton("PokeJourneys").has_method("live_connect"):
		var app := Engine.get_singleton("PokeJourneys")
		app.connect("live_ready", _on_live_ready, CONNECT_ONE_SHOT)
		app.call("live_connect")
		return true
	if args.has("server"):
		_sign_in(String(args.server).trim_suffix("/"), String(args.get("server-name", "Battle tester")))
		return true
	return _start_local(args)

func _on_live_ready(url: String, token: String, message: String) -> void:
	if url.is_empty():
		failed.emit(message if not message.is_empty() else "The server can't be reached.")
		return
	_ready_server(url.replace("wss://", "https://").replace("ws://", "http://").trim_suffix("/api/live"), token)

func _sign_in(base: String, name: String) -> void:
	var answer := await _http(base + "/api/auth/dev", HTTPClient.METHOD_POST, {"name": name}, "")
	if answer.code != 200:
		failed.emit("Development sign-in failed (%d). Start the server with --dev-signin." % answer.code)
		return
	_ready_server(base, String(answer.body.get("sessionToken", "")))

func _ready_server(base: String, token: String) -> void:
	server = base
	_token = token
	for command in _pending: send(command)
	_pending.clear()

func send(command: Dictionary) -> void:
	if _pipe:
		_pipe.store_string(JSON.stringify(command) + "\n")
		_pipe.flush()
		return
	if server.is_empty():
		_pending.append(command)
		return
	if command.cmd == "pvp" or _pvp:
		_send_pvp(command)
		return
	var answer: Dictionary
	match command.cmd:
		"dome":
			# A chosen team (teams.gd: a rental or Vault team) battles Open Singles at level 50 on the server.
			var body := {"format": command.get("format", "gen7randombattle")}
			if command.get("team") is Dictionary: body.team = command.team
			answer = await _http(server + "/api/dome/start", HTTPClient.METHOD_POST, body, _token)
		"raid": answer = await _http(server + "/api/raids/%d/battle" % int(command.raid), HTTPClient.METHOD_POST, {}, _token)
		"choose": answer = await _http(server + "/api/dome/%s/choice" % _battle, HTTPClient.METHOD_POST, {"choice": command.choice, "sequence": command.sequence}, _token)
		"forfeit": answer = await _http(server + "/api/dome/%s/forfeit" % _battle, HTTPClient.METHOD_POST, {}, _token)
		_: answer = {"code": 400, "body": {"error": "Unknown command: %s" % command.cmd}}
	var body: Dictionary = answer.body
	if answer.code == 200:
		_battle = String(body.get("battle", _battle))
		body.ok = true
	else:
		body = {"ok": false, "error": _error(answer)}
	reply.emit(body)

func _error(answer: Dictionary) -> String:
	return String(answer.body.get("error", "The server answered %d." % answer.code))

## A battle between players: choices are posted, and every answer (this player's view after either side's choice)
## comes from the view's long poll.
func _send_pvp(command: Dictionary) -> void:
	var answer: Dictionary
	match command.cmd:
		"pvp":
			_pvp = true
			_battle = String(command.battle)
			_poll()
			return
		"choose":
			_turn += 1
			answer = await _http(server + "/api/battles/%s/choice" % _battle, HTTPClient.METHOD_POST, {"turn": _turn, "choice": command.choice}, _token)
			if answer.code != 200: _turn -= 1
		"forfeit": answer = await _http(server + "/api/battles/%s/forfeit" % _battle, HTTPClient.METHOD_POST, {}, _token)
		_: answer = {"code": 400, "body": {"error": "A battle between players can't do %s." % command.cmd}}
	if answer.code != 200: reply.emit({"ok": false, "error": _error(answer)})

func _poll() -> void:
	var misses := 0
	while is_inside_tree():
		var answer := await _http(server + "/api/battles/%s/view?after=%d" % [_battle, _seen], HTTPClient.METHOD_GET, {}, _token)
		if answer.code != 200:
			misses += 1
			if answer.code in [403, 404, 409] or misses >= 5:
				failed.emit(_error(answer))
				return
			await get_tree().create_timer(2.0).timeout
			continue
		misses = 0
		var body: Dictionary = answer.body
		_seen = int(body.get("next", _seen))
		var views: Array = body.get("views", [])
		var end = body.get("end")
		for i in views.size():
			var view: Dictionary = views[i]
			view.ok = true
			view.battle = _battle
			_last = view.state
			if end is Dictionary and i == views.size() - 1: view.result = _outcome(end, int(body.side))
			reply.emit(view)
		if end is Dictionary:
			# Ended without a last view (a timeout, or the server stopping): only the end to show.
			if not _last.get("ended", false):
				var state: Dictionary = _last.duplicate(true)
				state.ended = true
				state.won = end.get("winner") != null and int(end.winner) == int(body.side)
				state.slots = []
				reply.emit({"ok": true, "lines": [], "steps": [{"do": "message", "text": String(end.get("reason", "The battle is over."))}],
					"state": state, "result": _outcome(end, int(body.side))})
			return

func _outcome(end: Dictionary, side: int) -> Dictionary:
	var winner = end.get("winner")
	var won: bool = winner != null and int(winner) == side
	# battlePoints: what the winner earned (a Stadium win through matchmaking).
	return {"outcome": "draw" if winner == null else ("won" if won else "lost"), "reason": String(end.get("reason", "")),
		"battlePoints": int(end.get("battlePoints", 0)) if won else 0}

func _http(url: String, method: int, body: Dictionary, token: String) -> Dictionary:
	var request := HTTPRequest.new()
	request.timeout = 40
	add_child(request)
	var headers: PackedStringArray = preload("res://scripts/server_headers.gd").of(token)
	var error := request.request(url, headers, method, "" if method == HTTPClient.METHOD_GET else JSON.stringify(body))
	if error != OK:
		request.queue_free()
		return {"code": 0, "body": {"error": "The server can't be reached."}}
	var result: Array = await request.request_completed
	request.queue_free()
	var parsed = JSON.parse_string((result[3] as PackedByteArray).get_string_from_utf8())
	if result[0] != HTTPRequest.RESULT_SUCCESS: return {"code": 0, "body": {"error": "The server can't be reached."}}
	return {"code": int(result[1]), "body": parsed if parsed is Dictionary else {}}

func _start_local(args: Dictionary) -> bool:
	var program: String = args.get("qjs", OS.get_environment("JOURNEYS_QJS"))
	if program.is_empty(): program = "node"
	var script: String = args.get("battle-service", "")
	if script.is_empty():
		script = ProjectSettings.globalize_path("res://").path_join("../../app/build/generated/battleService/battle-service.js").simplify_path()
	if not FileAccess.file_exists(script):
		failed.emit("Battle service not found at %s. Run node tools/battle/qjs/build.mjs" % script)
		return false
	var started := OS.execute_with_pipe(program, [script], false)
	if started.is_empty():
		failed.emit("Could not start %s" % program)
		return false
	_pipe = started.stdio
	_pid = started.pid
	return true

func _process(_delta: float) -> void:
	if not _pipe: return
	var chunk := _pipe.get_buffer(1 << 16)
	if chunk.is_empty(): return
	_buffer.append_array(chunk)
	var end := _buffer.find(10)
	while end >= 0:
		var answer = JSON.parse_string(_buffer.slice(0, end).get_string_from_utf8())
		_buffer = _buffer.slice(end + 1)
		end = _buffer.find(10)
		if answer is Dictionary: reply.emit(answer)
		else: failed.emit("The battle service sent something unreadable.")

func _exit_tree() -> void:
	if _pid > 0: OS.kill(_pid)
