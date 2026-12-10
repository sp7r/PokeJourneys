using PKHeX.Core;
using static Journeys.Server.AdminApi;
using static Journeys.Server.GameApi;
using Row = System.Collections.Generic.Dictionary<string, object?>;

namespace Journeys.Server;

/// <summary>
/// The Move Tutor's house (the PhotoShop on the island): the move reminder (¥<see cref="ReminderPrice"/> a move) and the
/// move tutor (¥<see cref="TutorPrice"/>) teach a player's Vault Pokémon moves it could legally have learned
/// (Journeys.Core.MoveTutor). The taught Pokémon goes into the Vault in place of the old one (the old row withdrawn), so
/// the phone swaps its copy at its next Vault sync. A Pokémon training in the Hyperbolic Time Chamber can't be taught.
///
/// GET /api/tutor answers { reminderPrice, tutorPrice, money, pokemon: [{ vaultId, name, level, moves }] }; GET
/// /api/tutor/{vaultId} answers { vaultId, name, level, moves: [{ id, name }] (four slots, id 0 when empty), reminder,
/// tutor: [{ id, name }] }; POST /api/tutor/teach { vaultId, kind (reminder or tutor), move, slot (0-3), requestId } pays
/// and teaches: { name, learned, forgot, money, vaultId }.
/// </summary>
internal static class MoveTutors
{
    internal const long ReminderPrice = 1_000, TutorPrice = 5_000;

    private static string Name(PKM pokemon) =>
        pokemon.IsNicknamed ? pokemon.Nickname : SpeciesName.GetSpeciesName(pokemon.Species, (int)LanguageID.English);

    private static Row Stored(Db db, long player, long vaultId) =>
        db.Row("SELECT * FROM vault WHERE id = $id AND player_id = $player AND state = 'stored' AND removed = 0 AND data IS NOT NULL",
            ("id", vaultId), ("player", player)) ?? throw new ApiError(404, "That Pokémon isn't in your Vault.");

    internal static void Map(RouteGroupBuilder api)
    {
        api.MapGet("/tutor", (HttpContext context, Db db) =>
        {
            var player = PlayerId(context);
            var pokemon = new List<object>();
            foreach (var row in db.Rows("""
                SELECT id, data FROM vault WHERE player_id = $player AND state = 'stored' AND removed = 0 AND data IS NOT NULL
                AND id NOT IN (SELECT vault_id FROM chamber) ORDER BY id
                """, ("player", player)))
            {
                PKM entity;
                try { entity = Vault.Pokemon(row); }
                catch (ApiError) { continue; }
                pokemon.Add(new
                {
                    vaultId = row["id"], name = Name(entity), level = entity.CurrentLevel,
                    moves = entity.Moves.Where(move => move > 0).Select(move => Journeys.Core.MoveTutor.MoveName(move)).ToArray(),
                });
            }
            return Results.Ok(new { reminderPrice = ReminderPrice, tutorPrice = TutorPrice, money = db.Player(player)["money"], pokemon });
        });

        api.MapGet("/tutor/{id}", (string id, HttpContext context, Db db) =>
        {
            var player = PlayerId(context);
            var vaultId = Id(id);
            if (Chamber.InTraining(db, vaultId)) throw new ApiError(409, Chamber.Busy);
            var pokemon = Vault.Pokemon(Stored(db, player, vaultId));
            object Moves(string kind) => Journeys.Core.MoveTutor.Moves(pokemon, kind)
                .Select(move => new { id = move, name = Journeys.Core.MoveTutor.MoveName(move) }).ToArray();
            return Results.Ok(new
            {
                vaultId, name = Name(pokemon), level = pokemon.CurrentLevel,
                moves = pokemon.Moves.Select(move => new { id = (int)move, name = Journeys.Core.MoveTutor.MoveName(move) }).ToArray(),
                reminder = Moves(Journeys.Core.MoveTutor.Reminder), tutor = Moves(Journeys.Core.MoveTutor.Tutor),
            });
        });

        api.MapPost("/tutor/teach", async (HttpContext context, Db db) =>
        {
            var body = await Body(context.Request, "vaultId", "kind", "move", "slot", "requestId");
            return Change(db, context, body, requestId =>
            {
                var player = PlayerId(context);
                var vaultId = Integer(body, "vaultId", 1);
                var kind = Text(body, "kind");
                var move = (int)Integer(body, "move", 1, 1000);
                var slot = (int)Integer(body, "slot", 0, 3);
                var price = kind switch
                {
                    Journeys.Core.MoveTutor.Reminder => ReminderPrice,
                    Journeys.Core.MoveTutor.Tutor => TutorPrice,
                    _ => throw new ApiError("Choose the move reminder or the move tutor."),
                };
                if (Chamber.InTraining(db, vaultId)) throw new ApiError(409, Chamber.Busy);
                var old = Stored(db, player, vaultId);
                var pokemon = Vault.Pokemon(old);
                var money = (long)db.Player(player)["money"]!;
                if (money < price) throw new ApiError($"That costs ¥{price:N0}, and you have ¥{money:N0}.");
                var forgot = Journeys.Core.MoveTutor.MoveName(pokemon.Moves[slot]);
                PKM taught;
                try { taught = Journeys.Core.MoveTutor.Teach(pokemon, move, slot, kind); }
                catch (Journeys.Core.JourneysException error) { throw new ApiError(error.Message); }
                db.Execute("UPDATE vault SET state = 'withdrawn' WHERE id = $id", ("id", vaultId));
                var row = Vault.Deposit(db, player, Vault.Data(taught), "Move Tutor");
                db.Execute("UPDATE players SET money = money - $price WHERE id = $id", ("price", price), ("id", player));
                var learned = Journeys.Core.MoveTutor.MoveName(move);
                db.Ledger(player, "buy", null, 0, -price, requestId, $"move {kind}: {learned}");
                return new { name = Name(taught), learned, forgot, money = money - price, vaultId = row["id"] };
            });
        });
    }
}
