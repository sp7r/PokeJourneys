using Journeys.Core;
using static Journeys.Server.AdminApi;
using static Journeys.Server.GameApi;

namespace Journeys.Server;

/// <summary>
/// Battle Points (players.battle_points), the Battle Dome's prize currency. Only battles the server referees give
/// them, and nothing buys, sells or trades them, so prizes are earned by battling; the prizes themselves can still be
/// sold at the Auction House. A rewarded Dome win (ServerBattles.cs, within its hourly limit) gives
/// <see cref="DomeWin"/>, or <see cref="TeamWin"/> with a chosen team. A Stadium win through matchmaking (Battles.cs)
/// gives <see cref="StadiumWin"/>, for at most <see cref="StadiumWinsPerDay"/> wins a day (UTC) and only the day's
/// first win against the same trainer; a battle request between friends gives none. A raid win gives the raid's
/// battlePoints (Raids.cs, by default <see cref="RaidWin"/>). A bonus event
/// multiplies them, as it does money and Experience. A player holds at most <see cref="Max"/>. Every change is a
/// ledger row with bp_change and bp_after.
///
/// The prize counter sells the catalog's "prizes" counter (TrainerEconomy.cs); its rows in the shop table hold Battle
/// Point prices, which the admin console can change. GET /api/prizes answers { battlePoints, prizes: [{ item, name,
/// price, owned, limit, stock }] }; POST /api/prizes/buy { item, count (1-99), requestId } trades Battle Points for a
/// prize into the shared bag and answers { battlePoints, count, wallet }. The money shop doesn't list or sell prizes,
/// and sales don't change their prices.
/// </summary>
internal static class BattlePoints
{
    internal const long Max = 9_999;
    internal const long DomeWin = 1, TeamWin = 2, StadiumWin = 3, RaidWin = 3;
    internal const int StadiumWinsPerDay = 10;

    /// Adds [points] to [player]'s Battle Points (never past Max) with a ledger row; answers how many were added.
    internal static long Give(Db db, long player, long points, string kind, string source, string? requestId = null)
    {
        if (points <= 0) return 0;
        var before = db.Number("SELECT battle_points FROM players WHERE id = $id", ("id", player));
        var added = Math.Min(points, Math.Max(0, Max - before));
        if (added == 0) return 0;
        db.Execute("UPDATE players SET battle_points = battle_points + $added WHERE id = $id", ("added", added), ("id", player));
        db.Ledger(player, kind, null, 0, 0, requestId, source, added);
        return added;
    }

    /// What a Stadium win by [winner] over [loser] earns today: none past the daily limits.
    internal static long ForStadiumWin(Db db, long winner, long loser)
    {
        var day = Db.Utc(new DateTimeOffset(DateTime.UtcNow.Date, TimeSpan.Zero));
        var wins = db.Number("SELECT COUNT(*) FROM battles WHERE winner = $me AND battle_points > 0 AND at >= $day", ("me", winner), ("day", day));
        var again = db.Number("""
            SELECT COUNT(*) FROM battles WHERE winner = $me AND battle_points > 0 AND at >= $day AND (player_a = $other OR player_b = $other)
            """, ("me", winner), ("other", loser), ("day", day));
        return wins >= StadiumWinsPerDay || again > 0 ? 0 : StadiumWin * Events.MoneyBonus(db);
    }

    internal static void Map(RouteGroupBuilder api)
    {
        api.MapGet("/prizes", (HttpContext context, Db db) =>
        {
            var id = PlayerId(context);
            var bag = db.Rows("SELECT item, count FROM bag WHERE player_id = $id", ("id", id))
                .ToDictionary(row => (string)row["item"]!, row => (long)row["count"]!);
            var prizes = db.Rows("SELECT * FROM shop WHERE enabled = 1 ORDER BY price DESC, item")
                .Where(row => TrainerEconomy.IsPrize((string)row["item"]!))
                .Select(row => new
                {
                    item = row["item"], name = row["label"] ?? row["item"], price = row["price"],
                    owned = bag.GetValueOrDefault((string)row["item"]!), limit = row["maxOwned"], stock = row["stock"],
                });
            return Results.Ok(new { battlePoints = db.Player(id)["battlePoints"], prizes });
        });

        api.MapPost("/prizes/buy", async (HttpContext context, Db db) =>
        {
            var body = await Body(context.Request, "item", "count", "requestId");
            return Change(db, context, body, requestId =>
            {
                var id = PlayerId(context);
                var item = Wallet.Canonical(Text(body, "item"));
                var count = Integer(body, "count", 1, 99);
                if (!TrainerEconomy.IsPrize(item)) throw new ApiError(404, "That isn't one of the Battle Dome's prizes.");
                var prize = db.Row("SELECT * FROM shop WHERE item = $item AND enabled = 1", ("item", item))
                    ?? throw new ApiError(404, "That prize isn't available right now.");
                var bag = db.Number("SELECT COALESCE(MAX(count), 0) FROM bag WHERE player_id = $id AND item = $item", ("id", id), ("item", item));
                if (prize["maxOwned"] is long limit && (bag > limit || count > limit - bag))
                    throw new ApiError("You already have as many of that item as you can carry.");
                if (prize["stock"] is long stock && stock < count) throw new ApiError("Not enough stock.");
                var points = (long)db.Player(id)["battlePoints"]!;
                var price = (long)prize["price"]!;
                if (price > points / count) throw new ApiError("You don't have enough Battle Points.");
                var cost = price * count;
                db.Execute("UPDATE players SET battle_points = battle_points - $cost WHERE id = $id", ("cost", cost), ("id", id));
                db.Execute("UPDATE shop SET stock = stock - $count WHERE item = $item", ("count", count), ("item", item));
                SetBag(db, id, item, bag + count);
                db.Ledger(id, "buy", item, count, 0, requestId, "prize counter", -cost);
                return new { battlePoints = points - cost, count = bag + count, wallet = Wallet.Read(db, id) };
            });
        });
    }
}
