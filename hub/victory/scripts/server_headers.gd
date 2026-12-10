extends RefCounted
## The headers for a call to the game server: the session's token and, in the app, its version (X-App-Version). Once a
## release is published the server refuses a call without a version as an app too old to keep playing ("Update
## PokeJourneys to version ... to keep playing").

static func of(token: String, json := true) -> PackedStringArray:
	var headers := PackedStringArray()
	if not token.is_empty(): headers.append("Authorization: Bearer " + token)
	if json: headers.append("Content-Type: application/json")
	if Engine.has_singleton("PokeJourneys"):
		headers.append("X-App-Version: %d" % int(Engine.get_singleton("PokeJourneys").app_version()))
	return headers
