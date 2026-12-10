extends RefCounted
## The Harlequin in the Mystery Gift Tent: the Tent's counter (shop.gd, its stock changes every Monday) and the mystery
## Poké Ball (the server's Mystery.cs, with the hub's own server session), a random non-legendary Pokémon straight into
## the Vault: one free every day, handed over when the player talks to him, more for money. The app brings the Vault
## and wallet over (server_changed).


static func speak(host: Node) -> void:
	# Today's free mystery Poké Ball, if it's still waiting (quietly skipped without the server).
	if not host.others.session().is_empty():
		var tent := await _call(host, "GET", "/api/mystery", null, true)
		if tent.get("gift", false):
			await host._show_pages(["Ah, a visitor! Every day I keep one mystery Poké Ball for each trainer who drops by.", "Here, today's is on the house!"])
			var got := await _call(host, "POST", "/api/mystery/gift", {"requestId": _request()})
			if not got.is_empty(): await _reveal(host, got, "Come back tomorrow for another!")
	while true:
		var pick := await _ask(host, "What catches your eye?", ["Buy", "Mystery Poké Ball", "Back"])
		match pick:
			0: await preload("res://scripts/shop.gd").speak(host, "tent")
			1: await _mystery(host)
			_: return


static func _mystery(host: Node) -> void:
	if host.others.session().is_empty():
		await host._show_pages(["The mystery Poké Balls come from the server. Check your connection and try again."])
		return
	var tent := await _call(host, "GET", "/api/mystery")
	if tent.is_empty(): return
	var price := int(tent.price)
	var left := int(tent.perDay) - int(tent.today)
	if left <= 0:
		await host._show_pages(["You've had your %d mystery Poké Balls for today. Come back tomorrow!" % int(tent.perDay)])
		return
	await host._show_pages(["Each of my mystery Poké Balls holds a Pokémon. Which one? Even I don't know!",
		"It goes straight to your PokeVault. Now and then a shiny... and once in a long while, a legendary!"])
	if await _ask(host, "A mystery Poké Ball for %s? You have %s, and %d left today." % [_yen(price), _yen(int(tent.get("money", 0))), left], ["Yes", "No"]) != 0: return
	var got := await _call(host, "POST", "/api/mystery/buy", {"requestId": _request()})
	if not got.is_empty(): await _reveal(host, got)


## What came out of a mystery Poké Ball, then [after].
static func _reveal(host: Node, got: Dictionary, after := "") -> void:
	if Engine.has_singleton("PokeJourneys"): Engine.get_singleton("PokeJourneys").server_changed()
	var pages := ["Let's see what's inside...", "Out came a level %d %s!" % [int(got.level), got.name]]
	if got.get("legendary", false): pages.append("A legendary Pokémon! I've only heard stories of that happening!")
	if got.get("shiny", false): pages.append("And look at that sparkle... it's shiny!")
	if got.get("legendary", false) or got.get("shiny", false): pages.append("Everyone on the island will hear about this!")
	pages.append("It's waiting for you in the PokeVault." + ("" if after.is_empty() else " " + after))
	await host._show_pages(pages)


static func _yen(amount: int) -> String:
	var digits := str(absi(amount))
	var grouped := ""
	while digits.length() > 3:
		grouped = "," + digits.right(3) + grouped
		digits = digits.left(digits.length() - 3)
	return "¥" + digits + grouped


static func _request() -> String:
	return "mystery-%d-%d" % [Time.get_unix_time_from_system() * 1000, randi()]


static func _ask(host: Node, prompt: String, labels: Array) -> int:
	host.player.locked = true
	host.message.ask(prompt, labels)
	var choice: int = await host.message.answered
	host.player.locked = false
	return choice


## One call to the server with the hub's session: its JSON answer, or {} after saying what went wrong ([quiet]: without
## saying anything).
static func _call(host: Node, method: String, path: String, body = null, quiet := false) -> Dictionary:
	var session: Array = host.others.session()
	if session.is_empty():
		if not quiet: await host._show_pages(["The mystery Poké Balls come from the server. Check your connection and try again."])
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
	if not quiet: await host._show_pages([String(answer.get("error", "The Tent can't reach the server right now."))])
	return {}
