using System.Globalization;
using PKHeX.Core;
using static Journeys.Server.AdminApi;
using static Journeys.Server.GameApi;
using Row = System.Collections.Generic.Dictionary<string, object?>;

namespace Journeys.Server;

/// <summary>
/// The Hyperbolic Time Chamber (the Shrine on the island): a player leaves up to <see cref="Slots"/> of their Vault
/// Pokémon (from Gen 3 games on) to train one stat each. Every <see cref="Every"/> of real time it earns
/// <see cref="Points"/> effort values in that stat, up to 252 in the stat and 510 in all, as far as stays legal
/// (Journeys.Core.Training: a Pokémon still at its met level stops at 100 in Gen 3-4). They're applied when the player
/// picks it up: the trained Pokémon goes into the Vault in place of the old one (the old row is withdrawn), so the phone
/// swaps its copy at its next Vault sync. While it trains it stays in the Vault but can't be withdrawn, traded or raised
/// with a Raid Crystal. Table chamber (vault_id, player_id, stat, started).
///
/// GET /api/chamber answers { slots, every (minutes), points, training: [{ vaultId, name, level, stat, started, evs,
/// gain, full }], pokemon: [{ vaultId, name, level, shiny, evs }] } (pokemon: the Vault Pokémon that can start; evs in the
/// order HP, Attack, Defense, Speed, Sp. Atk, Sp. Def; gain: what picking it up now adds; full: waiting adds no more).
/// POST /api/chamber/train { vaultId, stat (0-5), requestId } starts one; POST /api/chamber/{vaultId}/collect
/// { requestId } picks it up: { name, stat, gained, value, limited, evs, vaultId }.
/// </summary>
internal static class Chamber
{
    internal const int Slots = 3, Points = 4;
    internal static readonly TimeSpan Every = TimeSpan.FromMinutes(10);

    /// Whether Vault Pokémon [vaultId] is training here (it can't leave the Vault meanwhile).
    internal static bool InTraining(Db db, long vaultId) =>
        db.Number("SELECT COUNT(*) FROM chamber WHERE vault_id = $id", ("id", vaultId)) > 0;

    internal const string Busy = "It's training in the Hyperbolic Time Chamber. Pick it up there first.";

    /// The effort values earned since [training] started, before the limits.
    private static int Earned(Row training)
    {
        var started = DateTimeOffset.Parse((string)training["started"]!, CultureInfo.InvariantCulture);
        return (int)Math.Clamp(Math.Floor((DateTimeOffset.UtcNow - started) / Every) * Points, 0, Journeys.Core.Training.MostInAll);
    }

    private static string Name(PKM pokemon) =>
        pokemon.IsNicknamed ? pokemon.Nickname : SpeciesName.GetSpeciesName(pokemon.Species, (int)LanguageID.English);

    private static int[] Evs(PKM pokemon)
    {
        var evs = new int[6];
        pokemon.GetEVs(evs);
        return evs;
    }

    private static object View(Db db, long player)
    {
        var training = db.Rows("""
            SELECT c.vault_id, c.stat, c.started, v.data FROM chamber c JOIN vault v ON v.id = c.vault_id
            WHERE c.player_id = $player ORDER BY c.started
            """, ("player", player)).Select(row =>
        {
            var pokemon = Vault.Pokemon(row);
            var stat = (int)(long)row["stat"]!;
            var gain = Journeys.Core.Training.Raise(pokemon, stat, Earned(row)).Gained;
            var most = Journeys.Core.Training.Raise(pokemon, stat, Journeys.Core.Training.MostInAll).Gained;
            return new
            {
                vaultId = row["vaultId"], name = Name(pokemon), level = pokemon.CurrentLevel, stat, started = row["started"],
                evs = Evs(pokemon), gain, full = gain >= most,
            };
        }).ToList();
        var pokemon = new List<object>();
        foreach (var row in db.Rows("""
            SELECT id, data FROM vault WHERE player_id = $player AND state = 'stored' AND removed = 0 AND data IS NOT NULL
            AND id NOT IN (SELECT vault_id FROM chamber) ORDER BY id
            """, ("player", player)))
        {
            PKM entity;
            try { entity = Vault.Pokemon(row); }
            catch (ApiError) { continue; }
            if (!Journeys.Core.Training.CanTrain(entity)) continue;
            pokemon.Add(new { vaultId = row["id"], name = Name(entity), level = entity.CurrentLevel, shiny = entity.IsShiny, evs = Evs(entity) });
        }
        return new { slots = Slots, every = (int)Every.TotalMinutes, points = Points, training, pokemon };
    }

    internal static void Map(RouteGroupBuilder api)
    {
        api.MapGet("/chamber", (HttpContext context, Db db) => Results.Ok(View(db, PlayerId(context))));

        api.MapPost("/chamber/train", async (HttpContext context, Db db) =>
        {
            var body = await Body(context.Request, "vaultId", "stat", "requestId");
            return Change(db, context, body, _ =>
            {
                var player = PlayerId(context);
                var vaultId = Integer(body, "vaultId", 1);
                var stat = (int)Integer(body, "stat", 0, 5);
                var row = db.Row("SELECT * FROM vault WHERE id = $id AND player_id = $player AND state = 'stored' AND removed = 0",
                    ("id", vaultId), ("player", player)) ?? throw new ApiError(404, "That Pokémon isn't in your Vault.");
                if (InTraining(db, vaultId)) throw new ApiError(409, "It's already training.");
                if (db.Number("SELECT COUNT(*) FROM chamber WHERE player_id = $player", ("player", player)) >= Slots)
                    throw new ApiError(409, $"The Chamber has room for {Slots} of your Pokémon at a time.");
                var pokemon = Vault.Pokemon(row);
                if (!Journeys.Core.Training.CanTrain(pokemon)) throw new ApiError("The Hyperbolic Time Chamber trains Pokémon from Gen 3 games on.");
                var (_, most, limited) = Journeys.Core.Training.Raise(pokemon, stat, Journeys.Core.Training.MostInAll);
                if (most == 0)
                    throw new ApiError(409, limited
                        ? $"Its {Journeys.Core.RaidPokemon.Stats[stat]} can't train further until it gains a level on a journey."
                        : $"Its {Journeys.Core.RaidPokemon.Stats[stat]} can't train any further.");
                db.Execute("INSERT INTO chamber (vault_id, player_id, stat, started) VALUES ($id, $player, $stat, $now)",
                    ("id", vaultId), ("player", player), ("stat", stat), ("now", Db.Now()));
                return View(db, player);
            });
        });

        api.MapPost("/chamber/{id}/collect", async (string id, HttpContext context, Db db) =>
        {
            var body = await Body(context.Request, "requestId");
            return Change(db, context, body, _ =>
            {
                var player = PlayerId(context);
                var vaultId = Id(id);
                var training = db.Row("SELECT * FROM chamber WHERE vault_id = $id AND player_id = $player", ("id", vaultId), ("player", player))
                    ?? throw new ApiError(404, "That Pokémon isn't training here.");
                db.Execute("DELETE FROM chamber WHERE vault_id = $id", ("id", vaultId));
                var row = db.Row("SELECT * FROM vault WHERE id = $id AND player_id = $player AND state = 'stored' AND removed = 0",
                    ("id", vaultId), ("player", player));
                // Taken out of the Vault meanwhile (by the server's staff): nothing to train.
                if (row is null) return new { name = "", stat = "", gained = 0, value = 0, limited = false, evs = new int[6], vaultId = (object?)null };
                var pokemon = Vault.Pokemon(row);
                var stat = (int)(long)training["stat"]!;
                var (trained, gained, limited) = Journeys.Core.Training.Raise(pokemon, stat, Earned(training));
                object? kept = vaultId;
                if (gained > 0)
                {
                    db.Execute("UPDATE vault SET state = 'withdrawn' WHERE id = $id", ("id", vaultId));
                    kept = Vault.Deposit(db, player, Vault.Data(trained), "Chamber")["id"];
                }
                var evs = Evs(trained);
                return new { name = Name(trained), stat = Journeys.Core.RaidPokemon.Stats[stat], gained, value = evs[stat], limited, evs, vaultId = kept };
            });
        });
    }
}
