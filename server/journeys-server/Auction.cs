using System.Text.Json;
using PKHeX.Core;
using static Journeys.Server.AdminApi;
using static Journeys.Server.GameApi;
using Row = System.Collections.Generic.Dictionary<string, object?>;

namespace Journeys.Server;

/// <summary>
/// The Auction House: players list items from their shared bag for other players to buy. Listing charges a fee (5% of
/// the asking price, at least ¥50, never refunded) and takes the items out of the bag until the listing ends; a
/// listing asks at most ¥999,999 for the whole lot, a player has at most 10 open at once, and each lasts 7 days. Buying
/// pays the seller the whole price. A listing that is cancelled, runs out of time or is removed by an admin returns
/// its items to the seller (the fee stays spent). Anything in the shared bag can be listed (mart: and tm: keys), not
/// costumes: what the shop sells, and everything else journeys bring back.
///
/// GET /api/auction/items: what's for sale, one row per item ({ item, name, listings, count, lowest } with lowest the
/// cheapest price for one), and the rules. GET /api/auction?item=&amp;offset=: that item's open listings, cheapest for
/// one first, 20 at a time. POST /api/auction/mine: this player's open listings and the ones that ended in the last 7
/// days, what they could list from their bag (each with a price
/// for one to suggest asking prices around: the shop's, else the cheapest listed, else MarketGuide's), and news (those ended since it last asked, which it then counts as seen). POST /api/auction/list
/// { item, count, price, requestId }, POST /api/auction/{id}/buy { requestId } and POST /api/auction/{id}/cancel
/// { requestId } answer with the listing and the wallet. Admin: GET /api/admin/auction?state=open|all and POST
/// /api/admin/auction/{id}/remove { reason }. Ledger kind "auction", source "auction:{id} fee|list|buy|sale|return".
/// </summary>
internal static class Auction
{
    internal const long MaxPrice = 999_999;
    internal const int FeePercent = 5;
    internal const long MinFee = 50;
    internal const int MaxListings = 10;
    internal static readonly TimeSpan Duration = TimeSpan.FromDays(7);
    private const long MaxMoney = 9_999_999;
    private const long MaxCount = 999;
    private const int Page = 20;

    // Names and yen prices; a Battle Dome prize has none in yen (its catalog price is Battle Points), so 0.
    private static readonly Dictionary<string, (string Name, long Price)> Catalog = Journeys.Core.TrainerEconomy.Catalog()
        .Where(p => p.Key.StartsWith("mart:", StringComparison.Ordinal) || p.Key.StartsWith("tm:", StringComparison.Ordinal))
        .ToDictionary(p => p.Key, p => (p.Key.StartsWith("tm:", StringComparison.Ordinal) ? "TM " + p.Label : p.Label,
            Journeys.Core.TrainerEconomy.IsPrize(p.Key) ? 0L : p.Price));

    // Names for the rest of what a bag holds, from the games' own item lists (the newest spelling first).
    private static readonly Lazy<Dictionary<string, string>> ItemNames = new(() =>
    {
        var strings = GameInfo.GetStrings("en");
        var names = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var (context, version) in new[] { (EntityContext.Gen7, GameVersion.US), (EntityContext.Gen5, GameVersion.B2),
            (EntityContext.Gen4, GameVersion.HG), (EntityContext.Gen4, GameVersion.Pt), (EntityContext.Gen3, GameVersion.E),
            (EntityContext.Gen3, GameVersion.FR), (EntityContext.Gen2, GameVersion.C) })
        foreach (var name in strings.GetItemStrings(context, version))
            if (name.Length > 0 && name != "???") names.TryAdd($"mart:{Journeys.Core.TrainerEconomy.BagKey(name)}", name);
        return names;
    });

    /// Whether [item] can go up for auction: a shop item or TM, or any other item a bag can hold.
    private static bool Listable(string item)
    {
        if (Catalog.ContainsKey(item)) return true;
        if (!item.StartsWith("mart:", StringComparison.Ordinal)) return false;
        try { Wallet.KeyLimit(item); return true; }
        catch (ApiError) { return false; }
    }

    /// A price for one [item] to suggest asking prices around, and where it came from: what a shop sells it for this week,
    /// else the cheapest one listed, else MarketGuide's starting price.
    private static (long Price, string Basis) Guide(string item, IReadOnlyDictionary<string, long> shop, IReadOnlyDictionary<string, long> cheapest) =>
        shop.TryGetValue(item, out var sold) && sold > 0 ? (sold, "shop")
        : cheapest.TryGetValue(item, out var low) ? (low, "market")
        : MarketGuide.Reference.TryGetValue(item, out var guide) ? (guide, "guide")
        : (1_000, "none");

    internal static long Fee(long price) => Math.Max(MinFee, (price * FeePercent + 99) / 100);

    private static object Rules() => new
    {
        maxPrice = MaxPrice, feePercent = FeePercent, minFee = MinFee, maxListings = MaxListings, days = (int)Duration.TotalDays,
        // The shop's price for one, which the hub suggests asking prices around.
        shopPrices = Catalog.ToDictionary(p => p.Key, p => p.Value.Price)
    };

    internal static void Map(RouteGroupBuilder api)
    {
        api.MapGet("/auction/items", (HttpContext context, Db db) => db.Write(() =>
        {
            Expire(db);
            var items = db.Rows("""
                SELECT item, COUNT(*) AS listings, SUM(count) AS count, MIN(CAST(price AS REAL) / count) AS lowest
                FROM auction WHERE state = 'open' GROUP BY item ORDER BY item
                """).Select(row => new
                {
                    item = row["item"], name = Name((string)row["item"]!), listings = row["listings"], count = row["count"],
                    lowest = (long)Math.Ceiling(Convert.ToDouble(row["lowest"]))
                }).OrderBy(row => row.name).ToArray();
            return Results.Ok(new { items, rules = Rules(), money = db.Player(PlayerId(context))["money"] });
        }));
        api.MapGet("/auction", (HttpContext context, Db db, string? item, int? offset) => db.Write(() =>
        {
            Expire(db);
            var skip = Math.Max(0, offset ?? 0);
            if (!string.IsNullOrEmpty(item)) item = Wallet.Canonical(item);
            var filter = string.IsNullOrEmpty(item) ? "" : "AND a.item = $item";
            var total = db.Number($"SELECT COUNT(*) FROM auction a WHERE a.state = 'open' {filter}", ("item", item));
            var rows = db.Rows($"""
                SELECT a.*, p.name AS seller_name FROM auction a JOIN players p ON p.id = a.seller_id
                WHERE a.state = 'open' {filter} ORDER BY CAST(a.price AS REAL) / a.count, a.id LIMIT {Page} OFFSET $skip
                """, ("item", item), ("skip", skip));
            var me = PlayerId(context);
            return Results.Ok(new { total, offset = skip, listings = rows.Select(row => Shape(row, me)).ToArray(), money = db.Player(me)["money"] });
        }));
        api.MapPost("/auction/mine", (HttpContext context, Db db) => db.Write(() =>
        {
            Expire(db);
            var me = PlayerId(context);
            var since = Db.Utc(DateTimeOffset.UtcNow - Duration);
            var rows = db.Rows("""
                SELECT a.*, p.name AS seller_name, b.name AS buyer_name FROM auction a JOIN players p ON p.id = a.seller_id
                LEFT JOIN players b ON b.id = a.buyer_id
                WHERE a.seller_id = $me AND (a.state = 'open' OR a.closed > $since) ORDER BY a.id DESC
                """, ("me", me), ("since", since));
            var news = rows.Where(row => (string)row["state"]! != "open" && (long)row["sellerSeen"]! == 0).Select(row => Shape(row, me)).ToArray();
            db.Execute("UPDATE auction SET seller_seen = 1 WHERE seller_id = $me AND state <> 'open' AND seller_seen = 0", ("me", me));
            // What this player could list from the bag, with names and a price for one to suggest asking prices around.
            var shop = GameApi.OnSale(db).ToDictionary(row => (string)row["item"]!, row => (long)row["price"]!);
            var cheapest = db.Rows("SELECT item, MIN(CAST(price AS REAL) / count) AS lowest FROM auction WHERE state = 'open' GROUP BY item")
                .ToDictionary(row => (string)row["item"]!, row => (long)Math.Ceiling(Convert.ToDouble(row["lowest"])));
            var bag = db.Rows("SELECT item, count FROM bag WHERE player_id = $me AND count > 0", ("me", me))
                .Select(row => (Item: (string)row["item"]!, Count: row["count"])).Where(row => Listable(row.Item))
                .Select(row =>
                {
                    var (guide, basis) = Guide(row.Item, shop, cheapest);
                    return new { item = row.Item, name = Name(row.Item), count = row.Count, guide, basis };
                }).OrderBy(row => row.name).ToArray();
            return Results.Ok(new { listings = rows.Select(row => Shape(row, me)).ToArray(), news, bag, rules = Rules(), money = db.Player(me)["money"] });
        }));
        api.MapPost("/auction/list", async (HttpContext context, Db db) =>
        {
            var body = await Body(context.Request, "item", "count", "price", "requestId");
            return Change(db, context, body, requestId =>
            {
                Expire(db);
                var me = PlayerId(context);
                var item = Wallet.Canonical(Text(body, "item"));
                if (!Listable(item)) throw new ApiError("That can't be listed. Items and TMs from your shared bag can.");
                var count = Integer(body, "count", 1, MaxCount);
                var price = Integer(body, "price", 1, MaxPrice);
                if (db.Number("SELECT COUNT(*) FROM auction WHERE seller_id = $me AND state = 'open'", ("me", me)) >= MaxListings)
                    throw new ApiError($"You already have {MaxListings} listings up. Wait for one to sell, or cancel one.");
                var bag = Bag(db, me, item);
                if (bag < count) throw new ApiError("You don't have that many.");
                var fee = Fee(price);
                var money = (long)db.Player(me)["money"]!;
                if (money < fee) throw new ApiError($"The listing fee is ¥{fee:N0}, and you have ¥{money:N0}.");
                var now = DateTimeOffset.UtcNow;
                var id = db.Number("""
                    INSERT INTO auction (seller_id, item, count, price, fee, listed, expires, state, seller_seen)
                    VALUES ($me, $item, $count, $price, $fee, $listed, $expires, 'open', 0) RETURNING id
                    """, ("me", me), ("item", item), ("count", count), ("price", price), ("fee", fee),
                    ("listed", Db.Utc(now)), ("expires", Db.Utc(now + Duration)));
                db.Execute("UPDATE players SET money = money - $fee WHERE id = $me", ("fee", fee), ("me", me));
                db.Ledger(me, "auction", null, 0, -fee, requestId, $"auction:{id} fee");
                SetBag(db, me, item, bag - count);
                db.Ledger(me, "auction", item, -count, 0, requestId, $"auction:{id} list");
                return new { listing = Shape(Listing(db, id), me), fee, wallet = Wallet.Read(db, me) };
            });
        });
        api.MapPost("/auction/{id}/buy", async (long id, HttpContext context, Db db) =>
        {
            var body = await Body(context.Request, "requestId");
            return Change(db, context, body, requestId =>
            {
                Expire(db);
                var me = PlayerId(context);
                var listing = Listing(db, id);
                if ((string)listing["state"]! != "open") throw new ApiError(409, "That listing has already ended.");
                var seller = (long)listing["sellerId"]!;
                if (seller == me) throw new ApiError("That's your own listing. Cancel it instead.");
                var item = (string)listing["item"]!;
                var count = (long)listing["count"]!;
                var price = (long)listing["price"]!;
                var bag = Bag(db, me, item);
                if (bag + count > MaxCount) throw new ApiError("You can't carry that many.");
                var money = (long)db.Player(me)["money"]!;
                if (money < price) throw new ApiError("You don't have enough Pokéyen.");
                db.Execute("UPDATE auction SET state = 'sold', buyer_id = $me, closed = $now WHERE id = $id AND state = 'open'",
                    ("me", me), ("now", Db.Now()), ("id", id));
                db.Execute("UPDATE players SET money = money - $price WHERE id = $me", ("price", price), ("me", me));
                SetBag(db, me, item, bag + count);
                db.Ledger(me, "auction", item, count, -price, requestId, $"auction:{id} buy");
                // The seller's wallet is full at ¥9,999,999, like a journey's.
                var sellerMoney = (long)db.Player(seller)["money"]!;
                var paid = Math.Min(price, MaxMoney - sellerMoney);
                db.Execute("UPDATE players SET money = money + $paid WHERE id = $seller", ("paid", paid), ("seller", seller));
                db.Ledger(seller, "auction", null, 0, paid, null, $"auction:{id} sale");
                return new { listing = Shape(Listing(db, id), me), wallet = Wallet.Read(db, me) };
            });
        });
        api.MapPost("/auction/{id}/cancel", async (long id, HttpContext context, Db db) =>
        {
            var body = await Body(context.Request, "requestId");
            return Change(db, context, body, requestId =>
            {
                Expire(db);
                var me = PlayerId(context);
                var listing = Listing(db, id);
                if ((long)listing["sellerId"]! != me) throw new ApiError(403, "That isn't your listing.");
                if ((string)listing["state"]! != "open") throw new ApiError(409, "That listing has already ended.");
                Close(db, listing, "cancelled", requestId, seen: true);
                return new { listing = Shape(Listing(db, id), me), wallet = Wallet.Read(db, me) };
            });
        });
    }

    internal static void MapAdmin(WebApplication app)
    {
        var api = app.MapGroup("/api/admin/auction");
        api.MapGet("/", (Db db, string? state) => db.Write(() =>
        {
            Expire(db);
            var all = state == "all";
            return Results.Ok(db.Rows($"""
                SELECT a.*, p.name AS seller_name, b.name AS buyer_name FROM auction a JOIN players p ON p.id = a.seller_id
                LEFT JOIN players b ON b.id = a.buyer_id {(all ? "" : "WHERE a.state = 'open'")} ORDER BY a.id DESC LIMIT 500
                """).Select(row => Shape(row, 0)).ToArray());
        }));
        api.MapPost("/{id}/remove", async (long id, HttpRequest request, Db db) =>
        {
            var body = await Body(request, "reason");
            var reason = Text(body, "reason").Trim();
            return Results.Ok(db.Write(() =>
            {
                var before = Listing(db, id);
                if ((string)before["state"]! != "open") throw new ApiError(409, "That listing has already ended.");
                Close(db, before, "removed", null, seen: false);
                var after = Listing(db, id);
                var auditId = db.Audit("auction.remove", $"auction:{id}", before, after, reason);
                return new { auditId, before, after };
            }));
        });
    }

    /// Ends a listing that's still open, its items back in the seller's bag (as many as fit).
    private static void Close(Db db, Row listing, string state, string? requestId, bool seen)
    {
        var id = (long)listing["id"]!;
        var seller = (long)listing["sellerId"]!;
        var item = (string)listing["item"]!;
        var bag = Bag(db, seller, item);
        var back = Math.Min((long)listing["count"]!, MaxCount - bag);
        db.Execute("UPDATE auction SET state = $state, closed = $now, seller_seen = $seen WHERE id = $id AND state = 'open'",
            ("state", state), ("now", Db.Now()), ("seen", seen ? 1 : 0), ("id", id));
        if (back <= 0) return;
        SetBag(db, seller, item, bag + back);
        db.Ledger(seller, "auction", item, back, 0, requestId, $"auction:{id} return");
    }

    /// Listings whose seven days are up end now: called at the start of every auction request.
    private static void Expire(Db db)
    {
        foreach (var listing in db.Rows("SELECT * FROM auction WHERE state = 'open' AND expires <= $now", ("now", Db.Now())))
            Close(db, listing, "expired", null, seen: false);
    }

    private static long Bag(Db db, long player, string item) =>
        db.Number("SELECT COALESCE(MAX(count), 0) FROM bag WHERE player_id = $id AND item = $item", ("id", player), ("item", item));

    private static Row Listing(Db db, long id) => db.Row("""
        SELECT a.*, p.name AS seller_name, b.name AS buyer_name FROM auction a JOIN players p ON p.id = a.seller_id
        LEFT JOIN players b ON b.id = a.buyer_id WHERE a.id = $id
        """, ("id", id)) ?? throw new ApiError(404, "That listing doesn't exist.");

    private static string Name(string item) => Catalog.TryGetValue(item, out var entry) ? entry.Name
        : ItemNames.Value.TryGetValue(item, out var name) ? name : item;

    private static object Shape(Row row, long me)
    {
        var count = (long)row["count"]!;
        var price = (long)row["price"]!;
        return new
        {
            id = row["id"], item = row["item"], name = Name((string)row["item"]!), count, price,
            each = (price + count - 1) / count,
            shop = Catalog.TryGetValue((string)row["item"]!, out var listed) ? listed.Price : 0,
            guide = MarketGuide.Reference.TryGetValue((string)row["item"]!, out var start) ? start : 0, fee = row["fee"], listed = row["listed"], expires = row["expires"],
            state = row["state"], closed = row["closed"],
            secondsLeft = (string)row["state"]! == "open" ? Math.Max(0L, (long)(DateTimeOffset.Parse((string)row["expires"]!) - DateTimeOffset.UtcNow).TotalSeconds) : 0L, mine = me != 0 && (long)row["sellerId"]! == me,
            seller = new { id = row["sellerId"], name = row["sellerName"] },
            buyer = row["buyerId"] is long buyer ? new { id = (object)buyer, name = row["buyerName"] } : null
        };
    }
}
