extends RefCounted
## Choosing a team for a battle with a chosen team (the server's BattleTeams.cs: Open Singles, every Pokémon at level
## 50): a rental team, built like a competitive team (rain, sun, sand...), or up to six of the player's own Vault
## Pokémon. pick() answers the server's team, {"rental": id} or {"vault": [ids]}, {"random": true} when a Random Battle
## is offered and picked, or {} when the player backs out.

static func pick(host: Node, offer_random := false) -> Dictionary:
	var labels: Array = ["Random team"] if offer_random else []
	labels.append_array(["Rental team", "My Vault team", "Back"])
	var choice := await _ask(host, "Which team will you battle with?", labels)
	if choice < 0 or choice >= labels.size(): return {}
	match String(labels[choice]):
		"Random team": return {"random": true}
		"Rental team": return await _rental(host)
		"My Vault team": return await _vault(host)
	return {}


static func _rental(host: Node) -> Dictionary:
	var teams := await _teams(host)
	var rentals: Array = teams.get("rentals", [])
	if rentals.is_empty(): return {}
	var labels: Array = rentals.map(func(rental): return String(rental.name))
	labels.append("Back")
	var cursor := 0
	while true:
		var pick := await _ask(host, "Which rental team? Every Pokémon battles at level 50.", labels, true, cursor)
		if pick < 0 or pick >= rentals.size(): return {}
		cursor = pick
		var rental: Dictionary = rentals[pick]
		await host._show_pages([String(rental.style), "%s: %s." % [rental.name, ", ".join(rental.species)]])
		if await _ask(host, "Battle with the %s?" % rental.name, ["Yes", "No"]) == 0: return {"rental": rental.id}
	return {}


static func _vault(host: Node) -> Dictionary:
	var teams := await _teams(host)
	if teams.is_empty(): return {}
	var vault: Array = teams.get("vault", [])
	var ready: Array = vault.filter(func(mon): return mon.get("problem") == null)
	if ready.is_empty():
		await host._show_pages(["None of your Vault Pokémon can battle yet." if not vault.is_empty() else "Your Vault is empty.",
			"Deposit Pokémon from your journeys at the PokéVault, or battle with a rental team."])
		return {}
	if ready.size() < vault.size():
		await host._show_pages(["%d of your Vault Pokémon can't battle here: eggs, and Pokémon from journeys after Gen 7." % (vault.size() - ready.size())])
	var chosen: Array = []
	var cursor := 1
	while true:
		var labels: Array = ["Done (%d/6)" % chosen.size()]
		for mon in ready:
			var at := chosen.find(mon.id)
			labels.append("%s  %s  Lv%d" % [str(at + 1) if at >= 0 else "-", _name(mon), int(mon.level)])
		labels.append("Back")
		var pick := await _ask(host, "Pick up to six, in battle order. They battle at level 50.", labels, true, cursor)
		if pick < 0 or pick > ready.size(): return {}
		if pick == 0:
			if not chosen.is_empty(): return {"vault": chosen}
			await host._show_pages(["Pick at least one Pokémon."])
			continue
		cursor = pick
		# Whole numbers: JSON gives Godot every number as a float, and the server takes ids only as integers.
		var id := int(ready[pick - 1].id)
		if chosen.has(id): chosen.erase(id)
		elif chosen.size() < 6: chosen.append(id)
		else: await host._show_pages(["Your team is full. Pick a Pokémon again to take it off."])
	return {}


## Its nickname, or its species when the nickname is the species or can't be drawn (letters outside Latin ones).
static func _name(mon: Dictionary) -> String:
	var nickname := String(mon.get("nickname", ""))
	var species := String(mon.get("species", "")).capitalize()
	var latin := not nickname.is_empty()
	for i in nickname.length(): if nickname.unicode_at(i) > 0x24F: latin = false
	return nickname if latin and nickname.to_lower() != species.to_lower() else species


static func _ask(host: Node, prompt: String, labels: Array, scroll := false, initial := 0) -> int:
	host.player.locked = true
	host.message.ask(prompt, labels, initial, scroll)
	var choice: int = await host.message.answered
	host.player.locked = false
	return choice


## The rental teams and the Vault's battlers (GET /api/teams), or {} after saying what went wrong.
static func _teams(host: Node) -> Dictionary:
	var session: Array = host.others.session()
	if session.is_empty():
		await host._show_pages(["Team battles need the server. Check your connection and try again."])
		return {}
	var request := HTTPRequest.new()
	request.timeout = 20.0
	host.add_child(request)
	host.player.locked = true
	request.request(String(session[0]) + "/api/teams", preload("res://scripts/server_headers.gd").of(String(session[1]), false))
	var result: Array = await request.request_completed
	host.player.locked = false
	request.queue_free()
	var parsed = JSON.parse_string((result[3] as PackedByteArray).get_string_from_utf8())
	if result[1] == 200 and parsed is Dictionary: return parsed
	await host._show_pages([String(parsed.get("error", "")) if parsed is Dictionary and parsed.has("error") else "The teams can't be read right now."])
	return {}
