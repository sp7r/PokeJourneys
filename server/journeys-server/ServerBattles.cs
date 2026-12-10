using System.Collections.Concurrent;
using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Journeys.Server;

/// <summary>
/// Battles the server referees: the server runs the battle itself, with the Battle Dome's engine (tools/battle, the
/// battle service bundled by tools/battle/qjs/build.mjs) in one Node process, so a phone only sends its choices and
/// draws what comes back. The seed, the other side's team and the computer's choices never leave the server, and the
/// result is the server's own, so a modified app can't fake a win or a raid's damage, see hidden information, predict
/// luck or retry until it wins. Every battle is kept in server_battles with its seed, setup and choices, so any result
/// can be replayed and checked (tools/battle/test/replay-check.mjs). If the battle process stops, its battles end
/// without a result ("void").
///
/// Three kinds:
/// - dome, against the computer in a Random Battle format. POST /api/dome/start { format?, team? } starts one (ending
///   this player's unfinished battle against the computer as a loss) and answers { battle, lines, steps, state }. With
///   team (BattleTeams.cs: a rental or Vault team) it's Open Singles at level 50 against a rental team.
///   A win gives one Experience and Battle Points (BattlePoints.cs: two with a chosen team), both times a running bonus
///   event's multiplier (Events.MoneyBonus), for at most <see cref="MaxRewardedWinsPerHour"/> wins an hour.
/// - raid, against a raid's boss (Raids.cs starts it with <see cref="StartRaid"/>); the computer plays it with the
///   hard skill. Answers add damage (0-100, the boss's HP taken), and the end goes to <see cref="OnEnd"/>'s handler, where
///   Raids.cs records the damage and rewards.
/// - pvp, between two players (Battles.cs starts it when a battle request is accepted and passes on their choices);
///   each side gets only its own view, and the server's result is the one kept.
/// For dome and raid battles: POST /api/dome/{id}/choice { choice, sequence } plays a turn and answers the same, plus
/// result { outcome, experience, battlePoints, reason, details } when the battle ends (details: a raid's damage and rewards); POST
/// /api/dome/{id}/forfeit gives up; GET
/// /api/dome/{id} answers the current state (after a reconnect). lines are this player's private protocol channel,
/// steps the same as screen steps (tools/battle/qjs/storyboard.mjs) and state what the menus are built from. A battle
/// with no choice for <see cref="IdleLimit"/> is lost.
///
/// Options: --battle-node=&lt;node&gt; (default node on the PATH) and --battle-service=&lt;battle-service.js&gt; (default
/// battle/battle-service.js beside the server, then app/build/generated/battleService/battle-service.js in the
/// repository it runs from). Without the service these endpoints answer 503, and battles between players are relayed
/// without a referee as before.
/// </summary>
sealed partial class ServerBattles : IDisposable
{
    internal const int MaxRewardedWinsPerHour = 30;
    internal static readonly TimeSpan IdleLimit = TimeSpan.FromMinutes(10);
    // The Dome's Random Battle formats: both teams come from the seed, so the server needs nothing from the phone.
    private static readonly Dictionary<string, string> Formats = new()
    {
        ["gen7randombattle"] = "practice", ["gen7randomdoubles"] = "practice_doubles", ["gen6randomtriples"] = "practice_triples",
    };
    private static readonly Regex Choice = new("^[a-z0-9 ,-]{1,80}$");

    /// How a battle ended, for whoever started it: [Winner] is the winning side of a pvp battle (null for none), and
    /// [Damage] a raid's (0-100). [Tag] is what the starter gave (a raid's event id).
    internal sealed record Ending(string Battle, string Kind, string Tag, long[] Players, string Outcome, int? Winner, int Damage, string Reason);

    private sealed class Entry(string id, string kind, long[] players, string format, string skill, string tag, long generation)
    {
        public string Id { get; } = id;
        public string Kind { get; } = kind;
        public long[] Players { get; } = players;
        public string Format { get; } = format;
        public string Skill { get; } = skill;
        public string Tag { get; } = tag;
        public long Generation { get; } = generation;
        public readonly List<string> Choices = [];
        // A pvp battle's views for each side, in order: what that side's screen plays.
        public readonly List<JsonObject>[] Views = [[], []];
        public readonly SemaphoreSlim Gate = new(1, 1);
        public DateTime LastActive = DateTime.UtcNow;
        public int Damage;
        public bool Ended;
        public int Side(long player) => Array.IndexOf(Players, player);
    }

    private readonly string connectionString;
    private readonly ILogger logger;
    private readonly Worker worker;
    private readonly ConcurrentDictionary<string, Entry> battles = new();
    private readonly Timer sweep;

    /// Raised once when a pvp or raid battle ends, however it ends.
    private readonly ConcurrentDictionary<string, Func<Db, Ending, JsonNode?>> endings = new();

    /// Who records the end of a [kind] of battle (pvp: Battles.cs, raid: Raids.cs), once, however it ends. What the
    /// handler answers goes to the phone as the battle's result.details.
    public void OnEnd(string kind, Func<Db, Ending, JsonNode?> handler) => endings[kind] = handler;

    public ServerBattles(string connectionString, string node, string? script, ILogger<ServerBattles> logger)
    {
        this.connectionString = connectionString;
        this.logger = logger;
        worker = new Worker(node, script, logger);
        using (var db = new Db(connectionString))
        {
            db.Execute("""
                CREATE TABLE IF NOT EXISTS server_battles (
                    id TEXT PRIMARY KEY NOT NULL, player_id INTEGER NOT NULL REFERENCES players(id),
                    opponent_id INTEGER REFERENCES players(id),
                    kind TEXT NOT NULL CHECK(kind IN ('dome','raid','pvp')), format TEXT NOT NULL, skill TEXT NOT NULL,
                    seed TEXT NOT NULL CHECK(json_valid(seed)), setup TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(setup)),
                    tag TEXT NOT NULL DEFAULT '', choices TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(choices)),
                    started TEXT NOT NULL, ended TEXT, turns INTEGER NOT NULL DEFAULT 0,
                    result TEXT CHECK(result IN ('won','lost','draw','forfeit','timeout','abandoned','void')),
                    winner INTEGER, damage INTEGER NOT NULL DEFAULT 0, experience INTEGER NOT NULL DEFAULT 0, reason TEXT NOT NULL DEFAULT '',
                    battle_points INTEGER NOT NULL DEFAULT 0
                );
                CREATE INDEX IF NOT EXISTS server_battles_player ON server_battles(player_id, started DESC);
                """);
            if (!db.Rows("PRAGMA table_info(server_battles)").Any(row => (string)row["name"]! == "battle_points"))
                db.Execute("ALTER TABLE server_battles ADD COLUMN battle_points INTEGER NOT NULL DEFAULT 0");
            // Battles that were being played when the server stopped can't be finished.
            db.Execute("UPDATE server_battles SET ended = $now, result = 'void', reason = 'The server restarted.' WHERE ended IS NULL", ("now", Db.Now()));
        }
        sweep = new Timer(_ => Sweep(), null, TimeSpan.FromMinutes(1), TimeSpan.FromMinutes(1));
    }

    public bool Available => worker.Available;

    /// The battle service beside the server, or the repository's build of it when the server runs from the repository.
    internal static string? FindService(string? given)
    {
        if (given is not null) return File.Exists(given) ? Path.GetFullPath(given) : throw new ArgumentException($"--battle-service: {given} doesn't exist.");
        var beside = Path.Combine(AppContext.BaseDirectory, "battle", "battle-service.js");
        if (File.Exists(beside)) return beside;
        for (var folder = new DirectoryInfo(Directory.GetCurrentDirectory()); folder is not null; folder = folder.Parent)
        {
            var built = Path.Combine(folder.FullName, "app", "build", "generated", "battleService", "battle-service.js");
            if (File.Exists(built)) return built;
        }
        return null;
    }

    public void Dispose()
    {
        sweep.Dispose();
        worker.Dispose();
    }

    // Starting ----------------------------------------------------------------------------------------------------

    private static int[] NewSeed() => Enumerable.Range(0, 4).Select(_ => RandomNumberGenerator.GetInt32(0x10000)).ToArray();
    private static string NewId() => Convert.ToHexString(RandomNumberGenerator.GetBytes(12)).ToLowerInvariant();

    private string Name(long player)
    {
        using var db = new Db(connectionString);
        return (string)db.Player(player)["name"]!;
    }

    /// A player has one battle against the computer at a time (Dome or raid): starting another loses the old one.
    private async Task EndSolo(long player)
    {
        foreach (var old in battles.Values.Where(b => b.Kind != "pvp" && b.Players[0] == player && !b.Ended).ToList())
            await Finish(old, "abandoned", "A new battle was started.");
    }

    private async Task<JsonObject> Begin(string kind, string id, long[] players, string format, string skill, string tag, int[] seed, JsonObject command, JsonObject setup)
    {
        command["id"] = id;
        command["seed"] = new JsonArray(seed.Select(value => (JsonNode)value).ToArray());
        var reply = await worker.Send(command);
        var entry = new Entry(id, kind, players, format, skill, tag, worker.Generation);
        Record(entry, reply);
        battles[id] = entry;
        using (var db = new Db(connectionString))
            db.Execute("""
                INSERT INTO server_battles (id, player_id, opponent_id, kind, format, skill, seed, setup, tag, started)
                VALUES ($id, $player, $opponent, $kind, $format, $skill, $seed, $setup, $tag, $now)
                """, ("id", id), ("player", players[0]), ("opponent", players.Length > 1 ? players[1] : null), ("kind", kind), ("format", format),
                ("skill", skill), ("seed", JsonSerializer.Serialize(seed)), ("setup", setup.ToJsonString()), ("tag", tag), ("now", Db.Now()));
        logger.LogInformation("Server battle {Battle} started: {Kind} {Format}, players {Players}", id, kind, format, string.Join(", ", players));
        reply["battle"] = id;
        return reply;
    }

    /// A chosen team's battles: Open Singles, every Pokémon at level 50 (tools/battle/formats.mjs).
    internal const string TeamFormat = "gen7opensingles50";

    private async Task<JsonObject> Start(long player, string format, JsonObject? team)
    {
        string? mode;
        if (team is not null)
        {
            (format, mode) = (TeamFormat, "practice");
            await CheckTeam(team);
        }
        else if (!Formats.TryGetValue(format, out mode)) throw new ApiError("Choose a Random Battle format.");
        await EndSolo(player);
        // The server picks the computer's skill; the phone has no say in it.
        const string skill = "normal";
        var command = new JsonObject { ["cmd"] = "dome", ["mode"] = mode, ["format"] = format, ["name"] = Name(player), ["ai"] = skill };
        var setup = new JsonObject();
        if (team is not null) (command["team"], setup["team"]) = (team.DeepClone(), team.DeepClone());
        return await Begin("dome", NewId(), [player], format, skill, "", NewSeed(), command, setup);
    }

    /// A battle against a raid's boss (Raids.cs), played by the computer with the hard skill. [tag] comes back in
    /// <see cref="OnEnd"/> (the raid's id). Answers as /api/dome/start does, plus damage; the phone then plays it
    /// with /api/dome/{battle}/choice.
    public async Task<JsonObject> StartRaid(long player, string tag, string species, int level, int hpMultiplier)
    {
        if (!Available) throw new ApiError(503, "Battles are unavailable on this server.");
        await EndSolo(player);
        var boss = new JsonObject { ["species"] = species, ["level"] = level, ["hpMultiplier"] = hpMultiplier };
        const string skill = "hard";
        return await Begin("raid", NewId(), [player], "gen7raid", skill, tag, NewSeed(),
            new JsonObject { ["cmd"] = "raid", ["boss"] = boss.DeepClone(), ["trainer"] = Name(player), ["ai"] = skill }, new JsonObject { ["boss"] = boss });
    }

    /// A battle between two players (Battles.cs), [players] in side order, from Live's [seed]: Random Singles, or with
    /// [teams] (each side's, BattleTeams.cs) Open Singles at level 50.
    public async Task StartPvp(string id, long[] players, string[] names, int[] seed, JsonObject[]? teams = null)
    {
        var people = new JsonArray(names.Select(name => (JsonNode)new JsonObject { ["name"] = name }).ToArray());
        var command = new JsonObject { ["cmd"] = "pvp", ["players"] = people.DeepClone() };
        var setup = new JsonObject { ["players"] = people };
        if (teams is not null)
            (command["teams"], setup["teams"]) = (new JsonArray(teams.Select(team => team.DeepClone()).ToArray()), new JsonArray(teams.Select(team => team.DeepClone()).ToArray()));
        await Begin("pvp", id, players, teams is null ? "gen7randombattle" : TeamFormat, "", "", seed, command, setup);
    }

    // Playing -----------------------------------------------------------------------------------------------------

    /// Keeps what an answer tells about the battle: a pvp battle's views for each side, a raid's damage.
    private static void Record(Entry entry, JsonObject reply)
    {
        if (reply["views"] is JsonArray views)
            lock (entry.Views)
                for (var side = 0; side < 2 && side < views.Count; side++)
                {
                    var view = (JsonObject)views[side]!.DeepClone();
                    // The other side's choice alone changes nothing for this one (only the choice count): left out, so
                    // its screen doesn't ask for a turn it already chose.
                    if (view["lines"] is JsonArray { Count: 0 } && entry.Views[side].Count > 0 && SameState(entry.Views[side][^1], view)) continue;
                    entry.Views[side].Add(view);
                }
        if (reply["damage"] is JsonValue damage) entry.Damage = damage.GetValue<int>();
    }

    private static bool SameState(JsonObject before, JsonObject now)
    {
        static string Without(JsonObject view)
        {
            var state = (JsonObject)view["state"]!.DeepClone();
            state.Remove("sequence");
            return state.ToJsonString();
        }
        return Without(before) == Without(now);
    }

    private Entry Find(string id)
    {
        if (!battles.TryGetValue(id, out var entry)) throw new ApiError(404, "That battle has ended.");
        if (entry.Generation != worker.Generation)
        {
            _ = Finish(entry, "void", "The battle was interrupted on the server.");
            throw new ApiError(409, "The battle was interrupted on the server. Start a new one.");
        }
        return entry;
    }

    /// A player's own battle against the computer.
    private Entry Solo(long player, string id)
    {
        var entry = Find(id);
        if (entry.Kind == "pvp" || entry.Players[0] != player) throw new ApiError(403, "That isn't your battle.");
        return entry;
    }

    /// Sends one command for a battle, one at a time; [choice] is kept with the battle once the service accepts it.
    /// A battle against the computer refuses a second command while one is played; a pvp battle queues it.
    private async Task<JsonObject> Send(Entry entry, JsonObject command, string? choice)
    {
        if (entry.Kind == "pvp") await entry.Gate.WaitAsync();
        else if (!await entry.Gate.WaitAsync(0)) throw new ApiError(409, "That turn is still being played.");
        try
        {
            if (entry.Ended) throw new ApiError(409, "This battle has finished.");
            command["id"] = entry.Id;
            var reply = await worker.Send(command);
            entry.LastActive = DateTime.UtcNow;
            if (choice is not null) lock (entry.Choices) entry.Choices.Add(choice);
            Record(entry, reply);
            return reply;
        }
        finally { entry.Gate.Release(); }
    }

    private async Task<JsonObject> Play(long player, string id, JsonObject command, string? choice = null, string? outcomeIfEnded = null)
    {
        var entry = Solo(player, id);
        var reply = await Send(entry, command, choice);
        reply["battle"] = id;
        var state = reply["state"]!.AsObject();
        if (state["ended"]?.GetValue<bool>() == true)
        {
            var outcome = outcomeIfEnded ?? (state["won"]?.GetValue<bool>() == true ? "won" : state["drawn"]?.GetValue<bool>() == true ? "draw" : "lost");
            reply["result"] = await Finish(entry, outcome, "", state["turn"]?.GetValue<int>() ?? 0);
        }
        return reply;
    }

    private Task<JsonObject> Choose(long player, string id, string choice, int sequence)
    {
        if (!Choice.IsMatch(choice)) throw new ApiError("That choice can't be read.");
        return Play(player, id, new JsonObject { ["cmd"] = "choose", ["choice"] = choice, ["sequence"] = sequence }, choice);
    }

    private Entry Pvp(string id)
    {
        var entry = Find(id);
        if (entry.Kind != "pvp") throw new ApiError(404, "That battle has ended.");
        return entry;
    }

    /// Whether the server referees this battle between players (it does unless the battle service is missing).
    public bool Referees(string id) => battles.TryGetValue(id, out var entry) && entry.Kind == "pvp";

    /// One side's choice in a pvp battle, refused (400) when the battle can't take it. Answers the ending when this
    /// choice finished the battle.
    public async Task<Ending?> ChoosePvp(string id, int side, string choice)
    {
        var entry = Pvp(id);
        if (!Choice.IsMatch(choice)) throw new ApiError("That choice can't be read.");
        var reply = await Send(entry, new JsonObject { ["cmd"] = "choose", ["side"] = side, ["choice"] = choice }, $"{side}:{choice}");
        var state = reply["views"]![0]!["state"]!.AsObject();
        if (state["ended"]?.GetValue<bool>() != true) return null;
        var won = state["won"]?.GetValue<bool>() == true;
        var drawn = state["drawn"]?.GetValue<bool>() == true;
        return await End(entry, drawn ? "draw" : won ? "won" : "lost", drawn ? null : won ? 0 : 1, "", state["turn"]?.GetValue<int>() ?? 0);
    }

    /// Ends a pvp battle the way Battles.cs decided (a forfeit, a timeout, a new battle). A forfeit is played, so both
    /// screens show it.
    public async Task EndPvp(string id, int? winner, string outcome, string reason)
    {
        if (!battles.TryGetValue(id, out var entry) || entry.Ended) return;
        if (outcome == "forfeit" && winner is int side && entry.Generation == worker.Generation)
        {
            try { await Send(entry, new JsonObject { ["cmd"] = "forfeit", ["side"] = 1 - side }, $"{1 - side}:forfeit"); }
            catch (ApiError) { }
        }
        await End(entry, outcome, winner, reason);
    }

    private async Task<Ending> End(Entry entry, string outcome, int? winner, string reason, int turns = -1)
    {
        // The caller passes the end on itself, after the battle's last choice.
        await Finish(entry, outcome, reason, turns, winner, notify: false);
        return new Ending(entry.Id, entry.Kind, entry.Tag, entry.Players, outcome, winner, entry.Damage, reason);
    }

    /// What one player's screen plays in a pvp battle, from view [after] on: their own lines, steps and state.
    public (int Side, JsonObject[] Views, int Next) Views(string id, long player, int after)
    {
        if (!battles.TryGetValue(id, out var entry) || entry.Kind != "pvp") throw new ApiError(404, "That battle has ended.");
        var side = entry.Side(player);
        if (side < 0) throw new ApiError(403, "That isn't your battle.");
        lock (entry.Views)
        {
            var list = entry.Views[side];
            var from = Math.Clamp(after, 0, list.Count);
            return (side, list.Skip(from).Select(view => (JsonObject)view.DeepClone()).ToArray(), list.Count);
        }
    }

    /// Records the end once: the result, the turns, the choices, and a Dome win's Experience. Forgets the battle in the
    /// service, and (unless [notify] is false) hands a pvp or raid battle's end to <see cref="OnEnd"/>'s handler, whose
    /// answer goes in result.details.
    private async Task<JsonObject> Finish(Entry entry, string outcome, string reason, int turns = -1, int? winner = null, bool notify = true)
    {
        lock (entry)
        {
            if (entry.Ended) return new JsonObject { ["outcome"] = outcome, ["experience"] = 0, ["battlePoints"] = 0, ["reason"] = reason };
            entry.Ended = true;
        }
        var experience = 0;
        long battlePoints = 0;
        string choices;
        lock (entry.Choices) choices = JsonSerializer.Serialize(entry.Choices);
        using (var db = new Db(connectionString))
        {
            if (outcome == "won" && entry.Kind == "dome")
            {
                var recent = db.Number("SELECT COUNT(*) FROM server_battles WHERE player_id = $player AND experience > 0 AND ended > $since",
                    ("player", entry.Players[0]), ("since", Db.Utc(DateTimeOffset.UtcNow.AddHours(-1))));
                if (recent < MaxRewardedWinsPerHour)
                {
                    experience = (int)Events.MoneyBonus(db);
                    var points = (entry.Format == TeamFormat ? BattlePoints.TeamWin : BattlePoints.DomeWin) * experience;
                    battlePoints = db.Write(() =>
                    {
                        db.Execute("UPDATE players SET experience = experience + $experience WHERE id = $id", ("experience", experience), ("id", entry.Players[0]));
                        return BattlePoints.Give(db, entry.Players[0], points, "battle", $"dome:{entry.Id}");
                    });
                }
                else reason = "No Experience or Battle Points: the hourly limit of rewarded wins was reached.";
            }
            db.Execute("""
                UPDATE server_battles SET ended = $now, result = $result, turns = CASE WHEN $turns >= 0 THEN $turns ELSE turns END,
                choices = $choices, winner = $winner, damage = $damage, experience = $experience, battle_points = $points, reason = $reason
                WHERE id = $id
                """, ("now", Db.Now()), ("result", outcome), ("turns", turns), ("choices", choices), ("winner", winner),
                ("damage", entry.Damage), ("experience", experience), ("points", battlePoints), ("reason", reason), ("id", entry.Id));
        }
        logger.LogInformation("Server battle {Battle} ({Kind}) ended: {Outcome}", entry.Id, entry.Kind, outcome);
        if (entry.Generation == worker.Generation)
        {
            try { await worker.Send(new JsonObject { ["cmd"] = "drop", ["id"] = entry.Id }); }
            catch (ApiError) { }
        }
        JsonNode? details = null;
        if (notify && endings.TryGetValue(entry.Kind, out var ended))
        {
            try
            {
                using var db = new Db(connectionString);
                details = ended(db, new Ending(entry.Id, entry.Kind, entry.Tag, entry.Players, outcome, winner, entry.Damage, reason));
            }
            catch (Exception error) { logger.LogError(error, "Recording the end of battle {Battle} failed", entry.Id); }
        }
        _ = Task.Delay(TimeSpan.FromMinutes(1)).ContinueWith(_ => battles.TryRemove(entry.Id, out var _));
        return new JsonObject { ["outcome"] = outcome, ["experience"] = experience, ["battlePoints"] = battlePoints, ["reason"] = reason, ["details"] = details };
    }

    /// Battles left without a choice for too long are lost (a pvp battle then ends with no winner).
    private void Sweep()
    {
        foreach (var entry in battles.Values.Where(b => !b.Ended && DateTime.UtcNow - b.LastActive > IdleLimit).ToList())
            _ = Finish(entry, "timeout", "No choice was made for ten minutes.");
    }

    public static void Map(WebApplication app)
    {
        MapTeams(app);
        var api = app.MapGroup("/api/dome");
        ServerBattles Ready(HttpContext context)
        {
            var battles = context.RequestServices.GetRequiredService<ServerBattles>();
            if (!battles.Available) throw new ApiError(503, "Battles are unavailable on this server.");
            return battles;
        }
        api.MapPost("/start", async (HttpContext context, Db db) =>
        {
            var battles = Ready(context);
            var format = "gen7randombattle";
            JsonObject? team = null;
            if (context.Request.ContentLength > 0)
            {
                var body = await AdminApi.Body(context.Request, "format", "team");
                if (body.TryGetProperty("format", out var value)) format = value.ValueKind == JsonValueKind.String ? value.GetString()! : "";
                if (body.TryGetProperty("team", out var chosen) && chosen.ValueKind != JsonValueKind.Null) team = TeamSpec(db, GameApi.PlayerId(context), chosen);
            }
            return Json(await battles.Start(GameApi.PlayerId(context), format, team));
        });
        api.MapPost("/{id}/choice", async (string id, HttpContext context) =>
        {
            var battles = Ready(context);
            var body = await AdminApi.Body(context.Request, "choice", "sequence");
            var choice = body.TryGetProperty("choice", out var c) && c.ValueKind == JsonValueKind.String ? c.GetString()! : "";
            var sequence = body.TryGetProperty("sequence", out var s) && s.ValueKind == JsonValueKind.Number && s.TryGetDouble(out var n) && n == Math.Floor(n) && n is >= 0 and <= int.MaxValue ? (int)n : -1;
            return Json(await battles.Choose(GameApi.PlayerId(context), id, choice, sequence));
        });
        api.MapPost("/{id}/forfeit", async (string id, HttpContext context) =>
        {
            var battles = Ready(context);
            return Json(await battles.Play(GameApi.PlayerId(context), id, new JsonObject { ["cmd"] = "forfeit" }, null, "forfeit"));
        });
        api.MapGet("/{id}", async (string id, HttpContext context, Db db) =>
        {
            var battles = Ready(context);
            var player = GameApi.PlayerId(context);
            if (battles.battles.TryGetValue(id, out var live) && live.Kind != "pvp" && live.Players[0] == player && !live.Ended)
            {
                var reply = await battles.Send(battles.Solo(player, id), new JsonObject { ["cmd"] = "state" }, null);
                reply["battle"] = id;
                reply["ended"] = false;
                return Json(reply);
            }
            // A finished battle: its record.
            var row = db.Row("SELECT result, experience, damage, reason, turns, ended FROM server_battles WHERE id = $id AND player_id = $player AND kind != 'pvp'", ("id", id), ("player", player));
            if (row is null || row["ended"] is null) throw new ApiError(404, "That battle has ended.");
            return Results.Ok(new { battle = id, ended = true, turns = row["turns"], damage = row["damage"], result = new { outcome = row["result"], experience = row["experience"], reason = row["reason"] } });
        });
    }

    private static IResult Json(JsonObject reply)
    {
        reply.Remove("req");
        reply.Remove("ok");
        return Results.Text(reply.ToJsonString(), "application/json", Encoding.UTF8);
    }

    // The battle process ------------------------------------------------------------------------------------------

    /// One Node process running the battle service, sent one command at a time. It is started on first use and again
    /// after it stops; each start is a new generation, and battles of an older one can't continue.
    private sealed class Worker(string node, string? script, ILogger logger) : IDisposable
    {
        private readonly SemaphoreSlim gate = new(1, 1);
        private Process? process;
        private long generation;
        public bool Available => script is not null;
        public long Generation => Interlocked.Read(ref generation);

        public async Task<JsonObject> Send(JsonObject command)
        {
            await gate.WaitAsync();
            try
            {
                var running = Running();
                await running.StandardInput.WriteLineAsync(command.ToJsonString());
                await running.StandardInput.FlushAsync();
                using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
                string? line;
                try { line = await running.StandardOutput.ReadLineAsync(timeout.Token); }
                catch (OperationCanceledException) { line = null; }
                if (line is null)
                {
                    Stop("it stopped answering");
                    throw new ApiError(503, "The battle was interrupted on the server. Start a new one.");
                }
                var reply = JsonNode.Parse(line)?.AsObject() ?? throw new ApiError(500, "The battle service sent something unreadable.");
                if (reply["ok"]?.GetValue<bool>() != true) throw new ApiError(400, reply["error"]?.GetValue<string>() ?? "That choice is unavailable.");
                return reply;
            }
            catch (Exception error) when (error is IOException or System.ComponentModel.Win32Exception or InvalidOperationException)
            {
                Stop(error.Message);
                throw new ApiError(503, "Battles are unavailable on this server right now.");
            }
            finally { gate.Release(); }
        }

        private Process Running()
        {
            if (process is { HasExited: false }) return process;
            if (script is null) throw new ApiError(503, "Battles are unavailable on this server.");
            var start = new ProcessStartInfo(node)
            {
                RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true, UseShellExecute = false,
                StandardOutputEncoding = new UTF8Encoding(false), StandardInputEncoding = new UTF8Encoding(false),
            };
            start.ArgumentList.Add(script);
            process = Process.Start(start) ?? throw new InvalidOperationException("The battle service did not start.");
            process.ErrorDataReceived += (_, e) => { if (!string.IsNullOrWhiteSpace(e.Data)) logger.LogWarning("Battle service: {Line}", e.Data); };
            process.BeginErrorReadLine();
            Interlocked.Increment(ref generation);
            logger.LogInformation("Battle service started: {Node} {Script}", node, script);
            return process;
        }

        private void Stop(string why)
        {
            if (process is null) return;
            // Battles of this process can't continue in the next one.
            Interlocked.Increment(ref generation);
            logger.LogWarning("Battle service stopped: {Why}", why);
            try { if (!process.HasExited) process.Kill(); } catch (InvalidOperationException) { }
            process.Dispose();
            process = null;
        }

        public void Dispose() => Stop("the server is stopping");
    }
}
