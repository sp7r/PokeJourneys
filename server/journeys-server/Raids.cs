using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;
using PKHeX.Core;
using static Journeys.Server.AdminApi;
using static Journeys.Server.GameApi;
using Row = System.Collections.Generic.Dictionary<string, object?>;

namespace Journeys.Server;

/// <summary>
/// Raids: an enabled event of kind "raid" between its start and end times. Each player battles the boss alone (the
/// Battle Dome's engine, a powered-up boss against their team, played by the computer's hard skill), as often as the
/// raid's daily limit allows. Every win pays the raid's reward (money, items, Battle Points). Until a player has caught
/// the boss, a win also gives one try at catching it (catchChance percent); a failed try means winning again for
/// another. The boss caught goes straight into the player's Vault (RaidPokemon.Create, a legal Gen 3-5 encounter).
/// After that, each win gives a Raid Crystal instead, and a crystal raises one of that boss's IVs as high as its
/// nature allows, usually to 31 (RaidPokemon.Boost); the raised boss replaces the old one in the Vault. Bonus events
/// multiply the money and Battle Points. The server runs every raid battle itself (ServerBattles.cs, kind raid), so a
/// phone can't claim a win it didn't have.
///
/// details (the admin console's raid form): { level, hpMultiplier, battlesPerDay, reward: { money, items: { key: count },
/// battlePoints }, catch, shiny, catchChance }. Raids saved before this read solo as the reward and grand.catch and
/// grand.shiny; their shared health and grand rewards are gone.
///
/// GET /api/raids the running raid (or null) with this player's part; POST /api/raids/{id}/battle starts a battle and
/// answers as /api/dome/start does ({ battle, lines, steps, state }, plus damage); the phone plays it with
/// /api/dome/{battle}/choice and /forfeit, and the last answer's result.details is { dealt, rewarded, canCatch, raid }.
/// POST /api/raids/{id}/catch { requestId } throws the ball a win earned; POST /api/raids/{id}/boost { stat, requestId }
/// spends a Raid Crystal on stat (0 HP, 1 Attack, 2 Defense, 3 Speed, 4 Sp. Atk, 5 Sp. Def).
/// </summary>
static class Raids
{
    internal sealed record Reward(long Money, Dictionary<string, long> Items, long BattlePoints);
    internal sealed record Setup(int Level, int HpMultiplier, int BattlesPerDay, Reward Reward, bool Catch, bool Shiny, int CatchChance);
    private const int MaxCrystals = 99;

    internal static Setup Read(string details)
    {
        using var document = JsonDocument.Parse(details);
        var d = document.RootElement;
        int Int(JsonElement e, string name, int fallback, int min, int max) =>
            e.ValueKind == JsonValueKind.Object && e.TryGetProperty(name, out var v) && v.TryGetInt32(out var n) ? Math.Clamp(n, min, max) : fallback;
        Reward Prize(string name, long points)
        {
            if (d.ValueKind != JsonValueKind.Object || !d.TryGetProperty(name, out var p) || p.ValueKind != JsonValueKind.Object) return new(0, [], points);
            var items = new Dictionary<string, long>();
            if (p.TryGetProperty("items", out var list) && list.ValueKind == JsonValueKind.Object)
                foreach (var item in list.EnumerateObject())
                    if (item.Value.TryGetInt64(out var count) && count > 0)
                        items[Wallet.Canonical(item.Name)] = Math.Min(items.GetValueOrDefault(Wallet.Canonical(item.Name)) + count, 99);
            return new(p.TryGetProperty("money", out var m) && m.TryGetInt64(out var money) ? Math.Clamp(money, 0, 999_999) : 0, items,
                p.TryGetProperty("battlePoints", out var b) && b.TryGetInt64(out var bp) ? Math.Clamp(bp, 0, 999) : points);
        }
        var isObject = d.ValueKind == JsonValueKind.Object;
        var grand = isObject && d.TryGetProperty("grand", out var g) ? g : default;
        // A flag at the top, else where raids saved before kept it (grand), else [fallback].
        bool Flag(string name, bool fallback) =>
            isObject && d.TryGetProperty(name, out var v) ? v.ValueKind == JsonValueKind.True
            : grand.ValueKind == JsonValueKind.Object && grand.TryGetProperty(name, out var old) ? old.ValueKind == JsonValueKind.True : fallback;
        return new(Int(d, "level", 70, 1, 100), Int(d, "hpMultiplier", 3, 1, 20), Int(d, "battlesPerDay", 5, 1, 100),
            Prize(isObject && d.TryGetProperty("reward", out _) ? "reward" : "solo", BattlePoints.RaidWin), Flag("catch", true), Flag("shiny", false),
            Int(d, "catchChance", 35, 0, 100));
    }

    /// The admin console's check: the raid's numbers in range and its items ones the wallet takes.
    internal static void Validate(string? species, string details)
    {
        if (string.IsNullOrWhiteSpace(species)) throw new ApiError("A raid needs its boss's species.");
        var setup = Read(details);
        foreach (var key in setup.Reward.Items.Keys) Wallet.CheckKey(key);
        if (!setup.Catch) return;
        // A win can catch the boss: the server must be able to make a legal one (RaidPokemon.cs).
        Boss(species, setup);
    }

    private static PKM Boss(string species, Setup setup)
    {
        var number = Journeys.Core.RaidPokemon.SpeciesOf(species);
        if (number < 1) throw new ApiError($"No Pokémon is called {species}.");
        try { return Journeys.Core.RaidPokemon.Create(number, setup.Level, setup.Shiny); }
        catch (Journeys.Core.JourneysException error) { throw new ApiError($"{species} can't be caught: {error.Message} Change its level or turn off catching."); }
    }

    private static Row? Running(Db db) => db.Row("""
        SELECT * FROM events WHERE kind = 'raid' AND enabled = 1 AND starts <= $now AND ends > $now ORDER BY starts DESC, id DESC LIMIT 1
        """, ("now", Db.Now()));

    private static Row Raid(Db db, long id) => db.Row("SELECT * FROM events WHERE id = $id AND kind = 'raid'", ("id", id))
        ?? throw new ApiError(404, "Raid not found.");

    private static bool Live(Row raid)
    {
        var now = DateTimeOffset.UtcNow;
        return Convert.ToInt64(raid["enabled"]) == 1 && DateTimeOffset.Parse((string)raid["starts"]!, CultureInfo.InvariantCulture) <= now &&
            DateTimeOffset.Parse((string)raid["ends"]!, CultureInfo.InvariantCulture) > now;
    }

    private static string Today() => DateTimeOffset.UtcNow.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    private static Row? Entry(Db db, long raid, long player) =>
        db.Row("SELECT * FROM raid_entries WHERE event_id = $id AND player_id = $player", ("id", raid), ("player", player));

    /// The caught boss while it's in this player's Vault (claimed = caught, boss = its fingerprint), else null.
    private static Row? Caught(Db db, Row? me, long player) => me?["boss"] is string fingerprint
        ? db.Row("SELECT * FROM vault WHERE player_id = $player AND fingerprint = $fingerprint AND state = 'stored' AND removed = 0",
            ("player", player), ("fingerprint", fingerprint))
        : null;

    private static object View(Db db, Row raid, long player)
    {
        var id = (long)raid["id"]!;
        var setup = Read((string)raid["details"]!);
        var me = Entry(db, id, player);
        var today = me is not null && (string?)me["day"] == Today() ? Convert.ToInt32(me["dayBattles"]) : 0;
        var caught = me is not null && Convert.ToInt64(me["claimed"]) == 1;
        var boss = caught ? Caught(db, me, player) : null;
        int[]? ivs = null;
        if (boss is not null) { ivs = new int[6]; Vault.Pokemon(boss).GetIVs(ivs); }
        var bonus = Events.MoneyBonus(db);
        return new
        {
            id, name = raid["name"], species = raid["species"], ends = raid["ends"],
            level = setup.Level, hpMultiplier = setup.HpMultiplier, @catch = setup.Catch, shiny = setup.Shiny, catchChance = setup.CatchChance,
            me = new
            {
                battles = me is null ? 0 : (long)me["battles"]!, wins = me is null ? 0 : (long)me["wins"]!,
                battlesLeftToday = Math.Max(0, setup.BattlesPerDay - today),
                canCatch = setup.Catch && !caught && me is not null && Convert.ToInt64(me["catchReady"]) == 1, caught,
                crystals = me is null ? 0 : (long)me["crystals"]!,
                // The caught boss's IVs (HP, Attack, Defense, Speed, Sp. Atk, Sp. Def) while it's in the Vault.
                boss = boss is null ? null : new { vaultId = boss["id"], ivs },
            },
            reward = new { money = setup.Reward.Money * bonus, items = setup.Reward.Items, battlePoints = setup.Reward.BattlePoints * bonus },
            bonus,
        };
    }

    /// Money, items and Battle Points straight into the player's server wallet and bag, in the ledger as kind "raid".
    /// Answers the Battle Points added (none past the most a player holds).
    private static long Give(Db db, long player, Reward reward, long bonus, string source)
    {
        var money = reward.Money * bonus;
        if (money > 0)
        {
            db.Execute("UPDATE players SET money = MIN(money + $money, 9999999) WHERE id = $id", ("money", money), ("id", player));
            db.Ledger(player, "raid", null, 0, money, null, source);
        }
        foreach (var (item, count) in reward.Items)
        {
            var old = db.Number("SELECT COALESCE(MAX(count), 0) FROM bag WHERE player_id = $id AND item = $item", ("id", player), ("item", item));
            var now = Math.Min(old + count, 999);
            if (now == old) continue;
            SetBag(db, player, item, now);
            db.Ledger(player, "raid", item, now - old, 0, null, source);
        }
        return BattlePoints.Give(db, player, reward.BattlePoints * bonus, "raid", source);
    }

    /// The end of a raid battle the server ran: a win's reward, and its try at catching the boss or, once caught, a Raid
    /// Crystal. Answers what the phone shows ({ dealt, rewarded, canCatch, raid }), or null when the battle isn't a raid's.
    private static System.Text.Json.Nodes.JsonNode? Finish(Db db, ServerBattles.Ending ending)
    {
        if (!long.TryParse(ending.Tag, CultureInfo.InvariantCulture, out var raidId)) return null;
        var player = ending.Players[0];
        var row = db.Row("SELECT * FROM raid_battles WHERE id = $battle AND event_id = $id AND player_id = $player",
            ("battle", ending.Battle), ("id", raidId), ("player", player));
        if (row is null || Convert.ToInt64(row["finished"]) == 1) return null;
        db.Execute("UPDATE raid_battles SET finished = 1 WHERE id = $battle", ("battle", ending.Battle));
        var raid = db.Row("SELECT * FROM events WHERE id = $id AND kind = 'raid'", ("id", raidId));
        if (raid is null) return null;
        var setup = Read((string)raid["details"]!);
        var won = ending.Outcome == "won";
        var dealt = won ? 100 : Math.Clamp(ending.Damage, 0, 100);
        db.Execute("UPDATE raid_entries SET damage = damage + $dealt, wins = wins + $win WHERE event_id = $id AND player_id = $player",
            ("dealt", dealt), ("win", won ? 1 : 0), ("id", raidId), ("player", player));
        var bonus = Events.MoneyBonus(db);
        object? rewarded = null;
        var canCatch = false;
        if (won)
        {
            var points = Give(db, player, setup.Reward, bonus, $"raid:{raidId}");
            var caught = Convert.ToInt64(Entry(db, raidId, player)!["claimed"]) == 1;
            canCatch = setup.Catch && !caught;
            if (canCatch) db.Execute("UPDATE raid_entries SET catch_ready = 1 WHERE event_id = $id AND player_id = $player", ("id", raidId), ("player", player));
            else if (caught)
                db.Execute("UPDATE raid_entries SET crystals = MIN(crystals + 1, $max) WHERE event_id = $id AND player_id = $player",
                    ("max", MaxCrystals), ("id", raidId), ("player", player));
            rewarded = new { money = setup.Reward.Money * bonus, items = setup.Reward.Items, battlePoints = points, crystal = caught };
        }
        return JsonSerializer.SerializeToNode(new { dealt, rewarded, canCatch, raid = View(db, raid, player) });
    }

    internal static void Map(RouteGroupBuilder api)
    {
        api.MapGet("/raids", (HttpContext context, Db db) =>
        {
            var raid = Running(db);
            return Results.Ok(new { raid = raid is null ? null : View(db, raid, PlayerId(context)) });
        });

        api.MapPost("/raids/{id}/battle", async (string id, HttpContext context, Db db, ServerBattles battles) =>
        {
            var player = PlayerId(context);
            var (raidId, species, setup) = db.Write(() =>
            {
                var raid = Raid(db, Id(id));
                if (!Live(raid)) throw new ApiError(409, "This raid isn't running.");
                var raidId = (long)raid["id"]!;
                var setup = Read((string)raid["details"]!);
                var me = Entry(db, raidId, player);
                var today = me is not null && (string?)me["day"] == Today() ? Convert.ToInt32(me["dayBattles"]) : 0;
                if (today >= setup.BattlesPerDay) throw new ApiError(429, "You've battled this raid as often as you can today. Come back tomorrow!");
                return (raidId, (string)raid["species"]!, setup);
            });
            // The server runs the battle; the phone gets only its own side of it.
            var start = await battles.StartRaid(player, raidId.ToString(CultureInfo.InvariantCulture), species, setup.Level, setup.HpMultiplier);
            var battle = (string)start["battle"]!;
            db.Write(() =>
            {
                // A battle left unfinished counts against today's limit, so leaving the battle screen can't reset it.
                db.Execute("""
                    INSERT INTO raid_entries (event_id, player_id, battles, wins, damage, day, day_battles, claimed)
                    VALUES ($id, $player, 1, 0, 0, $day, 1, 0)
                    ON CONFLICT(event_id, player_id) DO UPDATE SET battles = battles + 1,
                        day_battles = CASE WHEN day = $day THEN day_battles + 1 ELSE 1 END, day = $day
                    """, ("id", raidId), ("player", player), ("day", Today()));
                db.Execute("INSERT INTO raid_battles (id, event_id, player_id, started, finished) VALUES ($battle, $id, $player, $now, 0)",
                    ("battle", battle), ("id", raidId), ("player", player), ("now", Db.Now()));
                return 0;
            });
            start.Remove("ok");
            start["raid"] = raidId;
            return Results.Text(start.ToJsonString(), "application/json");
        });

        // However a raid battle ends (won, lost, forfeit, left unfinished), the server records it.
        ((IEndpointRouteBuilder)api).ServiceProvider.GetRequiredService<ServerBattles>().OnEnd("raid", (db, ending) => db.Write(() => Finish(db, ending)));

        // The ball a win earned: caught, the boss goes into the Vault; missed, it takes another win to try again.
        api.MapPost("/raids/{id}/catch", async (string id, HttpContext context, Db db) =>
        {
            var body = await Body(context.Request, "requestId");
            return Change(db, context, body, _ =>
            {
                var player = PlayerId(context);
                var raid = Raid(db, Id(id));
                var raidId = (long)raid["id"]!;
                var setup = Read((string)raid["details"]!);
                var species = (string)raid["species"]!;
                var me = Entry(db, raidId, player);
                if (!setup.Catch) throw new ApiError(409, $"This {species} can't be caught.");
                if (me is not null && Convert.ToInt64(me["claimed"]) == 1) throw new ApiError(409, $"You already caught {species}! Win again to earn Raid Crystals.");
                if (me is null || Convert.ToInt64(me["catchReady"]) != 1) throw new ApiError(409, $"Win a battle against {species} first.");
                db.Execute("UPDATE raid_entries SET catch_ready = 0 WHERE event_id = $id AND player_id = $player", ("id", raidId), ("player", player));
                if (RandomNumberGenerator.GetInt32(100) >= setup.CatchChance) return new { caught = false, species, raid = View(db, raid, player) };
                var boss = Boss(species, setup);
                var row = Vault.Deposit(db, player, Vault.Data(boss), "Raid");
                db.Execute("UPDATE raid_entries SET claimed = 1, boss = $boss WHERE event_id = $id AND player_id = $player",
                    ("boss", row["fingerprint"]), ("id", raidId), ("player", player));
                return new { caught = true, species, raid = View(db, raid, player) };
            });
        });

        // A Raid Crystal: one IV of the caught boss as high as its nature allows (usually 31); the raised boss takes the
        // old one's place in the Vault, so the phone swaps its copy at its next Vault sync.
        api.MapPost("/raids/{id}/boost", async (string id, HttpContext context, Db db) =>
        {
            var body = await Body(context.Request, "stat", "requestId");
            return Change(db, context, body, _ =>
            {
                var player = PlayerId(context);
                var stat = (int)Integer(body, "stat", 0, 5);
                var raid = Raid(db, Id(id));
                var raidId = (long)raid["id"]!;
                var species = (string)raid["species"]!;
                var me = Entry(db, raidId, player);
                if (me is null || Convert.ToInt64(me["claimed"]) != 1) throw new ApiError(409, $"Catch {species} first.");
                if ((long)me["crystals"]! < 1) throw new ApiError(409, $"You don't have a Raid Crystal. Win against {species} to earn one.");
                var old = Caught(db, me, player) ?? throw new ApiError(409, $"Bring the {species} you caught back to your Vault first: Raid Crystals work on it there.");
                if (Chamber.InTraining(db, (long)old["id"]!)) throw new ApiError(409, Chamber.Busy);
                PKM? raised;
                try { raised = Journeys.Core.RaidPokemon.Boost(Vault.Pokemon(old), stat); }
                catch (Journeys.Core.JourneysException error) { throw new ApiError(error.Message); }
                if (raised is null) throw new ApiError(409, $"Its {Journeys.Core.RaidPokemon.Stats[stat]} can't go any higher for its nature.");
                db.Execute("UPDATE vault SET state = 'withdrawn' WHERE id = $id", ("id", old["id"]));
                var row = Vault.Deposit(db, player, Vault.Data(raised), "Raid");
                db.Execute("UPDATE raid_entries SET crystals = crystals - 1, boss = $boss WHERE event_id = $id AND player_id = $player",
                    ("boss", row["fingerprint"]), ("id", raidId), ("player", player));
                var ivs = new int[6];
                raised.GetIVs(ivs);
                return new { stat = Journeys.Core.RaidPokemon.Stats[stat], value = ivs[stat], ivs, raid = View(db, raid, player) };
            });
        });
    }
}
