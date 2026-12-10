using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Journeys.Server;

/// <summary>
/// Battles between two players, after one accepts the other's battle request. The server referees them: it plays the
/// battle itself (ServerBattles.cs, kind pvp) and its result is the one kept, so neither phone can fake a win. The
/// requester is side 0 (p1), the one who accepted side 1 (p2). For now every battle is a casual Random Singles battle.
///
/// The live connection sends both players battle_start { battle, format, seed, side, players, refereed } (the seed
/// only for a relayed battle). Choices go over HTTP, which keeps working while the battle screen is open: POST
/// /api/battles/{id}/choice { turn, choice, check } adds a choice (turn counts this player's choices from 1); the server
/// plays it first and refuses (400) one its battle can't take. The phone draws the server's own view (the hub's battle
/// screen): GET /api/battles/{id}/view?after=n waits up to 25 seconds for this player's new views after n and answers
/// { side, views: [{ lines, steps, state }], next, end }, the same lines, steps and state as a Dome battle on the
/// server; end is the end event once the battle is over.
/// GET /api/battles/{id}/events?after=n waits up to 25 seconds for events after n (choices from either side, the end),
/// for a relayed battle's own copy on the phone (the Battle Dome's WebView page, from the seed); there check is a hash
/// of its battle log, so a phone that drifted out of step is noticed. POST /api/battles/{id}/result is still taken but
/// changes nothing while the server referees.
/// POST /api/battles/{id}/forfeit gives up. A side with no choice for three minutes loses. Results are kept in the
/// battles table (and the whole battle in server_battles). The end event is { type: "end", winner, reason,
/// battlePoints }: what the winner earned, only for a refereed battle from matchmaking (BattlePoints.cs).
///
/// Without the battle service (no Node or battle-service.js on the server) battles are only relayed, refereed = false,
/// and a result is kept when both phones report the same one.
/// </summary>
sealed partial class Live
{
    private sealed class Battle(string id, long[] players, string[] names, int[] seed)
    {
        public string Id { get; } = id;
        public long[] Players { get; } = players;
        public string[] Names { get; } = names;
        public int[] Seed { get; } = seed;
        public readonly List<object> Events = [];
        public readonly int[] Turns = [0, 0];
        public readonly string?[] Results = [null, null];
        public readonly string?[] Checks = [null, null];
        public DateTime LastChoice = DateTime.UtcNow;
        public string Format = BattleFormat;  // random_singles, or open_singles with chosen teams (level 50)
        public bool Refereed;
        public bool Matchmade;  // paired by the Stadium's matchmaking, not a battle request
        public bool Ended;
        public object? End;
        public TaskCompletionSource Changed = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public int Side(long player) => Array.IndexOf(Players, player);

        public void Add(object e)
        {
            lock (this)
            {
                Events.Add(e);
                var changed = Changed;
                Changed = new(TaskCreationOptions.RunContinuationsAsynchronously);
                changed.TrySetResult();
            }
        }
    }

    private const string BattleFormat = "random_singles";
    private static readonly TimeSpan ChoiceTimeout = TimeSpan.FromMinutes(3);
    private readonly ConcurrentDictionary<string, Battle> battles = new();
    private ServerBattles? referee;

    /// The server's battle referee (Program.cs sets it); battles started without one are only relayed.
    internal ServerBattles? Referee
    {
        get => referee;
        set
        {
            referee = value;
            // The referee ended it by itself (its battle process stopped, or nobody chose for a long while).
            value?.OnEnd("pvp", (_, ending) =>
            {
                if (battles.TryGetValue(ending.Battle, out var battle)) EndBattle(battle, ending.Winner, ending.Outcome, ending.Reason);
                return null;
            });
        }
    }

    /// [teams]: each side's chosen team (matchmaking's open playlist, BattleTeams.cs); only the referee plays those.
    /// [matchmade]: the Stadium's matchmaking paired them, so a win earns Battle Points.
    private async Task StartBattle(Client from, Client to, JsonObject[]? teams = null, bool matchmade = false)
    {
        LeaveQueue(from.Id, to.Id);
        if (teams is not null && referee is not { Available: true })
        {
            foreach (var client in new[] { from, to }) await Send(client, new { type = "error", error = "Team battles need the server's battle service." });
            return;
        }
        foreach (var old in battles.Values.Where(b => !b.Ended && (b.Players.Contains(from.Id) || b.Players.Contains(to.Id))))
            EndBattle(old, null, "abandoned", "A new battle started.");
        var seed = Enumerable.Range(0, 4).Select(_ => RandomNumberGenerator.GetInt32(0x10000)).ToArray();
        var battle = new Battle(Guid.NewGuid().ToString("N")[..12], [from.Id, to.Id], [from.Name, to.Name], seed);
        if (teams is not null) battle.Format = "open_singles";
        battle.Matchmade = matchmade;
        if (referee is { Available: true })
        {
            try
            {
                await referee.StartPvp(battle.Id, battle.Players, battle.Names, seed, teams);
                battle.Refereed = true;
            }
            catch (ApiError error) when (teams is null) { logger.LogWarning("Battle {Battle} is only relayed: {Error}", battle.Id, error.Message); }
            catch (ApiError error)
            {
                foreach (var client in new[] { from, to }) await Send(client, new { type = "error", error = $"The battle couldn't start: {error.Message}" });
                return;
            }
        }
        battles[battle.Id] = battle;
        for (var side = 0; side < 2; side++)
            await Send(side == 0 ? from : to, new
            {
                type = "battle_start", battle = battle.Id, format = battle.Format, seed = battle.Refereed ? null : seed, side, refereed = battle.Refereed,
                players = new[] { new { id = from.Id, name = from.Name }, new { id = to.Id, name = to.Name } }
            });
        logger.LogInformation("Battle {Battle} started: {A} vs {B}{Refereed}", battle.Id, from.Name, to.Name, battle.Refereed ? " (refereed)" : "");
    }

    /// [outcome] for the referee's record: won, lost or draw (for side 0), forfeit, timeout or abandoned.
    private void EndBattle(Battle battle, int? winner, string outcome, string reason)
    {
        lock (battle) { if (battle.Ended) return; battle.Ended = true; }
        if (battle.Refereed && referee is not null) _ = referee.EndPvp(battle.Id, winner, outcome, reason);
        long battlePoints = 0;
        using (var db = new Db(connectionString))
            db.Write(() =>
            {
                // Only the server's own result earns Battle Points, and only from matchmaking (BattlePoints.cs).
                if (battle.Refereed && battle.Matchmade && winner is int side && outcome != "abandoned")
                {
                    var (won, lost) = (battle.Players[side], battle.Players[1 - side]);
                    battlePoints = BattlePoints.Give(db, won, BattlePoints.ForStadiumWin(db, won, lost), "battle", $"stadium:{battle.Id}");
                }
                db.Execute("""
                    INSERT INTO battles (at, playlist, player_a, player_b, winner, rated, summary, battle_points)
                    VALUES ($at, $playlist, $a, $b, $winner, 0, $summary, $points)
                    """, ("at", Db.Now()), ("playlist", battle.Format), ("a", battle.Players[0]), ("b", battle.Players[1]),
                    ("winner", winner is null ? null : battle.Players[winner.Value]), ("summary", $"Casual battle between players: {reason}"),
                    ("points", battlePoints));
                return 0;
            });
        battle.End = new { type = "end", winner, reason, battlePoints };
        battle.Add(battle.End);
        logger.LogInformation("Battle {Battle} ended: {Reason}", battle.Id, reason);
        _ = Announce();
        _ = Task.Delay(TimeSpan.FromMinutes(10)).ContinueWith(_ => battles.TryRemove(battle.Id, out var _));
    }

    // A side that hasn't chosen for three minutes, while the other has, loses.
    private void CheckTimeout(Battle battle)
    {
        if (battle.Ended || DateTime.UtcNow - battle.LastChoice < ChoiceTimeout) return;
        int[] turns;
        lock (battle) turns = [.. battle.Turns];
        if (turns[0] == turns[1]) return;
        var slow = turns[0] < turns[1] ? 0 : 1;
        EndBattle(battle, 1 - slow, "timeout", $"{battle.Names[slow]} ran out of time.");
    }

    public static void MapBattles(WebApplication app)
    {
        var api = app.MapGroup("/api/battles");
        Battle Find(Live live, string id, HttpContext context, out int side)
        {
            if (!live.battles.TryGetValue(id, out var battle)) throw new ApiError(404, "That battle has ended.");
            side = battle.Side(GameApi.PlayerId(context));
            if (side < 0) throw new ApiError(403, "That isn't your battle.");
            return battle;
        }
        static string Text(JsonElement body, string name, int max)
        {
            var value = body.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString()! : "";
            if (value.Length > max) throw new ApiError($"{name} is too long.");
            return value;
        }
        // Waits (up to 25 seconds) until [ready] has something, for the long polls below.
        static async Task<IResult> Wait(Live live, Battle battle, HttpContext context, Func<IResult?> ready, Func<IResult> nothing)
        {
            var deadline = DateTime.UtcNow.AddSeconds(25);
            while (true)
            {
                Task changed;
                lock (battle)
                {
                    if (ready() is { } answer) return answer;
                    changed = battle.Changed.Task;
                }
                live.CheckTimeout(battle);
                var left = deadline - DateTime.UtcNow;
                if (left <= TimeSpan.Zero) return nothing();
                await Task.WhenAny(changed, Task.Delay(left < TimeSpan.FromSeconds(5) ? left : TimeSpan.FromSeconds(5), context.RequestAborted));
                if (context.RequestAborted.IsCancellationRequested) return Results.Empty;
            }
        }

        api.MapPost("/{id}/choice", async (string id, HttpContext context, Live live) =>
        {
            var battle = Find(live, id, context, out var side);
            using var document = await JsonDocument.ParseAsync(context.Request.Body);
            var body = document.RootElement;
            var turn = body.TryGetProperty("turn", out var t) && t.ValueKind == JsonValueKind.Number && t.TryGetInt32(out var n) ? n : 0;
            var choice = Text(body, "choice", 200);
            var check = Text(body, "check", 64);
            if (battle.Ended) throw new ApiError(409, "The battle has ended.");
            lock (battle)
            {
                if (turn == battle.Turns[side]) return Results.Ok(new { ok = true }); // a retry of the last choice
                if (turn != battle.Turns[side] + 1) throw new ApiError(409, "That choice is out of order.");
                battle.Turns[side] = turn;
                battle.LastChoice = DateTime.UtcNow;
            }
            ServerBattles.Ending? ending = null;
            if (battle.Refereed && live.referee is not null)
            {
                // The server's battle takes the choice first; one it refuses is never passed on.
                try { ending = await live.referee.ChoosePvp(id, side, choice); }
                catch (ApiError)
                {
                    lock (battle) if (battle.Turns[side] == turn) battle.Turns[side] = turn - 1;
                    throw;
                }
            }
            battle.Add(new { type = "choice", side, turn, choice, check });
            if (ending is not null)
                live.EndBattle(battle, ending.Winner, ending.Outcome, ending.Winner is int winner ? $"{battle.Names[winner]} won" : "a draw");
            return Results.Ok(new { ok = true });
        });

        api.MapGet("/{id}/events", async (string id, int after, HttpContext context, Live live) =>
        {
            var battle = Find(live, id, context, out _);
            return await Wait(live, battle, context,
                () => battle.Events.Count > after ? Results.Ok(new { events = battle.Events.Skip(Math.Max(0, after)).ToArray(), next = battle.Events.Count }) : null,
                () => Results.Ok(new { events = Array.Empty<object>(), next = after }));
        });

        api.MapGet("/{id}/view", async (string id, int after, HttpContext context, Live live) =>
        {
            var battle = Find(live, id, context, out _);
            if (!battle.Refereed || live.referee is null) throw new ApiError(409, "The server doesn't referee this battle.");
            var player = GameApi.PlayerId(context);
            IResult Answer((int Side, JsonObject[] Views, int Next) seen) => Results.Text(new JsonObject
            {
                ["side"] = seen.Side, ["views"] = new JsonArray(seen.Views), ["next"] = seen.Next,
                ["end"] = battle.End is null ? null : JsonSerializer.SerializeToNode(battle.End),
            }.ToJsonString(), "application/json");
            // The referee forgets a battle a minute after its end; its end event is all that's left to send then.
            (int, JsonObject[], int) Seen()
            {
                try { return live.referee.Views(id, player, after); }
                catch (ApiError) when (battle.Ended) { return (battle.Side(player), [], after); }
            }
            return await Wait(live, battle, context, () =>
            {
                var seen = Seen();
                return seen.Item2.Length > 0 || battle.Ended ? Answer(seen) : null;
            }, () => Answer(Seen()));
        });

        api.MapPost("/{id}/result", async (string id, HttpContext context, Live live) =>
        {
            var battle = Find(live, id, context, out var side);
            using var document = await JsonDocument.ParseAsync(context.Request.Body);
            var body = document.RootElement;
            var winner = body.TryGetProperty("winner", out var w) && w.ValueKind == JsonValueKind.Number ? w.GetInt32() : (int?)null;
            if (winner is not (null or 0 or 1)) throw new ApiError("winner is 0, 1 or null.");
            var check = Text(body, "check", 64);
            // The server's own battle decides a refereed battle's result.
            if (battle.Refereed) return Results.Ok(new { ok = true });
            bool agreed, disagreed;
            lock (battle)
            {
                battle.Results[side] = winner?.ToString() ?? "draw";
                battle.Checks[side] = check;
                agreed = battle.Results[0] is not null && battle.Results[0] == battle.Results[1] && battle.Checks[0] == battle.Checks[1];
                disagreed = battle.Results[0] is not null && battle.Results[1] is not null && !agreed;
            }
            var outcome = winner is null ? "draw" : winner == 0 ? "won" : "lost";
            if (agreed) live.EndBattle(battle, winner, outcome, winner is null ? "a draw" : $"{battle.Names[winner.Value]} won");
            else if (disagreed) live.EndBattle(battle, null, "void", "the two phones disagreed, so no result was kept");
            return Results.Ok(new { ok = true });
        });

        api.MapPost("/{id}/forfeit", async (string id, HttpContext context, Live live) =>
        {
            var battle = Find(live, id, context, out var side);
            var reason = $"{battle.Names[side]} forfeited";
            // Played first, so both screens show the forfeit before the end.
            if (battle.Refereed && live.referee is not null) await live.referee.EndPvp(id, 1 - side, "forfeit", reason);
            live.EndBattle(battle, 1 - side, "forfeit", reason);
            return Results.Ok(new { ok = true });
        });
    }
}
