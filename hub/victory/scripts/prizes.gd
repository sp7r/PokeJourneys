extends RefCounted
## The Battle Dome's prize counter: prizes for Battle Points (the server's BattlePoints.cs), with the hub's own server
## session. Battle Points come only from battles on the server (Dome and Stadium wins, raids) and can't be bought or
## traded; the prizes go into the shared bag, and the app brings the bag over (server_changed).


static func speak(host: Node) -> void:
	if host.others.session().is_empty():
		await host._show_pages(["The prize counter needs the server. Check your connection and try again."])
		return
	while true:
		var counter := await _call(host, "GET", "/api/prizes")
		if counter.is_empty(): return
		var prizes: Array = counter.get("prizes", [])
		var points := int(counter.get("battlePoints", 0))
		var labels: Array = prizes.map(func(prize): return "%s  %d BP" % [prize.name, int(prize.price)])
		labels.append_array(["About BP", "Back"])
		var pick := await _ask(host, "You have %d BP. Which prize would you like?" % points, labels, true)
		if pick == prizes.size():
			await _about(host)
			continue
		if pick < 0 or pick >= prizes.size(): return
		await _trade(host, prizes[pick], points)


static func _trade(host: Node, prize: Dictionary, points: int) -> void:
	var price := maxi(1, int(prize.price))
	var most := mini(99, points / price)
	if prize.get("limit") != null: most = mini(most, int(prize.limit) - int(prize.get("owned", 0)))
	if prize.get("stock") != null: most = mini(most, int(prize.stock))
	if most < 1:
		var why := "You already have as many as you can carry." if prize.get("limit") != null and int(prize.get("owned", 0)) >= int(prize.limit) \
			else "That one's out of stock." if prize.get("stock") != null and int(prize.stock) < 1 \
			else "%s costs %d BP, and you have %d. Win more battles and come back!" % [prize.name, price, points]
		await host._show_pages([why])
		return
	var count := 1
	if most > 1:
		var amounts: Array = []
		for n in range(1, most + 1): amounts.append("x%d  %d BP" % [n, n * price])
		amounts.append("Back")
		var amount := await _ask(host, "%s for %d BP each. How many?" % [prize.name, price], amounts, true)
		if amount < 0 or amount >= most: return
		count = amount + 1
	if await _ask(host, "Trade %d BP for %s x%d?" % [count * price, prize.name, count], ["Yes", "No"]) != 0: return
	var bought := await _call(host, "POST", "/api/prizes/buy", {"item": prize.item, "count": count, "requestId": _request()})
	if bought.is_empty(): return
	if Engine.has_singleton("PokeJourneys"): Engine.get_singleton("PokeJourneys").server_changed()
	await host._show_pages(["Here you go: %s x%d! It's in your shared bag. You have %d BP left." % [prize.name, count, int(bought.get("battlePoints", 0))]])


static func _about(host: Node) -> void:
	await host._show_pages([
		"Battle Points come from winning battles on the server: 1 BP for each Battle Dome win, 2 with a team you chose.",
		"A Stadium win through matchmaking earns 3 BP, for up to 10 wins a day, counting one win a day against each trainer.",
		"Raids give BP too, for each win against the boss.",
		"BP can't be bought or traded, but the prizes can. Sell spares at the Auction House!"])


static func _request() -> String:
	return "prize-%d-%d" % [Time.get_unix_time_from_system() * 1000, randi()]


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
		await host._show_pages(["The prize counter needs the server. Check your connection and try again."])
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
	await host._show_pages([String(answer.get("error", "The prize counter can't reach the server right now."))])
	return {}
