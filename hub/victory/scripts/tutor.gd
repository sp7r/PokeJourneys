extends RefCounted
## The Move Tutor (the server's MoveTutors.cs, with the hub's own server session): the move reminder and the move tutor
## teach a Vault Pokémon a move it could legally have learned, for money from the shared wallet. The taught Pokémon
## replaces the old one in the Vault; the app brings it over (server_changed).


static func speak(host: Node) -> void:
	if host.others.session().is_empty():
		await host._show_pages(["The Move Tutor needs the server. Check your connection and try again."])
		return
	while true:
		var house := await _call(host, "GET", "/api/tutor")
		if house.is_empty(): return
		var labels := ["Remember a move  %s" % _yen(int(house.reminderPrice)), "Learn a tutor move  %s" % _yen(int(house.tutorPrice)), "Back"]
		var pick := await _ask(host, "Which would you like? You have %s." % _yen(int(house.get("money", 0))), labels)
		if pick < 0 or pick > 1: return
		await _teach(host, house, "reminder" if pick == 0 else "tutor")


static func _teach(host: Node, house: Dictionary, kind: String) -> void:
	var pokemon: Array = house.get("pokemon", [])
	if pokemon.is_empty():
		await host._show_pages(["I teach your Vault Pokémon. Deposit one at the PokeVault first!"])
		return
	var labels: Array = pokemon.map(func(p): return "%s  Lv.%d" % [p.name, int(p.level)])
	labels.append("Back")
	var pick := await _ask(host, "Which Pokémon?", labels, true)
	if pick < 0 or pick >= pokemon.size(): return
	var chosen := await _call(host, "GET", "/api/tutor/%d" % int(pokemon[pick].vaultId))
	if chosen.is_empty(): return
	var offered: Array = chosen.get(kind, [])
	if offered.is_empty():
		await host._show_pages(["There's no move %s can %s right now." % [chosen.name, "remember" if kind == "reminder" else "learn from me"]])
		return
	labels = offered.map(func(m): return m.name)
	labels.append("Back")
	var which := await _ask(host, "Which move should %s %s?" % [chosen.name, "remember" if kind == "reminder" else "learn"], labels, true)
	if which < 0 or which >= offered.size(): return
	var move: Dictionary = offered[which]
	# Its first empty slot, else the move it forgets.
	var moves: Array = chosen.get("moves", [])
	var slot := -1
	for i in moves.size():
		if int(moves[i].id) == 0:
			slot = i
			break
	if slot < 0:
		labels = moves.map(func(m): return m.name)
		labels.append("Back")
		slot = await _ask(host, "%s already knows four moves. Which should it forget for %s?" % [chosen.name, move.name], labels)
		if slot < 0 or slot >= moves.size(): return
	var price := int(house.reminderPrice) if kind == "reminder" else int(house.tutorPrice)
	var forget := "" if int(moves[slot].id) == 0 else " in place of %s" % moves[slot].name
	if await _ask(host, "Teach %s %s%s for %s?" % [chosen.name, move.name, forget, _yen(price)], ["Yes", "No"]) != 0: return
	var taught := await _call(host, "POST", "/api/tutor/teach", {"vaultId": int(chosen.vaultId), "kind": kind, "move": int(move.id), "slot": slot, "requestId": _request()})
	if taught.is_empty(): return
	if Engine.has_singleton("PokeJourneys"): Engine.get_singleton("PokeJourneys").server_changed()
	if String(taught.get("forgot", "")).is_empty():
		await host._show_pages(["%s learned %s!" % [taught.name, taught.learned]])
	else:
		await host._show_pages(["1, 2 and... Poof!", "%s forgot %s and learned %s!" % [taught.name, taught.forgot, taught.learned]])


static func _yen(amount: int) -> String:
	var digits := str(absi(amount))
	var grouped := ""
	while digits.length() > 3:
		grouped = "," + digits.right(3) + grouped
		digits = digits.left(digits.length() - 3)
	return "¥" + digits + grouped


static func _request() -> String:
	return "tutor-%d-%d" % [Time.get_unix_time_from_system() * 1000, randi()]


static func _ask(host: Node, prompt: String, labels: Array, scroll := false) -> int:
	host.player.locked = true
	host.message.ask(prompt, labels, 0, scroll)
	var choice: int = await host.message.answered
	host.player.locked = false
	return choice


## One call to the server with the hub's session: its JSON answer, or {} after saying what went wrong.
static func _call(host: Node, method: String, path: String, body = null) -> Dictionary:
	var session: Array = host.others.session()
	if session.is_empty():
		await host._show_pages(["The Move Tutor needs the server. Check your connection and try again."])
		return {}
	var request := HTTPRequest.new()
	request.timeout = 30.0
	host.add_child(request)
	var headers: PackedStringArray = preload("res://scripts/server_headers.gd").of(String(session[1]))
	var verb := HTTPClient.METHOD_GET if method == "GET" else HTTPClient.METHOD_POST
	host.player.locked = true
	request.request(String(session[0]) + path, headers, verb, JSON.stringify(body) if body != null else "")
	var result: Array = await request.request_completed
	host.player.locked = false
	request.queue_free()
	var parsed = JSON.parse_string((result[3] as PackedByteArray).get_string_from_utf8())
	var answer: Dictionary = parsed if parsed is Dictionary else {}
	if result[1] == 200: return answer if not answer.is_empty() else {"ok": true}
	await host._show_pages([String(answer.get("error", "The Move Tutor can't reach the server right now."))])
	return {}
