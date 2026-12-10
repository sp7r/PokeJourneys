extends RefCounted
## The raid captain: the running raid (the server's Raids.cs, through the app's HubRaids.kt), a battle against its boss on
## the hub's battle screen (scripts/battle/battle.gd, played on the server), the ball a win earns until the boss is
## caught, and after that the Raid Crystals each win earns, which raise one of the caught boss's IVs.

const STATS := ["HP", "Attack", "Defense", "Speed", "Sp. Atk", "Sp. Def"]


static func speak(host: Node) -> void:
	if not Engine.has_singleton("PokeJourneys"):
		await host._show_pages(["Raids need the PokeJourneys app and a server."])
		return
	var raid = await _status(host)
	if not raid is Dictionary: return
	var pages := ["%s! A level %d %s is out there." % [raid.name, int(raid.level), raid.species]]
	if raid.me.caught: pages.append("You caught it! Each win now earns a Raid Crystal, which raises one of its IVs.")
	elif raid.get("catch", false): pages.append("Beat it and you get a chance to catch it!")
	await host._show_pages(pages)
	while true:
		var me: Dictionary = raid.me
		var labels: Array = []
		if me.canCatch: labels.append("Throw a ball")
		if int(me.battlesLeftToday) > 0: labels.append("Battle (%d left today)" % int(me.battlesLeftToday))
		if me.caught and int(me.crystals) > 0: labels.append("Use a Raid Crystal (%d)" % int(me.crystals))
		labels.append_array(["Rewards", "Back"])
		var choice := String(labels[await _ask(host, "What would you like to do?", labels)])
		if choice == "Back": return
		if choice == "Rewards": await _rewards(host, raid)
		elif choice == "Throw a ball": await _throw(host, raid)
		elif choice.begins_with("Use a Raid Crystal"): await _crystal(host, raid)
		elif choice.begins_with("Battle"):
			await host._show_pages(["All aboard! Good luck against %s!" % raid.species])
			var crystals := int(me.crystals)
			if not await preload("res://scripts/battle/battle.gd").open_on_server(host, {"raid": str(int(raid.id))}):
				await host._show_pages(["The server can't be reached right now."])
				return
			raid = await _status(host)
			if not raid is Dictionary: return
			if raid.me.canCatch:
				if await _ask(host, "%s is worn out! Throw a ball now?" % raid.species, ["Throw it!", "Later"]) == 0: await _throw(host, raid)
			elif int(raid.me.crystals) > crystals:
				await host._show_pages(["You earned a Raid Crystal! Use it here to raise one of %s's IVs." % raid.species])
		raid = await _status(host)
		if not raid is Dictionary: return


static func _throw(host: Node, raid: Dictionary) -> void:
	var app := Engine.get_singleton("PokeJourneys")
	host.player.locked = true
	app.raid_request("catch", int(raid.id))
	var answer = JSON.parse_string(await app.raid_ready)
	host.player.locked = false
	if answer is Dictionary and answer.has("pages"): await host._show_pages(answer.pages)
	else: await host._show_pages([String(answer.get("error", "The ball couldn't be thrown.")) if answer is Dictionary else "The ball couldn't be thrown."])


static func _crystal(host: Node, raid: Dictionary) -> void:
	var boss = raid.me.get("boss")
	if not boss is Dictionary:
		await host._show_pages(["Bring the %s you caught back to your Vault first. Raid Crystals work on it there." % raid.species])
		return
	var ivs: Array = boss.ivs
	var labels: Array = []
	for i in 6: labels.append("%s  %d" % [STATS[i], int(ivs[i])])
	labels.append("Back")
	var pick := await _ask(host, "Which of %s's IVs should the crystal raise?" % raid.species, labels)
	if pick < 0 or pick >= 6: return
	if int(ivs[pick]) >= 31:
		await host._show_pages(["Its %s is already at its best." % STATS[pick]])
		return
	var app := Engine.get_singleton("PokeJourneys")
	host.player.locked = true
	app.raid_request("boost:%d" % pick, int(raid.id))
	var answer = JSON.parse_string(await app.raid_ready)
	host.player.locked = false
	if answer is Dictionary and answer.has("pages"): await host._show_pages(answer.pages)
	else: await host._show_pages([String(answer.get("error", "The crystal didn't work.")) if answer is Dictionary else "The crystal didn't work."])


static func _rewards(host: Node, raid: Dictionary) -> void:
	var pages := ["Each win against %s pays %s." % [raid.species, _reward(raid.reward)]]
	if raid.get("catch", false):
		pages.append("Until you've caught it, each win also gives you one ball to throw. If it breaks free, win again for another try.")
		pages.append("Once it's yours, each win earns a Raid Crystal instead. A crystal raises one of its IVs as high as its nature allows, usually to 31.")
	if int(raid.get("bonus", 1)) > 1: pages.append("A bonus event is running: money and BP rewards are %dx!" % int(raid.bonus))
	pages.append("You've battled it %d times and won %d." % [int(raid.me.battles), int(raid.me.wins)])
	await host._show_pages(pages)


## The running raid from the app ({ raid } or { error }); null after saying why there's none.
static func _status(host: Node):
	var app := Engine.get_singleton("PokeJourneys")
	host.player.locked = true
	app.raid_request("status", 0)
	var status = JSON.parse_string(await app.raid_ready)
	host.player.locked = false
	if not status is Dictionary or status.has("error"):
		await host._show_pages([String(status.get("error", "The raid board can't be read right now.")) if status is Dictionary else "The raid board can't be read right now."])
		return null
	if not status.get("raid") is Dictionary:
		await host._show_pages(["No raids are running right now. Check back soon!"])
		return null
	return status.raid


static func _ask(host: Node, prompt: String, labels: Array) -> int:
	host.player.locked = true
	host.message.ask(prompt, labels)
	var pick: int = await host.message.answered
	host.player.locked = false
	return clampi(pick, 0, labels.size() - 1) if pick >= 0 else labels.size() - 1


static func _reward(reward: Dictionary) -> String:
	var parts: Array = []
	if int(reward.get("money", 0)) > 0: parts.append("¥%d" % int(reward.money))
	if int(reward.get("battlePoints", 0)) > 0: parts.append("%d BP" % int(reward.battlePoints))
	var items = reward.get("items", {})
	if items is Dictionary:
		for key in items: parts.append("%d %s" % [int(items[key]), _item(String(key))])
	return ", ".join(parts) if not parts.is_empty() else "a cheer from the captain"


static func _item(key: String) -> String:
	if key.begins_with("tm:"): return "TM"
	var name := key.get_slice(":", 1)
	return " ".join(Array(name.split(" ")).map(func(w): return String(w).capitalize()))
