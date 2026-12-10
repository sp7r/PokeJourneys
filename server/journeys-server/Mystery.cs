using PKHeX.Core;
using static Journeys.Server.AdminApi;
using static Journeys.Server.GameApi;

namespace Journeys.Server;

/// <summary>
/// The Mystery Gift Tent's mystery Poké Ball: a random Gen 1-5 Pokémon that isn't legendary or mythical
/// (Journeys.Core.RaidPokemon.Mystery: a legal wild or fixed encounter, shiny at the games' own odds) straight into the
/// player's Vault (one in RaidPokemon.LegendaryOdds a legendary). Every day (UTC) the Harlequin gives each player one
/// free, collected by talking to him; after that they cost ¥<see cref="Price"/>, at most <see cref="PerDay"/> a day.
/// A shiny or legendary one is announced in global chat (a server notice with tone shiny or legendary, which the hub
/// draws in orange or purple) for everyone to see and answer. Each is a ledger buy row, source
/// "mystery gift: <species>" for the free one and "mystery poke ball: <species>" for one bought, which is also how the
/// day's counts are kept.
///
/// GET /api/mystery answers { price, perDay, today (bought today), gift (today's free one is waiting), money };
/// POST /api/mystery/gift { requestId } collects the free one and POST /api/mystery/buy { requestId } buys one, both
/// answering { name, level, shiny, vaultId, money, today, gift }.
/// </summary>
internal static class Mystery
{
    internal const long Price = 10_000;
    internal const int PerDay = 5;
    private const string Bought = "mystery poke ball", Gift = "mystery gift";

    private static long Count(Db db, long player, string source) => db.Number(
        "SELECT COUNT(*) FROM ledger WHERE player_id = $player AND kind = 'buy' AND source LIKE $source AND at >= $day",
        ("player", player), ("source", source + ":%"), ("day", Db.Utc(new DateTimeOffset(DateTime.UtcNow.Date, TimeSpan.Zero))));

    /// A mystery Pokémon into [player]'s Vault, paid with [price] (0 for the gift): what the phone shows, and the global
    /// chat announcement to send once it's saved when the Pokémon is shiny or legendary.
    private static (object Answer, Chat.Message? Notice) Give(Db db, long player, long price, string source, string? requestId)
    {
        PKM pokemon;
        try { pokemon = Journeys.Core.RaidPokemon.Mystery(Random.Shared); }
        catch (Journeys.Core.JourneysException error) { throw new ApiError(error.Message); }
        var row = Vault.Deposit(db, player, Vault.Data(pokemon), "Mystery Gift Tent");
        if (price > 0) db.Execute("UPDATE players SET money = money - $price WHERE id = $id", ("price", price), ("id", player));
        var name = SpeciesName.GetSpeciesName(pokemon.Species, (int)LanguageID.English);
        db.Ledger(player, "buy", null, 0, -price, requestId, $"{source}: {name}");
        var legendary = Journeys.Core.RaidPokemon.IsLegendary(pokemon.Species);
        Chat.Message? notice = null;
        if (pokemon.IsShiny || legendary)
        {
            var what = (pokemon.IsShiny, legendary) switch
            {
                (true, true) => $"a shiny legendary {name}", (false, true) => $"the legendary {name}", _ => $"a shiny {name}",
            };
            var how = source == Gift ? "their daily mystery gift" : "a mystery Poké Ball";
            var text = $"{(string)db.Player(player)["name"]!} got {what} from {how}!";
            notice = Chat.Read(db, Chat.Store(db, null, null, text, notice: true, tone: legendary ? "legendary" : "shiny"));
        }
        return (new
        {
            name, level = pokemon.CurrentLevel, shiny = pokemon.IsShiny, legendary, vaultId = row["id"], money = db.Player(player)["money"],
            today = Count(db, player, Bought), gift = Count(db, player, Gift) == 0,
        }, notice);
    }

    internal static void Map(RouteGroupBuilder api)
    {
        api.MapGet("/mystery", (HttpContext context, Db db) =>
        {
            var player = PlayerId(context);
            return Results.Ok(new
            {
                price = Price, perDay = PerDay, today = Count(db, player, Bought), gift = Count(db, player, Gift) == 0, money = db.Player(player)["money"],
            });
        });

        // The announcement goes out only once the purchase is saved (never for a repeated requestId, which changes nothing).
        api.MapPost("/mystery/gift", async (HttpContext context, Db db, Live live) =>
        {
            var body = await Body(context.Request, "requestId");
            Chat.Message? notice = null;
            var result = Change(db, context, body, requestId =>
            {
                var player = PlayerId(context);
                if (Count(db, player, Gift) > 0) throw new ApiError(409, "You've had today's gift. Come back tomorrow for another!");
                (var answer, notice) = Give(db, player, 0, Gift, requestId);
                return answer;
            });
            if (notice is not null) await live.PublishChat(notice);
            return result;
        });

        api.MapPost("/mystery/buy", async (HttpContext context, Db db, Live live) =>
        {
            var body = await Body(context.Request, "requestId");
            Chat.Message? notice = null;
            var result = Change(db, context, body, requestId =>
            {
                var player = PlayerId(context);
                if (Count(db, player, Bought) >= PerDay) throw new ApiError(409, $"That's {PerDay} mystery Poké Balls today. Come back tomorrow!");
                var money = (long)db.Player(player)["money"]!;
                if (money < Price) throw new ApiError($"A mystery Poké Ball costs ¥{Price:N0}, and you have ¥{money:N0}.");
                (var answer, notice) = Give(db, player, Price, Bought, requestId);
                return answer;
            });
            if (notice is not null) await live.PublishChat(notice);
            return result;
        });
    }
}
