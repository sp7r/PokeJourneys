extends RefCounted
## The battle desks. At the Battle Dome, a battle against the computer. At the Battle Stadium, matchmaking for battles
## between players (the server's Matchmaking.cs, through others.gd): how many trainers are battling and searching,
## and joining or leaving the queue. A match starts the battle wherever the player is on the island.

const MODES := {
	"ranked": "Ranked PvP",
	"ranked_random_singles": "Ranked Random Singles",
	"ranked_random_doubles": "Ranked Random Doubles",
	"ranked_open_singles": "Ranked Open Singles",
	"ranked_open_doubles": "Ranked Open Doubles",
	"casual": "Casual PvP",
	"casual_open": "Casual Open Singles",
	"practice": "Single Battles",
	"practice_doubles": "Double Battles",
	"practice_triples": "Triple Battles",
}
## The desk's battles that matchmaking has open, and the server's playlist for each.
## open brings a chosen team (teams.gd).
const PLAYLISTS := {"casual": "casual", "casual_open": "open"}


static func speak(host: Node, _account_dir: String, modes: Array) -> void:
	if modes.size() == 1 and String(modes[0]).begins_with("practice"):
		await _dome(host, String(modes[0]))
	else:
		await _stadium(host, modes)


## Single Battles are played on the server (its Experience) and drawn here; Doubles and Triples, which the battle
## screen can't draw yet, are practice on the app's Battle Dome page.
static func _dome(host: Node, mode: String) -> void:
	var plugin = Engine.get_singleton("PokeJourneys") if Engine.has_singleton("PokeJourneys") else null
	if mode == "practice":
		# A Random Battle, or a rental or Vault team at level 50 (teams.gd) against the Dome's own rental teams.
		var team := await preload("res://scripts/teams.gd").pick(host, true)
		if team.is_empty(): return
		if not await preload("res://scripts/battle/battle.gd").open_on_server(host, {} if team.has("random") else {"team": team}):
			await host._show_pages(["Battle Dome battles need the server. Check your connection and try again."])
	elif plugin != null:
		plugin.open_bot_battle(mode)
	else:
		await host._show_pages(["Double and Triple Battles are available in the Android app."])


static func _stadium(host: Node, modes: Array) -> void:
	var others = host.others
	if not others.ask_matchmaking() or not await _answer(host):
		await host._show_pages(["Matchmaking needs the server. Check your connection and try again."])
		return
	var state: Dictionary = others.matchmaking
	if state.get("searching", false):
		await host._show_pages([_numbers(state), "You're already searching for a battle. Press CANCEL at the top of the screen to stop."])
		return
	await host._show_pages([_numbers(state)])
	var labels := modes.map(func(mode): return MODES[mode])
	labels.append("Back")
	var choice := await _ask(host, "Which battle would you like to search for?", labels)
	if choice < 0 or choice >= modes.size(): return
	var mode: String = modes[choice]
	if not PLAYLISTS.has(mode):
		await host._show_pages(["%s isn't open yet. Casual PvP (Random Singles) and Casual Open Singles (bring a rental or Vault team) are, without Ratings." % MODES[mode]])
		return
	var team := {}
	if PLAYLISTS[mode] == "open":
		team = await preload("res://scripts/teams.gd").pick(host)
		if team.is_empty(): return
	if not others.queue(PLAYLISTS[mode], team) or not await _answer(host):
		await host._show_pages(["Matchmaking needs the server. Check your connection and try again."])
		return
	state = others.matchmaking
	if state.get("searching", false):
		await host._show_pages(["You're searching for a %s battle!" % MODES[mode],
			"Explore the island while you wait: your battle starts as soon as an opponent is found. Press CANCEL at the top of the screen to stop."])
	elif state.get("reason") is String and not String(state.reason).is_empty():
		await host._show_pages([state.reason])
	# Otherwise an opponent was already waiting, and the battle screen opens by itself.


## "Right now 3 trainers are battling and 1 trainer is searching for a battle."
static func _numbers(state: Dictionary) -> String:
	var players: Dictionary = state.get("players", {})
	return "Right now %s battling and %s searching for a battle." % [_trainers(int(players.get("battling", 0))), _trainers(int(players.get("searching", 0)))]


static func _trainers(count: int) -> String:
	return "1 trainer is" if count == 1 else "%d trainers are" % count


## Waits up to five seconds for the server's matchmaking answer (others.gd matchmaking_changed).
static func _answer(host: Node) -> bool:
	var got := [false]
	var mark := func(): got[0] = true
	host.others.matchmaking_changed.connect(mark, CONNECT_ONE_SHOT)
	var until := Time.get_ticks_msec() + 5000
	host.player.locked = true
	while not got[0] and Time.get_ticks_msec() < until: await host.get_tree().process_frame
	host.player.locked = false
	if host.others.matchmaking_changed.is_connected(mark): host.others.matchmaking_changed.disconnect(mark)
	return got[0]


static func _ask(host: Node, prompt: String, labels: Array) -> int:
	host.player.locked = true
	host.message.ask(prompt, labels)
	var choice: int = await host.message.answered
	host.player.locked = false
	return choice
