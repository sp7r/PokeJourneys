using System.Text.Json;
using static Journeys.Server.AdminApi;
using Row = System.Collections.Generic.Dictionary<string, object?>;

namespace Journeys.Server;

/// <summary>
/// Events: enabled events of kind "event" between their start and end times, each one of four types in its details:
/// - "announcement" { text }: a line in the hub's welcome pages and the island's banner while it runs;
/// - "bonus" { multiplier }: raid money times the multiplier, and Battle Dome Experience times it (ServerBattles.cs);
/// - "sale" { percent }: the shop's prices that much lower;
/// - "sighting" { shiny, reward: { money, items } }: the courtyard spotter asks for the event's species, once per player,
///   and pays the reward (POST /api/events/{id}/sighting from the phone, which checks the follower).
/// GET /api/events lists the running and coming ones (the phone reads the running ones' types).
/// </summary>
static class Events
{
    internal static readonly string[] Types = ["announcement", "bonus", "sale", "sighting"];

    private static List<Row> Running(Db db) => db.Rows("""
        SELECT * FROM events WHERE kind = 'event' AND enabled = 1 AND starts <= $now AND ends > $now ORDER BY starts, id
        """, ("now", Db.Now()));

    private static JsonElement Details(Row row)
    {
        using var document = JsonDocument.Parse((string)row["details"]!);
        return document.RootElement.Clone();
    }

    private static string Type(JsonElement details) =>
        details.ValueKind == JsonValueKind.Object && details.TryGetProperty("type", out var t) && t.ValueKind == JsonValueKind.String ? t.GetString()! : "";

    private static IEnumerable<(Row Row, JsonElement Details)> Of(Db db, string type) =>
        Running(db).Select(row => (row, Details(row))).Where(pair => Type(pair.Item2) == type);

    private static long Number(JsonElement details, string name, long fallback) =>
        details.TryGetProperty(name, out var v) && v.TryGetInt64(out var n) ? n : fallback;

    /// The running bonus events' largest multiplier (1 without one), at most 10.
    internal static long MoneyBonus(Db db) => Math.Clamp(Of(db, "bonus").Select(p => Number(p.Details, "multiplier", 2)).DefaultIfEmpty(1).Max(), 1, 10);

    /// The running sales' largest discount in percent (0 without one), at most 90.
    internal static long SalePercent(Db db) => Math.Clamp(Of(db, "sale").Select(p => Number(p.Details, "percent", 0)).DefaultIfEmpty(0).Max(), 0, 90);

    internal static long SalePrice(Db db, long price) => Math.Max(1, price - price * SalePercent(db) / 100);

    /// The announcement events' lines, after the console's standing announcements.
    internal static IEnumerable<string> Announcements(Db db) => Of(db, "announcement")
        .Select(p => p.Details.TryGetProperty("text", out var t) && t.ValueKind == JsonValueKind.String ? t.GetString()!.Trim() : (string)p.Row["name"]!)
        .Where(text => text.Length > 0);

    /// The admin console's check of an event's details.
    internal static void Validate(string? species, string details)
    {
        using var document = JsonDocument.Parse(details);
        var d = document.RootElement;
        var type = Type(d);
        if (!Types.Contains(type)) throw new ApiError("An event's details need type announcement, bonus, sale or sighting.");
        switch (type)
        {
            case "bonus" when Number(d, "multiplier", 0) is < 2 or > 10: throw new ApiError("A bonus multiplier is from 2 to 10.");
            case "sale" when Number(d, "percent", 0) is < 1 or > 90: throw new ApiError("A sale is from 1 to 90 percent off.");
            case "sighting" when string.IsNullOrWhiteSpace(species): throw new ApiError("A featured sighting needs a species.");
            case "sighting":
                if (d.TryGetProperty("reward", out var reward) && reward.TryGetProperty("items", out var items) && items.ValueKind == JsonValueKind.Object)
                    foreach (var item in items.EnumerateObject()) Wallet.CheckKey(item.Name);
                break;
        }
    }

    internal static void Map(RouteGroupBuilder api)
    {
        // The courtyard spotter saw the featured sighting's species following the player: its reward, once per event.
        api.MapPost("/events/{id}/sighting", (string id, HttpContext context, Db db) => Results.Ok(db.Write(() =>
        {
            var player = GameApi.PlayerId(context);
            var eventId = Id(id);
            var (row, details) = Of(db, "sighting").FirstOrDefault(p => (long)p.Row["id"]! == eventId);
            if (row is null) throw new ApiError(404, "This sighting isn't running.");
            if (db.Row("SELECT 1 AS done FROM event_claims WHERE event_id = $id AND player_id = $player", ("id", eventId), ("player", player)) is not null)
                throw new ApiError(409, "You already showed this Pokémon to the spotter.");
            db.Execute("INSERT INTO event_claims (event_id, player_id, at) VALUES ($id, $player, $now)", ("id", eventId), ("player", player), ("now", Db.Now()));
            var reward = details.TryGetProperty("reward", out var r) ? r : default;
            var money = reward.ValueKind == JsonValueKind.Object ? Math.Clamp(Number(reward, "money", 0), 0, 999_999) : 0;
            if (money > 0)
            {
                db.Execute("UPDATE players SET money = MIN(money + $money, 9999999) WHERE id = $id", ("money", money), ("id", player));
                db.Ledger(player, "raid", null, 0, money, null, $"sighting:{eventId}");
            }
            var given = new Dictionary<string, long>();
            if (reward.ValueKind == JsonValueKind.Object && reward.TryGetProperty("items", out var items) && items.ValueKind == JsonValueKind.Object)
                foreach (var item in items.EnumerateObject())
                {
                    if (!item.Value.TryGetInt64(out var count) || count < 1) continue;
                    var key = Wallet.Canonical(item.Name);
                    var old = db.Number("SELECT COALESCE(MAX(count), 0) FROM bag WHERE player_id = $id AND item = $item", ("id", player), ("item", key));
                    var now = Math.Min(old + Math.Min(count, 99), 999);
                    if (now == old) continue;
                    GameApi.SetBag(db, player, key, now);
                    db.Ledger(player, "raid", key, now - old, 0, null, $"sighting:{eventId}");
                    given[key] = given.GetValueOrDefault(key) + now - old;
                }
            return new { money, items = given };
        })));
    }

    /// The phone's view of the running events: type, name, species and the numbers it needs.
    internal static object[] Active(Db db, long player) => Running(db).Select(row =>
    {
        var d = Details(row);
        var id = (long)row["id"]!;
        return (object)new
        {
            id, type = Type(d), name = row["name"], species = row["species"], ends = row["ends"],
            multiplier = Number(d, "multiplier", 1), percent = Number(d, "percent", 0),
            shiny = d.TryGetProperty("shiny", out var s) && s.ValueKind == JsonValueKind.True,
            text = d.TryGetProperty("text", out var t) && t.ValueKind == JsonValueKind.String ? t.GetString() : null,
            claimed = db.Row("SELECT 1 AS done FROM event_claims WHERE event_id = $id AND player_id = $player", ("id", id), ("player", player)) is not null,
        };
    }).ToArray();
}
