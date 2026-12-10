# PokeJourneys server

The game server for PokeJourneys Online. One codebase: anyone can run it for themselves and their friends, and the
official server is this same code with its own private settings, keys and database.

This first version holds the records the server decides (players, wallet and bag, Rating and Experience, Battle
Points, Vault Pokémon, trades and battles) and the admin console to view and change them. Players sign in with
Discord. When selected in the app, this server holds the wallet and Vault records; the phone keeps a working copy.

## Run it on your PC

```
dotnet run --project server/journeys-server -- --data "%LOCALAPPDATA%\PokeJourneysServer"
```

- It listens on `http://127.0.0.1:5280` only (this PC). `--urls http://0.0.0.0:5280` opens it to the network.
- The data folder holds `journeys.db` (SQLite) and `admin-key.txt`. The key is made on first start and printed once;
  the admin console asks for it. Delete the file to make a new key.
- `--seed-demo` adds a few test players (named `Test ...`) so the console has something to show. Run it on a fresh
  data folder only.
- Open `http://127.0.0.1:5280/admin/` for the admin console.
- `--admin-local-only` answers the admin console and admin API only for direct connections from the same machine
  (for example through an SSH tunnel); requests through a proxy, which carry `X-Forwarded-For`, `X-Real-IP` or
  `Forwarded`, get a 404. The Oracle service uses it; see SELF_HOSTING.md for deploying and managing from your PC.

## App releases

In the admin console's **Releases** page, upload the signed PokeJourneys APK, its version (for example `1.6.0`),
Android version code and release notes. The APK must be a ZIP starting with `PK`, under 200 MiB. Each version is
unique and its positive 32-bit version code must exceed every earlier upload, including unpublished releases.
Uploads start unpublished; choose **Publish** to offer one to players. Uploading and publishing each require a
reason and write an audit row. Files stay in `<data>/releases/<version>.apk`; back up this folder separately from
the database. The database stores their size and SHA-256, which the app verifies before installing.

To roll back an offer, choose **Unpublish** on the newest release and give a reason. The previous published
release becomes latest immediately. Installed apps are not downgraded: only versions newer than the installed
version are offered. Re-publish a release to make it available again.

Share `<server>/download` for a first install: this public HTML page shows the latest version, notes and APK
link without sign-in or external assets, and a privacy note: what the server keeps about a player (Discord account
number and name, never a Discord password or token; money, bag, Vault Pokémon, Battle Points and Experience, trades,
battles, raids, purchases, blocks and reports; chat for 7 days), that the app sends a crash log (app version, phone
model, Android version, error) to the server at the next start, and that games, ROMs and saves stay on the phone
(`Releases.cs`, `Privacy`). Change it there if a server keeps more. Builds with an official server check that server for updates regardless
of the selected game server; builds without an official URL do not check for updates. GitHub is not queried.

**Updates are required.** The app sends its version code as `X-App-Version` on every call. When a release is
published, an app older than it (or one that sends no version) gets `426` "Update PokeJourneys to version X to keep
playing." from the game API, the Discord sign-in included, so it can't sign in or play online until it updates.
`/api/app/*`, `/api/status`, `/api/crash` and `/api/live` (the hub opens it only after `/api/me` passed) stay
open. The app checks for a newer release each time the hub connects and opens its update screen, which has no
LATER. Publishing takes effect at once; unpublishing also lifts the requirement. Bots are never refused.
Whatever is published, an app older than version code 25 (1.7.2, `Releases.OldestApp`) gets the same `426`: it would
draw battles between players from a seed this server no longer sends. So publish 1.7.2 or newer when deploying this
server, or those players have nothing to update to.

| Method and path | Does |
| --- | --- |
| `GET /api/app/latest` | Newest published release by version code: `{ version, versionCode, notes, size, sha256, url }`, where `url` is `/api/app/download/<version>`; JSON 404 if none. |
| `GET /api/app/download/{version}` | Published APK, with Android APK content type and `PokeJourneys-<version>.apk` filename; 404 for unknown or unpublished versions. |
| `GET /api/admin/releases` | All releases, newest version code first, including unpublished ones. Requires the admin key. |
| `POST /api/admin/releases` | Multipart fields `apk` (file), `version`, `versionCode`, `notes`, `reason`; returns `{ auditId, before, after }`. Only this endpoint accepts the larger request body. |
| `PUT /api/admin/releases/{id}` | JSON `{ published: true/false, reason }`; returns `{ auditId, before, after }`. |

## Records

| Table | Holds |
| --- | --- |
| players | id, discord_id (nullable), name, created, last_seen, money, wallet_imported (0/1, default 0), battle_points (0-9,999, see "Battle Points"), experience (shared Experience), status (`ok`, `flagged`, `muted`, `banned`), status_reason, notes |
| ratings | player_id, playlist (`random_singles`, `random_doubles`, `open_singles`, `open_doubles`), rating 1-50, highest_rating |
| bag | player_id, item (name), count |
| vault | id, player_id, species, nickname, level, shiny, ot_name, origin_game, fingerprint, legal (bool), hub_origin (text, nullable), data (base64 PKM, nullable), removed (bool), added |
| trades | id, at, from_player, to_player, summary |
| battles | id, at, playlist, player_a, player_b, winner (nullable), rated (bool), summary, battle_points (what the winner earned) |
| chat | id, at, from_player (nullable = Server), to_player (nullable = global), text, notice (bool), deleted (bool, default false), tone (nullable; `shiny` or `legendary` for the server's announcement of a mystery Poké Ball's rare Pokémon) |
| events | id, kind (`raid` or `event`), name, species (nullable; a raid's boss, a sighting's Pokémon), starts, ends, enabled, details (JSON text, see Raids and events below) |
| chamber | the Vault Pokémon training in the Hyperbolic Time Chamber: vault_id, player_id, stat (0-5), started (see "Hyperbolic Time Chamber") |
| raid_entries, raid_battles, event_claims | each player's part in a raid (battles, wins, damage, today's battles, claimed = caught the boss, catch_ready = a ball a win earned, crystals = unused Raid Crystals, boss = the caught boss's Vault fingerprint), each raid battle started, and who claimed each featured sighting |
| shop | item, label (nullable), price, stock (nullable = unlimited), enabled, max_owned (nullable = unlimited) |
| releases | id, version (unique), version_code, notes, size (bytes), sha256, published (0/1), created |
| audit | id, at, admin, action, target, before (JSON), after (JSON), reason, rolled_back (bool) |

Times are UTC ISO 8601 strings. Every admin change writes one audit row in the same transaction as the change.
Existing databases are migrated on start. Missing shop products are inserted from `TrainerEconomy.Catalog()` with
their shared label, price and carry limit. Existing rows keep all admin edits. Deleting a catalog row removes it
until the next start; disable it to keep it off the shop. Once (setting `shop-catalog`), a server from before the TM
tiers moves its rotating TMs still at the old ¥3,000 to their tier's price, and a server from before Battle Points
sets the prizes' rows to their Battle Point prices (their yen prices would otherwise be read as Battle Points). Once
(setting `bag-names`), bag rows, auction listings and shop rows under an older game's spelling of a renamed item
(`mart:twistedspoon`, Gen 2's `mart:berry`) join the newest spelling (`mart:twisted spoon`, `mart:oran berry`); bag
rows add up to at most 999 with ledger rows of source `renamed item merged`.

## Admin API

All under `/api/admin`, JSON in and out except the multipart release upload, header `X-Admin-Key: <key>` required (401 without it). Changes take a
`reason` field (required, shown in the audit log). Errors are `{ "error": "message" }` with status 400 or 404.

| Method and path | Does |
| --- | --- |
| `GET /overview` | `{ players, online24h, flagged, banned, vaultPokemon, activeEvents: [event], recentAudit: [audit] (10) }` |
| `GET /players?q=&status=&limit=50&offset=0` | `{ total, players: [player summary] }`; q matches name or discord id. Summary: id, name, discordId, status, money, experience, bestRating, bestPlaylist, lastSeen |
| `GET /players/{id}` | the player row (including `walletImported`) plus `ratings: [...]`, `bag: [...]`, `vault: [...]` (removed ones included, marked), `trades: [...]` and `battles: [...]` (last 50 each), `ledger: [...]` (last 100, including `source`), `audit: [...]` (entries targeting this player, last 50) |
| `PATCH /players/{id}` | any of `{ name, money, battlePoints, experience, notes }` + reason; battlePoints 0-9,999 |
| `POST /players/{id}/status` | `{ status, reason }` (ok, flagged, muted, banned) |
| `PUT /players/{id}/ratings/{playlist}` | `{ rating, highestRating?, reason }` (highest defaults to max of old highest and rating) |
| `PUT /players/{id}/bag/{item}` | `{ count, reason }`; 0 deletes the row |
| `POST /players/{id}/vault/{vaultId}/remove` and `/restore` | `{ reason }` |
| `GET /events` / `POST /events` / `PUT /events/{id}` / `DELETE /events/{id}` | events; body fields as in the table, plus reason (DELETE takes `?reason=`) |
| `GET /auction?state=open\|all` / `POST /auction/{id}/remove { reason }` | Auction House listings (the last 500); removing an open one returns its items to the seller and writes an audit row. The console's **Auction House** page lists them, each price per item against the shop's (or, for what the shop doesn't sell, the starting price in `MarketGuide.cs`), with a Remove button. |
| `GET /shop` / `PUT /shop/{item}` / `DELETE /shop/{item}` | shop rows (GET adds `counter`, `rotation`, `thisWeek` and `currency` (`bp` for the prize counter's Battle Point prices, else `yen`), which the console's **Shop** page shows under each item); PUT takes `{ price, stock?, enabled, label?, maxOwned?, reason }`. Omitted label and maxOwned keep their existing values; null clears them. |
| `GET /audit?target=&limit=100&offset=0` | `{ total, entries: [audit] }` |
| `GET /announcements` / `PUT /announcements` | `{ lines }`: what players see after the welcome on the island (up to 5 lines of 200 characters); PUT takes `{ lines, reason }`, audited as `announcements.put`. On the console Overview. |
| `GET /chat?player=&limit=100` | Recent global and direct messages, newest first, as `[chat]` with an extra `deleted` boolean. Optional player ID filters messages sent or received by that player; limit is 1-1000. Includes deleted messages for moderation. |
| `DELETE /chat/{id}?reason=...` | Marks the message deleted, broadcasts `chat_deleted` to everyone connected, and records `chat.delete` in the audit log. Returns `{ auditId, before, after }`. |
| `GET /chat/words` | `{ words }`: the words added to the chat filter (see "Chat filter"). |
| `PUT /chat/words` | `{ words, reason }`: replaces them (up to 500, each 2-40 letters as the filter reads them, so `Ph.U.k` is saved as `phuk`), and records `chat.words` in the audit log. |
| `POST /chat/notice` | `{ text, reason }`: stores a global Server notice and broadcasts it to everyone connected; text uses the same 1-200 character rules as chat. Audited as `chat.notice`; returns `{ auditId, before, after, message: chat }`. |
| `POST /audit/{id}/rollback` | `{ reason }`: restores the `before` state of that change, writes its own audit row, marks the entry rolled back. Refused if already rolled back. |

JSON field names are camelCase versions of the column names.

## Game API (what the app uses)

All under `/api`, JSON in and out. Signed-in calls take `Authorization: Bearer <session token>`; 401 without a valid
session, 403 `{ "error": ... }` for a banned player (and signing in deletes nothing else). Errors as in the Admin API.

**Sign-in.** The app already holds a Discord access token (scope `identify`). It sends that token to this server once;
the server asks Discord who it belongs to (`GET https://discord.com/api/users/@me`, base URL set by
`--discord-api`, for tests) and keeps no Discord token. Each server signs players in by itself: the app never sends a
Discord token to a server the player didn't choose (see the app's server picker, later).

| Method and path | Does |
| --- | --- |
| `POST /auth/discord` `{ accessToken }` | Checks the token with Discord; creates the player on first sign-in (name = Discord global name or username), updates name and last_seen after. Returns `{ sessionToken, expires, player }`. Session tokens are 32 random bytes (hex); only their SHA-256 is stored (`sessions`: token_hash, player_id, created, expires, last_used), valid 30 days. |
| `POST /auth/dev` `{ name }` | Only with `--dev-signin` and only from a loopback address: signs in a local test player by name, for testing without Discord. |
| `POST /auth/signout` | Deletes this session. |
| `GET /me` | The player (id, name, status, money, battlePoints, experience, imported), ratings, bag, and Vault Pokémon that are `stored` or `withdrawing` (without `data`). |
| `GET /shop` | What's for sale now: enabled shop rows, a rotating one only in its week (see "Shops" below), including label and maxOwned, at today's price. Not the Battle Dome's prizes. |
| `POST /shop/buy` `{ item, count, requestId }` | One transaction: item enabled, not a Battle Dome prize (400), and in stock this week (409 "That isn't in stock this week." otherwise), count 1-999, stock enough (null = unlimited), money enough, resulting count within maxOwned; takes money, lowers stock, adds to bag, writes a ledger row; a Poké Mart ball adds one Premier Ball for every ten (a `buy` row with source `premier ball gift`). Returns `{ money, count, wallet }`. Exceeding maxOwned returns 400 "You already have as many of that item as you can carry." |
| `GET /auction/items` / `GET /auction?item=&offset=` | The Auction House ("Auction House" below): what's for sale, one row per item with its cheapest price for one, and the rules; or one item's open listings, cheapest for one first, 20 at a time. |
| `POST /auction/mine` | This player's open listings and those ended in the last 7 days, the bag's items that can be listed (each with `guide`, a price for one to suggest asking prices around, and `basis`: `shop`, `market` for the cheapest listed, `guide` for `MarketGuide.cs`, or `none`), and `news`: listings ended since the last call (then counted as seen). |
| `POST /auction/list { item, count, price, requestId }` / `POST /auction/{id}/buy { requestId }` / `POST /auction/{id}/cancel { requestId }` | Lists items for sale (paying the fee), buys a listing, or takes one down. Each returns `{ listing, wallet }` (listing also `fee`). |
| `POST /shop/sell` `{ item, count, requestId }` | Sells a `mart:` product the Poké Mart sells (or one an admin added; 400 "The Poké Mart doesn't buy that." for another counter's), count 1-999, owned enough. Adds `(price / 2) * count` with integer division and writes a `sell` ledger row. Returns `{ money, count, wallet }`; 400 "Your wallet is full." if money would exceed 9,999,999. |
| `GET /wallet` | `{ money, battlePoints, items: { key: count }, imported }`, with only positive item counts. |
| `GET /prizes` / `POST /prizes/buy` `{ item, count, requestId }` | The Battle Dome's prize counter ("Battle Points" below): `{ battlePoints, prizes: [{ item, name, price, owned, limit, stock }] }`; a trade of Battle Points for 1-99 of a prize into the bag, `{ battlePoints, count, wallet }`. |
| `POST /wallet/report` `{ source, money, items, requestId }` | Reports signed money and item changes from the phone; source is `import` or a journey id (including `hub`), at most 64 characters. Item keys an older game spells differently count as the newest spelling (`Wallet.Canonical`, the table in `JourneyBag.cs`), here and wherever a call takes an item, so an older app can't make a second entry for one item. Returns the wallet. See wallet sync below. |
| `POST /bag/take` `{ item, count, journey, requestId }` | Moves items out of the shared bag into a journey (the app writes them into the save); ledger row. |
| `GET /status` | No sign-in needed: `{ online, players, announcements }` for the title screen (players connected to the live connection) and the island's welcome. |
| `GET /events` | `{ events: [{ id, type, name, species, ends, multiplier, percent, shiny, text, claimed }], sale, bonus }`: the running events of kind `event`, the shop discount in percent and the money/Experience multiplier. |
| `POST /events/{id}/sighting` | The featured sighting's reward, once per player (the phone checks the follower). |
| `GET /raids` | `{ raid }`: the running raid (id, name, species, ends, level, hpMultiplier, catch, shiny, catchChance), this player's `me { battles, wins, battlesLeftToday, canCatch, caught, crystals, boss { vaultId, ivs } }` (boss while the caught one is in the Vault; ivs HP, Attack, Defense, Speed, Sp. Atk, Sp. Def), the win `reward` (money, items, battlePoints) and `bonus`, or null. |
| `GET /teams` | The chosen teams a player can battle with ("Chosen teams" below): `{ rentals: [{ id, name, style, species }], vault: [{ id, species, nickname, level, shiny, problem }] }`, problem saying why a Vault Pokémon can't battle (null when it can). |
| `POST /raids/{id}/battle` | Starts a raid battle on the server within today's limit: `{ battle, lines, steps, state, raid }` ("Battles the server referees"). A win pays the reward and earns a ball (before the boss is caught) or a Raid Crystal (after). |
| `POST /raids/{id}/catch` `{ requestId }` | Throws the ball a win earned: `{ caught, species, raid }`. Caught (catchChance percent), the boss goes into the player's Vault; missed, the ball is gone and another win earns the next. 409 before a win or once caught. |
| `POST /raids/{id}/boost` `{ stat, requestId }` | Spends a Raid Crystal on one IV of the caught boss (stat 0-5: HP, Attack, Defense, Speed, Sp. Atk, Sp. Def): `{ stat, value, ivs, raid }`. 409 without a crystal, when the boss isn't in the Vault, or when that IV can't go higher; 400 when it's already 31. |
| `POST /vault/deposit` `{ data, journey, requestId }` | `data` is the Pokémon's PKHeX entity bytes in base64 (any generation). The server reads it with PKHeX, refuses it if it fails `Journeys.Core.Legality.Check` (400 with the issue), computes its fingerprint, and refuses it if a Vault row with that fingerprint is `stored` or `withdrawing` (409 "This Pokémon is already in the Vault"). Otherwise stores it (`state` = `stored`) with species, nickname, level, shiny, OT, origin game from the data. Returns the Vault row. |
| `GET /vault/{id}` | The signed-in player's own stored Vault row, including data. Returns 404 for other owners, removed rows, or any state other than stored. |
| `POST /vault/{id}/withdraw` `{ journey, requestId }` | `stored` -> `withdrawing`; returns the row with `data`. The app writes it into the save, then confirms. 409 while it trains in the Hyperbolic Time Chamber. |
| `GET /chamber` / `POST /chamber/train` `{ vaultId, stat, requestId }` / `POST /chamber/{vaultId}/collect` `{ requestId }` | The Hyperbolic Time Chamber (below): what's training and which Vault Pokémon can start; start one; pick one up. |
| `GET /tutor` / `GET /tutor/{vaultId}` / `POST /tutor/teach` `{ vaultId, kind, move, slot, requestId }` | The Move Tutor ("Move Tutor" below): the Vault Pokémon and prices; one Pokémon's moves and what it can remember (`reminder`) or be tutored (`tutor`); teach one, paid from the wallet. |
| `GET /mystery` / `POST /mystery/gift` `{ requestId }` / `POST /mystery/buy` `{ requestId }` | The Mystery Gift Tent's mystery Poké Ball ("Shops" below): `{ price, perDay, today, gift, money }` (gift: today's free one is waiting); collect the free one, or buy one: `{ name, level, shiny, vaultId, money, today, gift }`. |
| `POST /vault/{id}/withdraw/confirm` and `/withdraw/cancel` | `withdrawing` -> `withdrawn` (gone from the Vault) or back to `stored`. |

- `requestId` (client-made, up to 64 chars) makes a change safe to retry: the same player and requestId return the
  first result without doing it again (`requests` table: player_id, request_id, response, at).
- **Fingerprint:** SHA-256 of the values a Pokémon keeps across games and evolution: PID (DVs for Gen 1-2),
  trainer ID and secret ID, OT name and gender, and met date when the game has one. A Pokémon withdrawn and later
  deposited again matches its earlier `withdrawn` row and is allowed. The same Pokémon deposited twice from a
  restored save is refused.
- **Ledger** (`ledger`: id, at, player_id, kind (`buy`, `sell`, `take`, `admin`, `import`, `journey`, `raid`, `auction`,
  `battle`), item, count, money_change, money_after, request_id, source (nullable), bp_change, bp_after): every money, bag
  or Battle Point change from the game API. Admin edits of money, Battle Points or bag also write a ledger row of kind
  `admin`.
- Admin side: `vault` gets `state` (`stored`, `withdrawing`, `withdrawn`; the old `removed` flag stays as the admin's
  remove) and `legality_issue`; `GET /api/admin/players/{id}` adds `ledger` (last 100) and `sessions` (count and last
  used); banning a player deletes their sessions. The admin console shows walletImported, ledger sources and the Vault state.

## Wallet sync and bridge commands

Wallet keys are `mart:<JourneyBag.Key(name)>`, `tm:<move id>` and `costume:<id>`. The existing item normalizer
preserves spaces, for example `mart:poke ball`; use the catalog's exact key. TMs cost 3,000, ordinary items and TMs
have carry limit 999, and costumes have limit 1. Money is separate, from 0 to 9,999,999.

The first `POST /api/wallet/report` uses source `import` and the phone's money and items as changes from zero.
It sets walletImported once; another import returns 409 "This wallet was already brought to this server."
Other sources require import first, or return 409 "Bring your wallet to this server first." Reports accept up to
500 item keys, clamp money to 0..9,999,999 and counts to 0..999 (costumes 0..1), and delete zero counts. They write
one ledger row for money and one per changed key, recording actual changes after clamping, source and requestId.
Retries with the same requestId return the original answer, even after later wallet changes.

A report adding more than 200,000 money or more than 99 of one key, or an import bringing more than 999,999 money,
changes an `ok` player to `flagged`, with reason `Large wallet report from <source>` and an audit row by `server`.
The wallet change still applies; other statuses are kept.

The `journeys` bridge (also built for Android) supports:

```
journeys economy export
journeys economy import <file>
journeys vault list --json
journeys vault data <id>
journeys vault import <file> [--from <game>]
journeys vault drop <id>
```

Economy export prints one JSON line `{ "ready": true, "money": 0, "items": {} }`; ready is false until seeded,
with money 0 and only any existing TMs and costumes. Import accepts this shape or the server wallet shape,
replaces money, mart items, TMs and costumes, preserves save-read baselines, rejects unknown keys and prints `ok`.
Vault list prints `[{ "id", "species", "summary", "fromGame", "depositedUtc" }]`; data prints the stored bytes as
base64. Vault import reads a file containing base64 entity bytes, checks it, stores a new entry without touching a
save, and prints the entry as JSON. The default fromGame is the entity's origin version. Drop removes the entry
and its file and prints `ok`. Set `JOURNEYS_DATA` to select the bridge's working folder.

## Backups

On start and every 24 hours the server copies the database with SQLite's online backup into `<data>/backups/`
(`journeys-YYYYMMDD-HHMMSS.db`), keeping the newest 14. `POST /api/admin/backup` makes one now; `GET /api/admin/overview`
adds `lastBackup`. Restoring is stopping the server and copying a backup over `journeys.db`.

Those backups are on the server's own disk. `deploy/backup.ps1` keeps copies on a PC as well, using the VM and key
`deploy.ps1` remembered: it has the server make a fresh backup, copies it into
`%LOCALAPPDATA%\PokeJourneysDeploy\backups\database` (checked against its SHA-256; the newest 30 are kept, `-Keep`
changes that), and copies every release APK not there yet into `releases`. `-Destination` picks another folder;
`-Schedule [-At 04:00]` also adds a daily Windows scheduled task, "PokeJourneys server backup". The VM side is
`deploy/backup-remote.sh`, copied over and removed each run. The script's first lines say how to restore.

## Live connection (hub presence)

`GET /api/live` as a WebSocket, with the same `Authorization: Bearer <session token>` as the game API (Godot's
`WebSocketPeer` takes it in `handshake_headers`). One connection per player: a second one replaces the first.
Every 15 seconds the server checks the session again and closes the connection of a banned, signed-out or expired
player. Messages are JSON text, at most 4 KB, up to 20 a second (extra ones are dropped, except chat always gets
an error when throttled). Presence is kept in memory only; chat is stored in SQLite.

Rooms are named like the hub's: `island` for Victory Island and the interior's `room` from `layout.json`
(`pokemart`, `battlestadium`...); away from the hub use `journey-<id>` or `raid`. Positions are tiles (0-4095).

| Client sends | Does |
| --- | --- |
| `{ type: "move", room, x, y, facing }` | Where the player stands (`facing`: up, down, left, right). Changing room answers `room` and tells the new room `joined`. |
| `{ type: "profile", look, follower, card }` | What others see: each a JSON object or null, 2 KB in all. `look` is the creator look (a look with only `gender` and `seed` is drawn as a random look from the seed); `follower` `{ species, shiny }`; `card` the trainer card's story progress (`journeys: [{ id, name, badges, pokedex, hours, champion }]`, `current`, `story`). Send it on connecting and when it changes. |
| `{ type: "status", status }` | A short visible state, up to 48 characters: `""`, `afk`, `shopping`, `talking:<name>`, `away:<journey>`. |
| `{ type: "ping" }` | Answers `pong`. |
| `{ type: "request", to, kind, text? }` | To a player in the same room. `kind`: `friend`, `trade`, `battle` (answered within a minute) or `message` (`text`, 1-100 characters; refused for a muted player). At most 5 waiting per player and one per player and kind. Answers `sent`. |
| `{ type: "answer", id, accept }` | Accepts or declines a request sent to you. An accepted friend request is saved for both players. |
| `{ type: "queue", playlist }` / `{ type: "unqueue" }` / `{ type: "matchmaking" }` | Matchmaking: searches for a battle (`playlist`: `casual`), stops searching, or asks for the numbers. Each answers `matchmaking`. |
| `{ type: "chat", channel: "global", text }` | Sends global chat to everyone connected, in every room, including the sender. |
| `{ type: "chat", to: playerId, text }` | Stores a private message for one player, online or offline. Sends it to the sender and to the receiver if connected. |

| Server sends | Means |
| --- | --- |
| `{ type: "room", room, you, players: [player] }` | Everyone already in the room you entered. |
| `{ type: "joined", player }` / `{ type: "profile", player }` | Someone entered your room / changed their profile. |
| `{ type: "moved", player: { id, x, y, facing } }` | Someone moved. Dropped for a connection that can't keep up. |
| `{ type: "status", id, status }` / `{ type: "left", id }` | Someone's status changed / they left the room. |
| `{ type: "request", id, kind, text, from: { id, name } }` | Someone asks you (or says `text`). |
| `{ type: "answer", id, kind, accept, from }` / `{ type: "sent", id, kind, to }` | The answer to your request / your request was delivered. |
| `{ type: "friends", ids }` | Your friends, on connecting and when one is added. |
| `{ type: "matchmaking", searching, playlist, waited, players: { searching, battling }, reason, expired }` | Whether you're searching (and for how many seconds), and how many players are searching and in a battle between players. `reason` says why a search was refused or ended; `expired` is true after ten minutes without an opponent. Sent again to everyone searching when the numbers change. |
| `{ type: "chat", id, channel, from: { id, name }, to: { id, name } \| null, text, at, notice, tone }` | A chat message: channel is `global` or `direct`, id is a 64-bit integer, and at is UTC ISO 8601. A global message has to = null. Server notices have channel = `global`, notice = true and from = `{ id: 0, name: "Server" }`; ordinary messages have notice = false. tone is `shiny` or `legendary` for the server's announcement that a trainer got one from a mystery Poké Ball (the hub draws it in orange or purple), else null. |
| `{ type: "chat_history", messages: [chat] }` | Immediately after `friends` on connecting: the last 50 global messages plus the last 50 direct messages you sent or received, combined oldest first. Deleted messages are excluded. |
| `{ type: "chat_deleted", id }` | An admin deleted a message; remove it from the chat display. Sent to everyone connected. |
| `{ type: "error", error }` | The message was refused. |

A full `player` is `{ id, name, x, y, facing, status, look, follower, card, stats }`. `stats` comes from the server's
records (`experience`, `battlePoints`, `bestRating`, `bestPlaylist`), so a trainer card can't claim a Rating it
doesn't have; `look`, `follower` and `card` are what the player's phone reports. `GET /api/friends` lists the
signed-in player's friends (`id`, `name`, `since`, `online`); friends are kept in the `friends` table. An accepted
trade request opens a trade (`Trades.cs`): the server sends both players `trade_open { trade, with, vault }` (their own
stored Vault entries), they send `trade_offer { trade, vault }` (one of their own stored entries, or null),
`trade_confirm { trade }` and `trade_cancel { trade }`, and get `trade_update { trade, mine, theirs, confirmed }`. A new
offer clears both confirmations. When both confirm, one transaction checks both entries are still stored and theirs,
swaps their owners, writes a `trades` row and a `vault.trade` audit row, and sends `trade_done { trade, gave, got }`;
otherwise `trade_closed { trade, reason }` (cancel, leaving, another trade, or ten minutes). Bots decline trades.

An accepted battle request starts a battle (`Battles.cs`): the server sends both players `battle_start { battle,
format, seed, side, players, refereed }` (Random Singles; the seed only when the server can't referee). The server plays the battle itself and passes
the choices on over HTTP: `POST /api/battles/{id}/choice { turn, choice, check }`, `GET /api/battles/{id}/view?after=n`
(the server's view for this player) or `GET /api/battles/{id}/events?after=n` (the choices, for a phone running its own
copy of a relayed battle from the seed; both 25-second long polls), `POST /api/battles/{id}/result { winner, check }` and `POST
/api/battles/{id}/forfeit`. The server's own result is kept in the `battles` table (casual, not rated); see
"Battles the server referees". Without the battle service it only relays, and keeps a result when both phones report
the same winner and log hash. A side that hasn't chosen for three minutes while the other has loses. Bots decline battles.

Matchmaking (`Matchmaking.cs`) finds the opponent without a request: a player searching for a playlist is paired with
the player who has waited longest for it, anywhere on the island, never one with a block between them, and the
battle starts as an accepted request's does. Only `casual` (Random Singles, not rated) is open. A player in an
unfinished battle can't search; searching ends on a match, on `unqueue`, when the connection drops, when a battle
starts some other way, and after ten minutes. The queue is kept in memory. The admin console's overview shows
**Searching for a battle** and **In a battle** (`GET /api/admin/live` `matchmaking`). `GET /api/admin/live` lists who is
online, by room, and the admin console shows it under **Online now** on the overview.

Chat text is trimmed and must contain 1-200 characters with no control characters. Each player can send at most
one chat message per second, across global and direct messages and across reconnects; extras receive `error`.
A muted player receives `{ type: "error", error: "You can't chat right now." }`, including when muted while
already connected. Messages older than seven days are deleted on start and on the next new message each hour.

### Chat filter (ChatFilter.cs)

Global and private chat and message requests pass through the filter before they're stored or sent: each word
holding common swearing, a slur, a sexual word or "kill yourself" becomes asterisks, one for each character, so the
sender's hub still knows its own message. It reads through capitals, accents, look-alike digits, symbols and Cyrillic
letters (`sh1t`, `$hit`), stretched letters (`fuuuck`), marks between letters (`f.u.c.k`, invisible characters) and
letters spaced out one by one (`f u c k`). Words that are inside ordinary ones (ass, dick, cum, rape...) are masked only
on their own, so class, Cofagrigus, document and therapist are untouched; mild words (damn, hell, crap) are left alone.
The console's **Chat** page adds words players get around it with, kept in the `settings` table as `chat-words`: one
of 4 letters or more is masked inside other words too, a shorter one only on its own (or with an s). Server notices
and announcements aren't filtered. `node tools/battle/test/server-chat-filter.mjs <url> <admin-key.txt>` checks it
and message reports on a test server.
The console's **Chat** page posts notices, filters recent messages by player ID, and deletes messages with an
audit reason. Deleted messages never appear in connection history.

### Blocking and reports (Safety.cs)

- `{ type: "block", player }` / `{ type: "unblock", player }`: answered with `{ type: "blocks", ids }`, the players
  this one has blocked (also sent on connecting). Two players with a block either way don't see each other's chat
  or history, and can't send each other private messages or requests. They still see each other on the island.
- `{ type: "report", player, reason, message? }`: saves a report with the reported player's last 20 messages and
  answers `{ type: "reported", player }`. `message` is the id of one of their chat messages the reporter saw (global,
  or sent to them; anything else answers "That message is gone."), from touching it in the hub's chat: it's kept
  with the report (the `reports.message` column, `{ id, at, channel, text }`) even after chat is pruned. At most 10
  reports an hour per player.

The console's **Reports** page lists open (or closed) reports with the reported message (and a button to delete it)
and what the reported player said. Mute or ban from the player's page, add words the filter missed on the **Chat**
page, then close the report with an audit reason.

### Crash logs

`POST /api/crash { version, device, android, trace }` (signed in) stores a crash log from the app: Kotlin crashes,
and native crashes and freezes from Android's exit records, sent at the next start. At most 10 an hour per player;
the newest 1000 are kept. The console's **Crashes** page lists them.

## Bot players (test servers only)

A server started with `--dev-signin` can run bot players: fake trainers named `Bot 01`, `Bot 02`... that sign in
through the development sign-in and use the game API and the live connection like the app and hub do. Each bot is
the same trainer every time (from its name): a personality, a look seed, a follower Pokémon and a trainer card with
its own journeys, badges, Pokédex and hours.

- **Shoppers** walk from shop to shop, go in, stand at the counter as `shopping` and buy or sell, and now and then
  sail off on a journey too.
- **Travellers** walk to the pier, talk to the Journey captain (or the Raid captain), go `away:<journey>` for a few
  minutes while their journey reports prize money and spending, then come back at the pier.
- **Idlers** walk somewhere and stand `afk` for one to five minutes, turning now and then.
- **Wanderers** walk around the island and stop by the other islanders.
- Any bot out shopping goes to the **Auction House** about 3 times in 10. There it buys up to a few listings priced at
  or under what it thinks they're worth (80% to 125% of the starting price in `MarketGuide.cs`), then lists one or
  two things it found, asking up to 35% over the starting price or just under a cheaper listing (never under 85% of
  it), with at most three listings up. Bots trade only what the shop doesn't sell. A new bot brings ¥20,000 to
  ¥100,000 and a few found items; its journeys report -¥500 to ¥4,000 each time and, about 3 times in 10, an item
  found there. So the Auction House fills with bot listings, fair ones sell, and dear ones wait or run out.
- Now and then a bot sends someone within sight (12 tiles across, 8 up or down) a friend request or a quick
  message, mostly other bots and sometimes a real player, or reads `/me` or `/events`. Bots answer requests after a
  few seconds: about 7 in 10 friend requests are accepted, trade and battle requests are always declined (bots have
  no Vault and can't battle yet), and messages sometimes get a reply.
- Each bot posts a friendly global chat line every three to six minutes, with a staggered first message. Direct
  chat gets a reply after two to six seconds about half the time, even across rooms. Existing nearby requests
  and answers continue as before.

The places (doors, interiors, clerks, captains) come from the repository's `hub/victory/data/layout.json`. Its
`botHangouts` (the hub ignores it) says where bots gather: `spawn` and `docks` are areas `[x0, y0, x1, y1]` where
AFK bots stand, spread out so their name tags don't overlap, and `lineup` is the boardwalk line (`from`, `to`,
`spacing`, `facing`): a show-off walks onto the tile behind a free place, steps forward and faces out, so its
follower stands behind it. Bot 01, 02... take turns at being a spawn idler, shopper, show-off, traveller or dock
idler (three in ten stand around the spawn).
`--hub-walk <walk.json>` adds the walkable tiles from a hub build so bots follow real paths around buildings and
water (the file is made when the hub is built and isn't in the repository); without it they walk straight lines.
Use a separate data folder so real data stays clean:

```
dotnet run --project server/journeys-server -c Release -- --data "%LOCALAPPDATA%\PokeJourneysServer-bots" --urls http://127.0.0.1:5281 --dev-signin --bots 20 --hub-walk "C:\Builds\PokeJourneys\app\generated\hubBuildAssets\hub-build\tools\hub\build\island\walk.json"
```

On a public server use `--bot-signin` in place of `--dev-signin`: the sign-in without Discord then takes only bot
names ("Bot 01" to "Bot 100") and only from the server's own machine, never through the HTTPS proxy (Caddy also
answers `/api/auth/dev` with a 404). `--hub-layout <layout.json>` gives the places when the server doesn't run from
the repository. `deploy.ps1` copies both hub files to the VM, and the service starts 30 bots this way.

`--bots N` (0-100) starts N bots when the server starts. The admin console's **Bot players** page turns them on
and off, sets how many (removing bots signs them out), and shows calls, refusals and latency per endpoint and the
recent bot activity; **Online now** on the overview shows where each one is and what they're doing. Bot players
show in **Players** like any other player, with their ledger. The API is `GET /api/admin/bots` and
`PUT /api/admin/bots { enabled, count }`. Without `--dev-signin` the page says the bots are off for this server.
A bot the server signs out (for example a ban) stops; turn bots off and on to start it again.

The on/off switch and count are saved, so they survive a restart; once the console has set them, `--bots` is ignored.

### Editing bots (BotSetup.cs)

The **Bot players** page lists each bot with an **Edit** button: name (up to 20 characters), personality, boy or
girl look, follower (National Pokédex number, shiny or not), whether it talks in global chat, and its trainer card
(which journeys, the current one, badges, Pokédex, hours, Champion). Saving restarts a running bot with its changes;
**Reset** puts it back to the defaults its number gives it. **What bots say** sets the replies bots send players and
the lines they say in global chat. Money and items are edited on the bot's player page as for anyone.

A bot is its number, not its name: it signs in as `Bot 01`... with the name to show, and the server keeps it as the
player `discord_id = bot:1`... (the first time, it takes over the player it was before, found by its old name). The
look seed also stays with the number, so a renamed bot looks the same.

API: `PUT /api/admin/bots/{n}` { name, personality, gender, species, shiny, chat, journeys: [{ id, badges, pokedex,
hours, champion }] } (the first journey is the current one), `DELETE /api/admin/bots/{n}`, and
`PUT /api/admin/bots/chat` { replies, global } (1 to 30 lines each). Saved in the `settings` table as `bots`,
`bot:<n>` and `bot-chat`.

## Shops

The catalog is `TrainerEconomy.cs` in `src/Journeys.Core`, shared by the app (offline) and the server, from the shop
inventory plan. Each item belongs to one counter: the **Poké Mart** (`mart`: Poké Balls, potions, status cures, Repels,
X items...), the **Hyperbolic Time Chamber** (`chamber`: vitamins, feathers, EV-lowering berries, Power items, Macho
Brace), the **Daycare** (`daycare`: Everstone, Destiny Knot, incenses), the **Mystery Gift Tent** (`tent`), the **TM & HM
Shop** (`tm`) and the decorations counter (`costumes`). The Tent always sells Ethers, Elixirs and Max Revive; the rest of
its stock rotates every Monday at 00:00 UTC: from each of 12 groups (Poké Balls, medicine, three kinds of berries, held
items, evolution stones, evolution items, type boosters, Gems, Plates, training items) it stocks 3 items when the group
has 12 or more, else 2. The TM & HM Shop sells most TMs at ¥3,000 and rotates the stronger ones the same way, 3 a week
from each tier (strong ¥28,000, useful ¥19,000). The best competitive items, PP Up, PP Max and the 12 strongest TMs are
the Battle Dome's prizes (`prizes`, "Battle Points" below), not for sale for money. The week's picks come
from a hash of the week and the item, so every app and server agrees without asking (`TrainerEconomy.Rotation`). Only
the Poké Mart buys items back (half price, only what it sells), and ten Poké Mart balls come with a Premier Ball. The
Tent's Harlequin also gives every player one free mystery Poké Ball a day (UTC), handed over when they talk to him, to
bring players back each day, and sells more (`Mystery.cs`): ¥10,000, at most 5 a day, each a random Gen 1-5
Pokémon rolled for that player (`RaidPokemon.Mystery`: a legal wild or fixed encounter of the handheld games, Gen 3
first, at its own level, shiny at the games' odds; one in 100 is a legendary met the way its games allow, the rest
never are). A shiny or legendary one is announced in global chat ("Ana got the legendary Latios from a mystery Poké
Ball!", a server notice with tone `shiny` or `legendary`) once the ball is saved, for everyone to answer
(`node tools/battle/test/server-announcements.mjs <url> <journeys.db>` opens 600 balls and checks them). Each goes
straight into the Vault, with a ledger `buy` row
of source `mystery poke ball: <species>` (`mystery gift: <species>` and no money for the free one) (`node tools/battle/test/server-mystery.mjs <url> <journeys.db>`).
`node tools/battle/test/server-shop.mjs <url> <journeys.db> <admin-key.txt>` checks it on a test server.

## Hyperbolic Time Chamber

The Chamber trainer in the Shrine (`Chamber.cs`, the training rule in `src/Journeys.Core/Training.cs`) trains Vault
Pokémon: a player leaves up to 3 of them, each on one stat, and every 10 minutes of real time it earns 4 effort values
there, up to 252 in a stat and 510 in all, as the games allow (a full stat takes 10.5 hours). They're applied when
the player picks it up, as far as stays legal: a Pokémon still at the level it was met at stops at 100 in a stat in
Gen 3-4 (the games only allow vitamins then), and the trainer says to level it on a journey first. Gen 1-2 Pokémon
don't train (their stat experience fails PKHeX's legality check). The trained Pokémon goes into the Vault in place of
the old one (the old row `withdrawn`), so the phone swaps its copy at its next Vault sync. While it trains it stays in
the Vault, but it can't be withdrawn, traded or raised with a Raid Crystal. Server-made Vault Pokémon (raid catches,
crystals, the Chamber) are stored decrypted (`Vault.Data`): encrypted, a Gen 5 record reads back as a Gen 4 one.
`node tools/battle/test/server-chamber.mjs <url> <journeys.db> <journeys.dll>` checks it on a test server (it makes
its Pokémon with the save bridge).

## Move Tutor

The Move Tutor in the PhotoShop (`MoveTutors.cs`, the move lists in `src/Journeys.Core/MoveTutor.cs`) teaches Vault
Pokémon: the move reminder (¥1,000 a move) offers the level-up moves it has passed, and the move tutor (¥5,000) the move
tutors' moves of the games it has been in (the punches in FireRed, Draco Meteor in Platinum...), both from PKHeX's
record of what it could legally learn. A move is offered only if the Pokémon stays legal with it. It goes in the first
empty slot, else in place of a move the player picks, with full PP and no PP Ups on that slot. The taught Pokémon
replaces the old one in the Vault (the old row `withdrawn`); the price is a ledger `buy` row with source
`move reminder: <move>` or `move tutor: <move>`. A Pokémon training in the Chamber can't be taught.
`node tools/battle/test/server-tutor.mjs <url> <journeys.db> <journeys.dll>` checks it on a test server.

## Battle Points

Battle Points (`BattlePoints.cs`) are the Battle Dome's prize currency. Only battles the server referees give them,
and nothing buys, sells or trades them, so the prizes are earned by battling; the prizes themselves can be sold at the
Auction House like anything else in the bag, so battlers supply them and other players buy from battlers.

- A Dome win (within the 30 rewarded wins an hour) gives 1 BP, or 2 with a chosen team.
- A Stadium win through matchmaking gives 3 BP, for at most 10 wins a day (UTC) and only the day's first win against
  the same trainer; a battle request between friends gives none.
- A raid win gives the raid's `reward.battlePoints` (3 when left out).
- A running bonus event multiplies them, as it does money and Experience. A player holds at most 9,999.

Each change is a ledger row with `bp_change` and `bp_after` (kind `battle` with source `dome:<battle>` or
`stadium:<battle>`, `raid`, `buy` with source `prize counter`, or `admin`). The Battle Dome's prize clerk sells the
catalog's `prizes` counter for Battle Points: Choice Band, Choice Specs, Choice Scarf and Eviolite (48 BP), Life Orb
(32), Muscle Band, Wise Glasses, Rocky Helmet and Scope Lens (24), Focus Sash, Toxic Orb, Flame Orb and the 12
strongest TMs (16), Iron Ball and PP Max (12), and PP Up (4). Their shop rows hold the Battle Point prices, which the
console's **Shop** page can change; sales don't apply. `node tools/battle/test/server-prizes.mjs <url> <journeys.db>
<admin-key.txt>` checks the counter on a test server; `server-dome.mjs`, `server-pvp.mjs` and `server-raid.mjs` check
the Battle Points each battle gives.

## Auction House

Players list items from their shared bag for other players to buy (`Auction.cs`, the island's Auctioneer). Listing
charges a fee of 5% of the asking price, at least ¥50, which is never refunded, so spamming listings costs money; a
listing asks ¥1 to ¥999,999 for the whole lot, a player has at most 10 open at once, and each lasts 7 days (the
constants at the top of `Auction.cs`). The items leave the seller's bag while listed. A purchase pays the seller the
whole price (up to the ¥9,999,999 wallet limit). A listing that's taken down, runs out of time or is removed by an
admin returns its items to the seller (as many as fit under the 999 limit). Anything in the shared bag can be listed
(`mart:` and `tm:` keys, named from the games' own item lists), not costumes. The Auctioneer suggests asking prices
around the shop's price, else the cheapest one listed, else the starting price in `MarketGuide.cs`: ballparks for
about 150 items journeys bring back (held items, evolution items, vitamins, berries, Poké Balls, valuables, the best
TMs), which the bots also trade around. They're starting points; players' listings set the real prices. Ledger kind `auction` with source `auction:<id> fee|list|buy|sale|return`. `node
tools/battle/test/server-auction.mjs <url> <journeys.db> <admin-key.txt>` checks it on a test server.

## Raids and events

Raids and events are scheduled on the console's **Events and raids** page, which has plain fields for each kind.

- **Raid** (Raids.cs): Species is the boss. `details` is `{ level, hpMultiplier, battlesPerDay, reward: { money, items, battlePoints }, catch, shiny, catchChance }` (battlePoints 3, hpMultiplier 3 and catchChance 35 when left out). Each player battles the boss alone on the server (the Battle Dome's engine run by the server: a Random Battle team against one boss of that species at `level` with `hpMultiplier` times its HP, so one trainer has to be able to beat it), up to `battlesPerDay` times a day (UTC). Every win pays `reward`. With `catch`, until a player has caught the boss each win also earns one ball, which catches it `catchChance` percent of the time; a miss means winning again for another try. The boss caught goes straight into their Vault (`RaidPokemon.Create`, a legal Gen 3-5 encounter from the handheld games, preferring ones whose IVs can be raised; the console refuses a boss that can't be caught at that level). After that each win earns a Raid Crystal, which raises one IV of that boss as high as its nature allows, usually to 31, and the others only as little as a legal Pokémon needs (`RaidPokemon.Boost`: in Gen 3 and 4 IVs and PID come from the same random numbers, so it finds a new legal PID with the same nature, gender, ability and shininess and keeps everything else). The raised boss replaces the old one in the Vault (the old row is `withdrawn`), so the phone swaps its copy at its next Vault sync; a crystal works only while the boss is in the Vault. Raids saved before this read `solo` as the reward and `grand.catch`/`grand.shiny`; the shared health and grand rewards are gone. Items are wallet keys (`mart:ultra ball`); the console takes item names such as `Ultra Ball x2`. Rewards are ledger kind `raid`.
- **Event** (Events.cs): `details.type` is `announcement { text }` (shown on arrival with the console's announcements), `bonus { multiplier }` (raid money, Battle Dome Experience and Battle Points, 2-10x), `sale { percent }` (every shop price, 1-90% off) or `sighting { shiny, reward: { money, items } }` (the courtyard spotter asks for the event's species and pays once per player).

## Battles the server referees

The server plays battles itself (`ServerBattles.cs`), so a modified app can't fake a win or a raid's damage, see the
other side's team, predict luck from the seed or retry until it wins. It runs the Dome's own engine (`tools/battle`,
bundled by `node tools/battle/qjs/build.mjs`) in one Node process and keeps every battle in `server_battles` with its
seed, setup and choices. A phone sends only its choices and draws what comes back (the hub's `scenes/battle.tscn`).

### Chosen teams

Besides Random Battles, a player can bring a chosen team (`BattleTeams.cs`): one of the rental teams
(`tools/battle/rentals.mjs`, competitive builds: rain, sun, sand, hail, Trick Room, hyper offense, balance and
stall) or one to six of their own Vault Pokémon. These battles are Open Singles at level 50 (`gen7opensingles50`:
Ubers rules, no team preview, each Pokémon checked at its own level and then battling at 50). The phone only names
the team, `{ rental: id }` or `{ vault: [ids] }`. The server builds Vault sets from its own copy of the Vault
(stored, not removed, PKHeX's legality check, the Gen 7 projection the app's Dome uses), the battle service checks
the team, and the team goes into the battle's setup, so replays still match. `POST /api/dome/start { team }`
battles the Dome trainer, who brings a rental team; matchmaking's `open` playlist (`{ type: "queue", playlist:
"open", team }`) pairs two players who each brought one (`battle_start` format `open_singles`). The rental teams
have no Mega Stones or Z-Crystals, since the hub's battle screen has no Mega or Z-Move buttons yet.
`tools/battle/test/server-teams.mjs <url>` checks it all on a test server (it makes legal test Pokémon with the
save bridge).

Against the computer (Battle Dome and raids):

- `POST /api/dome/start { format? }`: a Random Battle (`gen7randombattle`, `gen7randomdoubles` or
  `gen6randomtriples`; teams come from the server's seed). The server picks the computer's skill (`normal`).
  Answers `{ battle, lines, steps, state }`: this player's own protocol channel, the same lines as screen steps, and
  the state the menus are built from.
- `POST /api/raids/{id}/battle` (`Raids.cs`): a battle against the raid's boss, played by the computer's `hard`
  skill. Answers the same plus `damage` (0-100, the boss's HP taken).
- `POST /api/dome/{id}/choice { choice, sequence }`: one choice (`move 1`, `switch 3`...), checked by the
  simulator. Answers the same, with `result { outcome, experience, battlePoints, reason, details }` once the battle ends (a raid's
  `details`: `{ dealt, rewarded { money, items, battlePoints, crystal }, canCatch, raid }`).
- `POST /api/dome/{id}/forfeit`, and `GET /api/dome/{id}` for the current state or, once finished, its record.

A player has one such battle at a time: starting another ends the old one (`abandoned`). A Dome win gives one
Experience (`players.experience`) and Battle Points ("Battle Points" above), times a running bonus event's multiplier,
for at most 30 wins an hour. The
phone's trainer card shows this total (the app reads `GET /api/me` on connecting and after each battle). A raid battle's damage is the server's own
measure, kept however the battle ends; a win pays the raid's reward and its ball or Raid Crystal.
A battle with no choice for ten minutes is lost (`timeout`).

Between players (`Battles.cs`): when a battle request is accepted, the server starts the battle and tells both phones
in `battle_start` (`refereed: true`). Every choice (`POST /api/battles/{id}/choice`) is played by the server first, and
one it refuses is never passed on; the server's result is the one kept, and what the phones report changes nothing.
The hub's battle screen draws the server's view, `GET /api/battles/{id}/view?after=n` (a long poll: this player's new
`{ lines, steps, state }` and the end). `battle_start` has no seed then, so nothing on a phone can work out the other
side's team. Without the battle service, battles between players are only relayed, as before: the seed is sent and
the Battle Dome's WebView page runs its own copy from it and `/events`.

A battle interrupted by a restart of the server or of the battle process ends `void`. `node
tools/battle/test/replay-check.mjs <journeys.db> [battle id]` replays recorded battles of every kind and checks their
results; `test/server-dome.mjs`, `test/server-pvp.mjs` and `test/server-raid.mjs` (which adds a test raid to the
database it's given) play battles through a server started with `--dev-signin` and try what a modified app might;
`test/server-matchmaking.mjs` checks matchmaking; `test/pvp-partner.mjs` is the other player for trying the hub's
screen in a battle between players (`--queue`: it searches through matchmaking instead).

The service is found at `battle/battle-service.js` beside the server, then at
`app/build/generated/battleService/battle-service.js` in the repository it runs from; `--battle-service=<file>`
names another and `--battle-node=<node>` the Node to run it (default `node` on the PATH). Without it the battles
against the computer answer 503. `deploy/deploy.ps1` bundles it into the build and `deploy/rebuild.sh` installs Node
(Ubuntu's `nodejs`) and the bundle on the VM. One battle takes about 1 ms of CPU a turn and under 1 MB.

## Not yet

Discord sign-in for admins (the admin key stands in), ranked battles (Ratings), Mega Evolution and Z-Moves on the
hub's battle screen, Double and Triple Battles between players, and battles for bots.
