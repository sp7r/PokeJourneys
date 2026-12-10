extends RefCounted
## The Hyperbolic Time Chamber's trainer (the server's Chamber.cs, with the hub's own server session): up to three Vault
## Pokémon train one stat each, earning effort values over real time until they're picked up, and the Chamber's counter
## (shop.gd). A trained Pokémon replaces the old one in the Vault; the app brings it over (server_changed).

const STATS := ["HP", "Attack", "Defense", "Speed", "Sp. Atk", "Sp. Def"]


static func speak(host: Node) -> void:
	if host.others.session().is_empty():
		await host._show_pages(["The Chamber needs the server. Check your connection and try again."])
		return
	var chamber := await _call(host, "GET", "/api/chamber")
	if chamber.is_empty(): return
	var news: Array = chamber.get("training", []).map(func(t): return _progress(t))
	if not news.is_empty(): await host._show_pages(news)
	while true:
		var training: Array = chamber.get("training", [])
		var labels: Array = training.map(func(t): return "Pick up %s" % t.name)
		if training.size() < int(chamber.get("slots", 3)): labels.append("Train a Pokémon")
		labels.append_array(["Buy", "How it works", "Back"])
		var pick := await _ask(host, "What can I do for you?", labels)
		if pick < 0 or pick >= labels.size() or labels[pick] == "Back": return
		if pick < training.size(): await _collect(host, training[pick])
		elif labels[pick] == "Train a Pokémon": await _train(host, chamber)
		elif labels[pick] == "Buy": await preload("res://scripts/shop.gd").speak(host, "chamber")
		else: await _rules(host, chamber)
		chamber = await _call(host, "GET", "/api/chamber")
		if chamber.is_empty(): return


static func _progress(training: Dictionary) -> String:
	var stat: String = STATS[int(training.stat)]
	if int(training.gain) == 0: return "%s has only just started on its %s." % [training.name, stat]
	if training.get("full", false): return "%s has trained its %s as far as it can: +%d. Pick it up whenever you like!" % [training.name, stat, int(training.gain)]
	return "%s is training its %s: +%d so far." % [training.name, stat, int(training.gain)]


static func _train(host: Node, chamber: Dictionary) -> void:
	var pokemon: Array = chamber.get("pokemon", [])
	if pokemon.is_empty():
		await host._show_pages(["None of your Vault Pokémon can train right now. The Chamber trains Pokémon from Gen 3 games on, so deposit one at the PokeVault first."])
		return
	var labels: Array = pokemon.map(func(p): return "%s  Lv.%d  %d EVs" % [p.name, int(p.level), _total(p.evs)])
	labels.append("Back")
	var pick := await _ask(host, "Which Pokémon will train?", labels, true)
	if pick < 0 or pick >= pokemon.size(): return
	var chosen: Dictionary = pokemon[pick]
	labels = []
	for i in 6: labels.append("%s  %d" % [STATS[i], int(chosen.evs[i])])
	labels.append("Back")
	var stat := await _ask(host, "Which stat should %s train?" % chosen.name, labels)
	if stat < 0 or stat >= 6: return
	if await _ask(host, "Leave %s to train its %s? It gains %d every %d minutes, up to 252 in a stat and 510 in all." % [chosen.name, STATS[stat], int(chamber.points), int(chamber.every)], ["Yes", "No"]) != 0: return
	var started := await _call(host, "POST", "/api/chamber/train", {"vaultId": int(chosen.vaultId), "stat": stat, "requestId": _request()})
	if started.is_empty(): return
	await host._show_pages(["Leave it to me! %s will be hard at work. Come back whenever you like." % chosen.name])


static func _collect(host: Node, training: Dictionary) -> void:
	var back := await _call(host, "POST", "/api/chamber/%d/collect" % int(training.vaultId), {"requestId": _request()})
	if back.is_empty(): return
	if Engine.has_singleton("PokeJourneys"): Engine.get_singleton("PokeJourneys").server_changed()
	if String(back.get("name", "")).is_empty():
		await host._show_pages(["That Pokémon has left the Vault, so its training ended."])
		return
	var pages: Array = []
	if int(back.gained) > 0:
		pages.append("%s trained hard! Its %s rose by %d to %d." % [back.name, back.stat, int(back.gained), int(back.value)])
	else:
		pages.append("Here's %s back. It hadn't had time to train yet." % back.name)
	if back.get("limited", false):
		pages.append("It can't push its %s further until it gains a level on a journey." % back.stat)
	await host._show_pages(pages)


static func _rules(host: Node, chamber: Dictionary) -> void:
	await host._show_pages([
		"Leave up to %d of your Vault Pokémon here, and pick one stat for each to train." % int(chamber.get("slots", 3)),
		"Every %d minutes, it gains %d effort values in that stat, up to 252 in a stat and 510 in all. Time counts even while you're away." % [int(chamber.get("every", 10)), int(chamber.get("points", 4))],
		"While it trains it stays in your Vault, but it can't go on a journey or be traded until you pick it up.",
		"A Pokémon still at the level it was caught at can only reach 100 in a stat. Level it up on a journey to train it all the way."])


static func _total(evs) -> int:
	var total := 0
	for value in evs: total += int(value)
	return total


static func _request() -> String:
	return "chamber-%d-%d" % [Time.get_unix_time_from_system() * 1000, randi()]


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
		await host._show_pages(["The Chamber needs the server. Check your connection and try again."])
		return {}
	var request := HTTPRequest.new()
	request.timeout = 15.0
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
	await host._show_pages([String(answer.get("error", "The Chamber can't reach the server right now."))])
	return {}
