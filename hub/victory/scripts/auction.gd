extends RefCounted
## The Auctioneer in the Auction House: players' items for sale (the server's Auction.cs), bought and listed with the
## hub's own server session. Listing costs a fee that isn't refunded; buying pays the seller the whole price. Money
## and items change on the server, then the app brings the wallet and bag over (server_changed).

## Asking prices offered for one item, as parts of the shop's price.
const PRICES := [0.25, 0.5, 0.75, 1.0, 1.5, 2.0, 3.0, 5.0, 10.0]


static func speak(host: Node) -> void:
	if host.others.session().is_empty():
		await host._show_pages(["The Auction House needs the server. Check your connection and try again."])
		return
	var mine := await _call(host, "POST", "/api/auction/mine", {})
	if mine.is_empty(): return
	var news: Array = mine.get("news", [])
	if not news.is_empty(): await host._show_pages(news.map(func(listing): return _news(listing)))
	while true:
		var pick := await _ask(host, "Welcome to the Auction House! You have %s." % _yen(int(mine.get("money", 0))),
			["Buy", "Sell", "My listings", "Rules", "Back"])
		match pick:
			0: await _buy(host)
			1: await _sell(host)
			2: await _listings(host)
			3: await _rules(host, mine.get("rules", {}))
			_: return
		mine = await _call(host, "POST", "/api/auction/mine", {})
		if mine.is_empty(): return


static func _buy(host: Node) -> void:
	var answer := await _call(host, "GET", "/api/auction/items")
	var items: Array = answer.get("items", [])
	if items.is_empty():
		if not answer.is_empty(): await host._show_pages(["Nothing is up for auction right now. Check back soon!"])
		return
	var labels: Array = items.map(func(item): return "%s  from %s  (%d)" % [item.name, _yen(int(item.lowest)), int(item.count)])
	labels.append("Back")
	var pick := await _ask(host, "What are you looking for?", labels, true)
	if pick < 0 or pick >= items.size(): return
	var item: Dictionary = items[pick]
	var listings: Dictionary = await _call(host, "GET", "/api/auction?item=%s" % String(item.item).uri_encode())
	var open: Array = listings.get("listings", []).filter(func(listing): return not listing.get("mine", false))
	if open.is_empty():
		await host._show_pages(["Only your own %s listings are up right now." % item.name])
		return
	labels = open.map(func(listing): return "x%d  %s  ·  %s" % [int(listing.count), _yen(int(listing.price)), String(listing.seller.name)])
	labels.append("Back")
	pick = await _ask(host, "%s for sale, cheapest first. You have %s." % [item.name, _yen(int(listings.get("money", 0)))], labels, true)
	if pick < 0 or pick >= open.size(): return
	var listing: Dictionary = open[pick]
	if await _ask(host, "Buy %s x%d from %s for %s?" % [listing.name, int(listing.count), listing.seller.name, _yen(int(listing.price))], ["Yes", "No"]) != 0: return
	var bought := await _call(host, "POST", "/api/auction/%d/buy" % int(listing.id), {"requestId": _request()})
	if bought.is_empty(): return
	_changed()
	await host._show_pages(["You bought %s x%d! It's in your shared bag." % [listing.name, int(listing.count)]])


static func _sell(host: Node) -> void:
	var mine := await _call(host, "POST", "/api/auction/mine", {})
	var bag: Array = mine.get("bag", [])
	var rules: Dictionary = mine.get("rules", {})
	if bag.is_empty():
		if not mine.is_empty(): await host._show_pages(["You don't have anything I can auction. Items and TMs from your shared bag can be listed."])
		return
	var labels: Array = bag.map(func(item): return "%s  x%d" % [item.name, int(item.count)])
	labels.append("Back")
	var pick := await _ask(host, "What would you like to sell?", labels, true)
	if pick < 0 or pick >= bag.size(): return
	var item: Dictionary = bag[pick]
	var amounts: Array = []
	for n in range(1, mini(99, int(item.count)) + 1): amounts.append("x%d" % n)
	amounts.append("Back")
	var amount := await _ask(host, "%s in your bag: %d. How many?" % [item.name, int(item.count)], amounts, true)
	if amount < 0 or amount >= amounts.size() - 1: return
	var count := amount + 1
	# A price for one to suggest around: the shop's, else the cheapest listed, else the server's guide.
	var shop := int(item.get("guide", rules.get("shopPrices", {}).get(item.item, 100)))
	var basis := String(item.get("basis", "shop"))
	var max_price := int(rules.get("maxPrice", 999999))
	var totals: Array = []
	for part in PRICES:
		var total := mini(max_price, maxi(1, int(round(shop * part))) * count)
		if not totals.has(total): totals.append(total)
	labels = totals.map(func(total): return "%s  (%s each)" % [_yen(total), _yen(int(ceil(float(total) / count)))])
	labels.append("Back")
	var prompt: String = {
		"shop": "The shop sells one for %s. What's your asking price for %d?",
		"market": "The cheapest listed is %s each. Your asking price for %d?",
		"guide": "None listed now. About %s each is fair. Your price for %d?",
	}.get(basis, "Nobody's listed one yet. Your asking price for %d?")
	pick = await _ask(host, prompt % ([_yen(shop), count] if prompt.count("%") == 2 else [count]), labels, true)
	if pick < 0 or pick >= totals.size(): return
	var price: int = totals[pick]
	var fee := _fee(price, rules)
	if await _ask(host, "List %s x%d for %s? The listing fee is %s, and it isn't refunded." % [item.name, count, _yen(price), _yen(fee)], ["Yes", "No"]) != 0: return
	var listed := await _call(host, "POST", "/api/auction/list", {"item": item.item, "count": count, "price": price, "requestId": _request()})
	if listed.is_empty(): return
	_changed()
	await host._show_pages(["Listed: %s x%d. It stays up for %d days, and I'll tell you when it sells!" % [item.name, count, int(rules.get("days", 7))]])


static func _listings(host: Node) -> void:
	var mine := await _call(host, "POST", "/api/auction/mine", {})
	var open: Array = mine.get("listings", []).filter(func(listing): return listing.state == "open")
	if open.is_empty():
		if not mine.is_empty(): await host._show_pages(["You don't have anything up for auction."])
		return
	var labels: Array = open.map(func(listing): return "%s x%d  %s  ·  %s" % [listing.name, int(listing.count), _yen(int(listing.price)), _left(int(listing.get("secondsLeft", 0)))])
	labels.append("Back")
	var pick := await _ask(host, "Your listings. Pick one to take it down.", labels, true)
	if pick < 0 or pick >= open.size(): return
	var listing: Dictionary = open[pick]
	if await _ask(host, "Take down your %s x%d? It comes back to your bag, but the fee isn't refunded." % [listing.name, int(listing.count)], ["Yes", "No"]) != 0: return
	if (await _call(host, "POST", "/api/auction/%d/cancel" % int(listing.id), {"requestId": _request()})).is_empty(): return
	_changed()
	await host._show_pages(["Taken down: %s x%d is back in your bag." % [listing.name, int(listing.count)]])


static func _rules(host: Node, rules: Dictionary) -> void:
	await host._show_pages([
		"Every listing costs a fee of %d%% of your asking price, at least %s. It isn't refunded, so list what you mean to sell!" % [int(rules.get("feePercent", 5)), _yen(int(rules.get("minFee", 50)))],
		"A listing can ask up to %s, and you can have %d up at once. Each stays up for %d days." % [_yen(int(rules.get("maxPrice", 999999))), int(rules.get("maxListings", 10)), int(rules.get("days", 7))],
		"When it sells, you get the whole price. If it doesn't, your items come back to your bag."])


static func _news(listing: Dictionary) -> String:
	match String(listing.get("state", "")):
		"sold": return "Good news! Your %s x%d sold to %s for %s." % [listing.name, int(listing.count), String(listing.get("buyer", {}).get("name", "a trainer")), _yen(int(listing.price))]
		"expired": return "Your %s x%d didn't sell in time. It's back in your bag." % [listing.name, int(listing.count)]
		"removed": return "The Auction House staff took down your %s x%d. It's back in your bag." % [listing.name, int(listing.count)]
	return "Your %s x%d listing ended." % [listing.name, int(listing.count)]


static func _fee(price: int, rules: Dictionary) -> int:
	return maxi(int(rules.get("minFee", 50)), (price * int(rules.get("feePercent", 5)) + 99) / 100)


static func _left(seconds: int) -> String:
	var days := ceili(seconds / 86400.0)
	var hours := ceili(seconds / 3600.0)
	if seconds > 86400: return "%d days left" % days
	if seconds > 3600: return "%d hours left" % hours
	return "ending soon"


static func _yen(amount: int) -> String:
	var digits := str(absi(amount))
	var grouped := ""
	while digits.length() > 3:
		grouped = "," + digits.right(3) + grouped
		digits = digits.left(digits.length() - 3)
	return "¥" + digits + grouped


static func _request() -> String:
	return "auction-%d-%d" % [Time.get_unix_time_from_system() * 1000, randi()]


## The app brings the server's wallet and bag over (and redraws the trainer card).
static func _changed() -> void:
	if Engine.has_singleton("PokeJourneys"): Engine.get_singleton("PokeJourneys").server_changed()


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
		await host._show_pages(["The Auction House needs the server. Check your connection and try again."])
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
	await host._show_pages([String(answer.get("error", "The Auction House can't be reached right now."))])
	return {}
